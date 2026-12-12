// Development preview only. Does not use a microphone or an ASR service.
const transcript = __PREVIEW_TRANSCRIPT__;
export function createVoiceDateInput(callbacks) {
  let timer = null;
  let active = false;
  function cancel() { active = false; if (timer !== null) clearTimeout(timer); timer = null; }
  function finish() { if (!active) return; cancel(); callbacks.onFinal(transcript); }
  return {
    start() { cancel(); active = true; callbacks.onState('listening'); timer = setTimeout(finish, 1500); return Promise.resolve(true); },
    stop: finish,
    cancel,
  };
}
