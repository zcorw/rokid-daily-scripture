// Uses the documented AIUI microphone-oriented SpeechRecognition wrapper.
// The wrapper owns permission, recording, ASR transport and microphone tracks.
// https://open.rokid.com/aiui/api/ai/speech-recognition?lang=en-US&version=0.20.0

const MESSAGES = {
  UNSUPPORTED: '当前设备的语音识别不可用，请检查运行时和手机连接。',
  PERMISSION_DENIED: '麦克风或语音服务未获授权，请检查录音权限后重试。',
  AUDIO_UNAVAILABLE: '无法使用麦克风，请稍后重试。',
  NETWORK_ERROR: '语音服务连接失败，请稍后重试。',
  NO_SPEECH: '没有识别到完整内容，请重试。',
  TIMEOUT: '语音输入已超时，请重试。',
  RECOGNITION_FAILED: '语音识别失败，请重试。',
};

function errorCode(error) {
  const category = error?.error || error?.name || '';
  if (['not-allowed', 'service-not-allowed', 'NotAllowedError', 'SecurityError'].includes(category)) return 'PERMISSION_DENIED';
  if (['audio-capture', 'NotFoundError', 'NotReadableError'].includes(category)) return 'AUDIO_UNAVAILABLE';
  if (['network', 'NetworkError'].includes(category)) return 'NETWORK_ERROR';
  if (['language-not-supported', 'not-supported', 'NotSupportedError'].includes(category)) return 'UNSUPPORTED';
  if (category === 'no-speech') return 'NO_SPEECH';
  return 'RECOGNITION_FAILED';
}

/**
 * Explicit-input adapter. Nothing records until the caller invokes start() from
 * a user interaction. Call cancel() from Page hide/unload and on UI cancellation.
 *
 * Injectable dependencies: SpeechRecognition constructor, setTimeout, clearTimeout.
 * onState receives preparing/listening/recognizing/idle; onError receives an Error
 * with a stable code and a safe Chinese message. start() resolves true once the
 * request was accepted (or synchronously finalized), false on failure/cancellation.
 * stop() requests a final result; cancel() discards it and immediately aborts.
 */
export function createVoiceDateInput(options = {}) {
  const Recognition = options.SpeechRecognition === undefined
    ? (typeof SpeechRecognition === 'function' ? SpeechRecognition : undefined) : options.SpeechRecognition;
  // Ink exposes these as runtime bindings, not necessarily globalThis members.
  const schedule = options.setTimeout || setTimeout;
  const unschedule = options.clearTimeout || clearTimeout;
  const duration = Number.isFinite(options.timeoutMs)
    ? Math.min(15000, Math.max(10000, options.timeoutMs)) : 12000;
  let active = null;

  function notify(name, value) {
    try {
      if (typeof options[name] === 'function') options[name](value);
    } catch {
      // UI callback failures must not retain a recorder or produce another result.
    }
  }

  const current = (run) => active === run && !run.finished;

  function abort(run) {
    try {
      // AIUI abort() releases microphone tracks, including capture owned by the
      // wrapper. Do not acquire a second getUserMedia stream beside that wrapper.
      const result = run.recognition.abort();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Cleanup is idempotent, including when permission was still pending.
    }
  }

  function release(run, outcome) {
    if (run.finished) return false;
    run.finished = true;
    run.outcome = outcome;
    if (run.timer !== null) unschedule(run.timer);
    run.timer = null;
    if (active === run) active = null;
    // Keep start/audiostart guards: a late permission grant must abort again.
    for (const name of ['onresult', 'onerror', 'onend', 'onnomatch', 'onspeechend']) {
      run.recognition[name] = null;
    }
    abort(run);
    notify('onState', 'idle');
    return true;
  }

  function fail(run, code) {
    if (!current(run) || !release(run, 'error')) return;
    const error = new Error(MESSAGES[code] || MESSAGES.RECOGNITION_FAILED);
    error.code = code;
    notify('onError', error);
  }

  function stopRun(run) {
    if (!current(run) || run.stopRequested) return;
    run.stopRequested = true;
    notify('onState', 'recognizing');
    if (!current(run)) return;
    try {
      const result = run.recognition.stop();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => fail(run, errorCode(error)));
      }
    } catch (error) {
      fail(run, errorCode(error));
    }
  }

  function cancel() {
    if (active) release(active, 'cancel');
  }

  async function start() {
    cancel();
    if (typeof Recognition !== 'function') {
      const error = new Error(MESSAGES.UNSUPPORTED);
      error.code = 'UNSUPPORTED';
      notify('onError', error);
      return false;
    }

    let recognition;
    try {
      recognition = new Recognition();
    } catch (error) {
      const code = errorCode(error);
      const safeError = new Error(MESSAGES[code]);
      safeError.code = code;
      notify('onError', safeError);
      return false;
    }
    if (!['start', 'stop', 'abort'].every((method) => typeof recognition[method] === 'function')) {
      // A partly implemented runtime cannot guarantee microphone cleanup.
      abort({ recognition });
      const error = new Error(MESSAGES.UNSUPPORTED);
      error.code = 'UNSUPPORTED';
      notify('onError', error);
      return false;
    }

    const run = { recognition, timer: null, finished: false, stopRequested: false, outcome: null };
    active = run;
    recognition.lang = options.lang || 'zh-CN';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      if (!current(run)) abort(run);
    };
    recognition.onaudiostart = () => {
      if (!current(run)) {
        abort(run);
      } else if (run.stopRequested) {
        // stop() may have been requested while permission was pending.
        try {
          const result = recognition.stop();
          if (result && typeof result.catch === 'function') result.catch((error) => fail(run, errorCode(error)));
        } catch (error) { fail(run, errorCode(error)); }
      } else {
        notify('onState', 'listening');
      }
    };
    recognition.onspeechend = () => stopRun(run);
    recognition.onnomatch = () => fail(run, 'NO_SPEECH');
    recognition.onerror = (error) => fail(run, errorCode(error));
    recognition.onend = () => fail(run, 'NO_SPEECH');
    recognition.onresult = (event) => {
      if (!current(run)) return;
      const results = event?.results;
      if (!results || typeof results.length !== 'number') return;
      const partial = [], final = [];
      for (let i = 0; i < results.length; i += 1) {
        const result = results[i];
        const transcript = result?.[0]?.transcript;
        if (typeof transcript !== 'string') continue;
        partial.push(transcript);
        if (result.isFinal === true) final.push(transcript);
      }
      const finalText = final.join('').trim();
      if (finalText) {
        // Set terminal state and release capture before invoking business logic.
        if (release(run, 'final')) notify('onFinal', finalText);
      } else {
        const partialText = partial.join('').trim();
        if (partialText) notify('onPartial', partialText);
      }
    };
    run.timer = schedule(() => fail(run, 'TIMEOUT'), duration);
    notify('onState', 'preparing');
    if (!current(run)) return false;

    try {
      // No await before start(): retain the explicit user-activation context.
      const result = recognition.start();
      await result;
      if (!current(run)) {
        // Covers an asynchronous permission/start Promise resolving after cancel.
        abort(run);
        return run.outcome === 'final';
      }
      return true;
    } catch (error) {
      if (current(run)) fail(run, errorCode(error));
      else abort(run);
      return false;
    }
  }

  return { start, stop() { if (active) stopRun(active); }, cancel };
}
