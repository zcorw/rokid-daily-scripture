import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createVoiceDateInput } from '../agent/lib/voice-date-input.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(options = {}) {
  const instances = [], timers = new Map(), partial = [], final = [], errors = [], states = [];
  let nextTimer = 0;
  class Recognition {
    constructor() {
      this.abortCalls = 0;
      this.stopCalls = 0;
      this.startCalls = 0;
      this.trackActive = false;
      instances.push(this);
    }
    start() { this.startCalls += 1; return options.startResult?.(this); }
    stop() { this.stopCalls += 1; this.trackActive = false; return options.stopResult?.(this); }
    abort() { this.abortCalls += 1; this.trackActive = false; return options.abortResult?.(this); }
    emit(name, value = {}) { this[`on${name}`]?.(value); }
  }
  const input = createVoiceDateInput({
    SpeechRecognition: Recognition,
    setTimeout(callback, duration) { const id = ++nextTimer; timers.set(id, { callback, duration }); return id; },
    clearTimeout(id) { timers.delete(id); },
    onPartial(value) { partial.push(value); },
    onFinal(value) { final.push(value); },
    onError(error) { errors.push(error); },
    onState(value) { states.push(value); },
    ...options.adapter,
  });
  return { input, instances, timers, partial, final, errors, states, current: () => instances.at(-1) };
}

const result = (transcript, isFinal = false) => Object.assign([{ transcript, confidence: 0.9 }], { isFinal });
const event = (...results) => ({ resultIndex: 0, results });

test('factory is silent; explicit start calls microphone wrapper before returning its Promise', async () => {
  const f = fixture();
  assert.equal(f.instances.length, 0);
  assert.deepEqual(f.states, []);
  const pending = f.input.start();
  assert.equal(f.instances.length, 1);
  assert.equal(f.current().startCalls, 1);
  assert.equal(f.current().lang, 'zh-CN');
  assert.equal(f.current().continuous, false);
  assert.equal(f.current().interimResults, true);
  assert.deepEqual(f.states, ['preparing']);
  assert.equal(await pending, true);
  f.current().emit('audiostart');
  assert.equal(f.states.at(-1), 'listening');
  f.input.cancel();
});

test('partial results never commit; multiple cumulative final segments emit exactly once and release capture first', async () => {
  const f = fixture();
  await f.input.start();
  const r = f.current();
  r.trackActive = true;
  r.emit('result', event(result('十二月')));
  assert.deepEqual(f.partial, ['十二月']);
  assert.deepEqual(f.final, []);
  const stale = r.onresult;
  r.emit('result', event(result('十二月', true), result('八日', true)));
  stale(event(result('明天', true)));
  r.emit('end');
  assert.deepEqual(f.final, ['十二月八日']);
  assert.equal(r.trackActive, false);
  assert.ok(r.abortCalls >= 1);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.errors, []);
});

test('resultIndex beyond zero still reads the final result, not an earlier interim alternative', async () => {
  const f = fixture();
  await f.input.start();
  f.current().emit('result', { resultIndex: 1, results: [result('无关的临时内容'), result('今天', true)] });
  assert.deepEqual(f.final, ['今天']);
});

test('manual stop is idempotent and waits for final ASR text; speechend also flushes only once', async () => {
  const f = fixture();
  await f.input.start();
  const r = f.current();
  r.trackActive = true;
  f.input.stop();
  f.input.stop();
  r.emit('speechend');
  assert.equal(r.stopCalls, 1);
  assert.equal(r.trackActive, false);
  assert.equal(f.states.at(-1), 'recognizing');
  assert.deepEqual(f.final, []);
  r.emit('result', event(result('明日', true)));
  assert.deepEqual(f.final, ['明日']);
  assert.equal(f.timers.size, 0);
});

test('cancel/hide/unload discard late callbacks, release capture and abort a late audio-start again', async () => {
  const f = fixture();
  await f.input.start();
  const r = f.current(), staleResult = r.onresult, staleError = r.onerror, staleEnd = r.onend;
  r.trackActive = true;
  f.input.cancel();
  f.input.cancel();
  staleResult(event(result('二月二日', true)));
  staleError({ error: 'not-allowed' });
  staleEnd();
  assert.deepEqual(f.final, []);
  assert.deepEqual(f.errors, []);
  assert.equal(f.timers.size, 0);
  assert.equal(r.trackActive, false);
  r.trackActive = true;
  r.emit('audiostart');
  assert.equal(r.trackActive, false);
  assert.ok(r.abortCalls >= 2);
});

test('late asynchronous permission grant after cancel is aborted without final or error callbacks', async () => {
  const permission = deferred();
  const f = fixture({ startResult: () => permission.promise });
  const started = f.input.start();
  const r = f.current();
  f.input.cancel();
  r.trackActive = true;
  permission.resolve();
  assert.equal(await started, false);
  assert.equal(r.trackActive, false);
  assert.ok(r.abortCalls >= 2);
  assert.deepEqual(f.final, []);
  assert.deepEqual(f.errors, []);
});

test('late rejected permission after cancel is handled without an unhandled rejection or a stale UI error', async () => {
  const permission = deferred();
  const f = fixture({ startResult: () => permission.promise });
  const started = f.input.start();
  f.input.cancel();
  permission.reject(Object.assign(new Error('private error details'), { name: 'NotAllowedError' }));
  assert.equal(await started, false);
  assert.deepEqual(f.errors, []);
});

test('restarting invalidates the old generation but keeps a new listening session intact', async () => {
  const f = fixture();
  await f.input.start();
  const old = f.current(), oldResult = old.onresult, oldError = old.onerror;
  await f.input.start();
  const fresh = f.current();
  assert.notEqual(old, fresh);
  oldResult(event(result('一月一日', true)));
  oldError({ error: 'network' });
  old.trackActive = true;
  old.emit('audiostart');
  assert.equal(old.trackActive, false);
  assert.deepEqual(f.final, []);
  assert.deepEqual(f.errors, []);
  fresh.emit('result', event(result('十二月八日', true)));
  assert.deepEqual(f.final, ['十二月八日']);
  assert.equal(f.timers.size, 0);
});

test('missing or incomplete capability fails clearly without starting any capture', async () => {
  for (const SpeechRecognition of [null, {}, class { start() { throw new Error('must not start'); } }]) {
    const f = fixture({ adapter: { SpeechRecognition } });
    assert.equal(await f.input.start(), false);
    assert.equal(f.errors.length, 1);
    assert.equal(f.errors[0].code, 'UNSUPPORTED');
    assert.equal(f.timers.size, 0);
  }
});

test('constructor/permission rejection is safe and does not expose platform details', async () => {
  const f = fixture({ startResult() { throw Object.assign(new Error('token secret host path'), { name: 'NotAllowedError' }); } });
  assert.equal(await f.input.start(), false);
  assert.equal(f.errors[0].code, 'PERMISSION_DENIED');
  assert.doesNotMatch(f.errors[0].message, /token|secret|host path/);
  assert.equal(f.timers.size, 0);
  assert.ok(f.current().abortCalls >= 1);
  const constructorError = fixture({ adapter: { SpeechRecognition: class {
    constructor() { throw Object.assign(new Error('private'), { name: 'NotSupportedError' }); }
  } } });
  assert.equal(await constructorError.input.start(), false);
  assert.equal(constructorError.errors[0].code, 'UNSUPPORTED');
});

test('error categories and no-match/end-without-final each terminate exactly once with cleanup', async () => {
  const cases = [
    ['error', { error: 'not-allowed' }, 'PERMISSION_DENIED'],
    ['error', { error: 'audio-capture' }, 'AUDIO_UNAVAILABLE'],
    ['error', { error: 'network' }, 'NETWORK_ERROR'],
    ['error', { error: 'no-speech' }, 'NO_SPEECH'],
    ['error', { error: 'language-not-supported' }, 'UNSUPPORTED'],
    ['error', { error: 'unknown-platform-error', message: 'private details' }, 'RECOGNITION_FAILED'],
    ['nomatch', {}, 'NO_SPEECH'],
    ['end', {}, 'NO_SPEECH'],
  ];
  for (const [name, payload, code] of cases) {
    const f = fixture();
    await f.input.start();
    const r = f.current(), lateError = r.onerror;
    r.trackActive = true;
    r.emit(name, payload);
    lateError({ error: 'network' });
    assert.equal(f.errors.length, 1, name);
    assert.equal(f.errors[0].code, code);
    assert.doesNotMatch(f.errors[0].message, /private details/);
    assert.equal(r.trackActive, false);
    assert.equal(f.timers.size, 0);
  }
});

test('12-second total deadline covers permission, listening and waiting for final; stop does not remove the deadline', async () => {
  const f = fixture();
  await f.input.start();
  const r = f.current(), staleResult = r.onresult;
  const timer = [...f.timers.values()][0];
  assert.equal(timer.duration, 12000);
  f.input.stop();
  assert.equal(f.timers.size, 1);
  timer.callback();
  staleResult(event(result('来年', true)));
  assert.equal(f.errors[0].code, 'TIMEOUT');
  assert.deepEqual(f.final, []);
  assert.equal(f.timers.size, 0);
  assert.ok(r.abortCalls >= 1);
});

test('stop requested during permission preparation stops a later capture event and still accepts the final text', async () => {
  const f = fixture();
  await f.input.start();
  const r = f.current();
  f.input.stop();
  r.trackActive = true;
  r.emit('audiostart');
  assert.equal(r.trackActive, false);
  assert.equal(r.stopCalls, 2);
  r.emit('result', event(result('今日', true)));
  assert.deepEqual(f.final, ['今日']);
});

test('asynchronous stop and abort failures are handled and cleanup cannot be undone by callback errors', async () => {
  const f = fixture({
    stopResult: () => Promise.reject(Object.assign(new Error('private'), { name: 'NetworkError' })),
    abortResult: () => Promise.reject(new Error('already ended')),
  });
  await f.input.start();
  f.input.stop();
  await Promise.resolve();
  assert.equal(f.errors[0].code, 'NETWORK_ERROR');
  assert.equal(f.timers.size, 0);
  const throwingUI = fixture({ adapter: { onFinal() { throw new Error('UI failed'); } } });
  await throwingUI.input.start();
  throwingUI.current().trackActive = true;
  throwingUI.current().emit('result', event(result('十二月八日', true)));
  assert.equal(throwingUI.current().trackActive, false);
  assert.equal(throwingUI.timers.size, 0);
});

test('UI cancellation during preparation prevents microphone start; during stop it prevents another native call', async () => {
  let input;
  const preparing = fixture({ adapter: { onState(state) { if (state === 'preparing') input.cancel(); } } });
  input = preparing.input;
  assert.equal(await input.start(), false);
  assert.equal(preparing.current().startCalls, 0);
  assert.equal(preparing.timers.size, 0);
  const stopping = fixture({ adapter: { onState(state) { if (state === 'recognizing') input.cancel(); } } });
  input = stopping.input;
  await input.start();
  input.stop();
  assert.equal(stopping.current().stopCalls, 0);
  assert.equal(stopping.timers.size, 0);
});

test('Ink lexical speech/timer bindings work when globalThis does not expose them', async () => {
  const source = await readFile(new URL('../agent/lib/voice-date-input.js', import.meta.url), 'utf8');
  const instances = [], timers = new Map(), final = [], errors = [], states = [];
  let serial = 0;
  class Recognition {
    constructor() { this.starts = 0; this.aborts = 0; instances.push(this); }
    start() { this.starts++; }
    stop() {}
    abort() { this.aborts++; }
  }
  const bindings = {
    Recognition,
    schedule(callback, duration) { const id = ++serial; timers.set(id, { callback, duration }); return id; },
    unschedule(id) { timers.delete(id); },
  };
  const runtime = runInNewContext(`
    const SpeechRecognition = bindings.Recognition;
    const setTimeout = bindings.schedule;
    const clearTimeout = bindings.unschedule;
    ${source.replace(/^export\s+/gm, '')}
    ({ create: createVoiceDateInput,
       speechOnGlobal: typeof globalThis.SpeechRecognition,
       timerOnGlobal: typeof globalThis.setTimeout,
       clearOnGlobal: typeof globalThis.clearTimeout });
  `, { bindings, globalThis: {} });
  assert.equal(runtime.speechOnGlobal, 'undefined');
  assert.equal(runtime.timerOnGlobal, 'undefined');
  assert.equal(runtime.clearOnGlobal, 'undefined');
  // No dependency overrides: exercise the adapter's native runtime defaults.
  const input = runtime.create({
    onFinal(text) { final.push(text); },
    onError(error) { errors.push(error); },
    onState(state) { states.push(state); },
  });
  assert.equal(await input.start(), true);
  assert.equal(instances.length, 1);
  assert.equal(instances[0].starts, 1);
  assert.equal([...timers.values()][0].duration, 12000);
  instances[0].onaudiostart();
  assert.equal(states.at(-1), 'listening');
  instances[0].onresult(event(result('十二月八日', true)));
  assert.deepEqual(final, ['十二月八日']);
  assert.deepEqual(errors, []);
  assert.equal(timers.size, 0);
  assert.ok(instances[0].aborts >= 1);
});
