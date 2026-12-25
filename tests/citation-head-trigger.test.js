import test from 'node:test';
import assert from 'node:assert/strict';
import { createCitationHeadTrigger } from '../agent/lib/citation-head-trigger.js';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

function createFakeSensor() {
  const listeners = { reading: new Set(), error: new Set() };
  const sensor = {
    timestamp: 0,
    x: 0,
    y: 0,
    hasReading: false,
    starts: 0,
    stops: 0,
    running: false,
    addEventListener(type, fn) { listeners[type]?.add(fn); },
    removeEventListener(type, fn) { listeners[type]?.delete(fn); },
    start() { this.running = true; this.starts++; },
    stop() { this.running = false; this.stops++; },
    emit(ms, pitch, yaw) {
      if (!this.running) return;
      this.timestamp = ms;
      this.x = pitch;
      this.y = yaw;
      this.hasReading = true;
      for (const fn of listeners.reading) fn();
    },
    fail(message) {
      for (const fn of listeners.error) fn({ message });
    },
  };
  return sensor;
}

function calibrate(sensor, startMs = 1000) {
  let t = startMs;
  for (let i = 0; i < 28; i++) {
    t += 16;
    sensor.emit(t, 0, 0);
  }
  return t;
}

function turnAndReturn(sensor, startMs, { yaw = 0, pitch = 0 }) {
  let t = startMs;
  for (let i = 0; i < 10; i++) { t += 16; sensor.emit(t, pitch, yaw); }
  for (let i = 0; i < 4; i++) { t += 16; sensor.emit(t, 0, 0); }
  for (let i = 0; i < 10; i++) { t += 16; sensor.emit(t, -pitch, -yaw); }
  for (let i = 0; i < 6; i++) { t += 16; sensor.emit(t, 0, 0); }
  return t;
}

test('citation head trigger calibrates in lr mode, fires -1/+1 on left/right turns, and ignores vertical nods', () => {
  const sensors = [];
  const steps = [];
  const trigger = createCitationHeadTrigger({
    timeoutMs: 0,
    createSensor() { const s = createFakeSensor(); sensors.push(s); return s; },
    onStep(delta, event) { steps.push([delta, event.direction, event.mode]); },
  });

  assert.equal(trigger.isEnabled(), false);
  assert.equal(trigger.isRunning(), false);
  assert.equal(trigger.setEnabled(true), true);
  assert.equal(sensors.length, 1);
  assert.equal(trigger.getState().mode, 'lr');

  let t = calibrate(sensors[0], 1000);
  assert.equal(trigger.getState().status, 'ready');

  // Vertical nod (pitch only) must be ignored in 'lr' mode.
  t = turnAndReturn(sensors[0], t, { pitch: -1.8, yaw: 0 });
  assert.deepEqual(steps, []);

  // Right head turn (negative yaw -> +x) triggers +1 once and unlocks on return.
  t = turnAndReturn(sensors[0], t, { yaw: -1.8 });
  assert.deepEqual(steps, [[1, 'right', 'lr']]);

  // Left head turn (positive yaw -> -x) triggers -1 once and unlocks on return.
  t = turnAndReturn(sensors[0], t, { yaw: 1.8 });
  assert.deepEqual(steps, [[1, 'right', 'lr'], [-1, 'left', 'lr']]);

  // Repeated setEnabled(true) does not restart or wipe calibration.
  assert.equal(trigger.setEnabled(true), true);
  assert.equal(sensors.length, 1);
  assert.equal(trigger.getState().status, 'ready');

  // Disabling stops sensor and ignores further feed calls.
  assert.equal(trigger.setEnabled(false), false);
  assert.equal(sensors[0].stops, 1);
  assert.equal(trigger.feed(t + 16, 0, -1.8), false);

  trigger.destroy();
  assert.equal(trigger.setEnabled(true), false);
});

test('citation head trigger degrades safely when Gyroscope is unavailable or reports an error', () => {
  const errors = [];
  const trigger = createCitationHeadTrigger({
    timeoutMs: 0,
    createSensor() { throw new Error('Gyroscope unavailable'); },
    onError(msg) { errors.push(msg); },
  });
  assert.equal(trigger.setEnabled(true), false);
  assert.equal(trigger.isRunning(), false);
  assert.deepEqual(errors, ['Gyroscope unavailable']);

  // Calling setEnabled(true) again while already enabled does not spam retries.
  assert.equal(trigger.setEnabled(true), false);
  assert.equal(errors.length, 1);

  // Cycling off -> on allows a clean retry.
  trigger.setEnabled(false);
  trigger.setEnabled(true);
  assert.equal(errors.length, 2);
  trigger.destroy();
});

test('simulated Gyroscope waveforms drive daily scripture citation highlighting end-to-end and pause outside daily reading', async () => {
  const states = [];
  const sensors = [];
  let trigger = null;

  const experience = createLibraryExperience({
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-10T01:00:00Z'),
    preferenceStore: null,
    readRecord: async (date, language) => ({
      schema_version: 1, date, language,
      scripture: { text: '自创经文。', reference: '约3:16' },
      commentary: {
        paragraphs: [{ text: '第一处（诗15:1），第二处（约3:16），第三处（罗8:10）。' }],
      },
    }),
    readBooks: async () => ({
      books: Array.from({ length: 66 }, (_, i) => ({ book_id: i + 1, name: `书卷${i + 1}`, chapter_count: 3 })),
    }),
    readChapter: async (id, n, lang) => ({
      schema_version: 1, book_id: id, chapter: n, lang, text: '正文。',
      verses: [{ verse: 1, verse_id: 1, index: 0, kind: 'verse', label: '1', text: '正文。', start_utf16: 0, end_utf16: 3, anchor_id: `b${id}-c${n}-v1`, offset_match: 'exact' }],
    }),
    onChange(patch) {
      states.push(structuredClone(patch));
      trigger?.setEnabled(patch.module === 'daily' && patch.mode === 'reading' && !patch.viewportEditing);
    },
  });

  trigger = createCitationHeadTrigger({
    timeoutMs: 0,
    createSensor() { const s = createFakeSensor(); sensors.push(s); return s; },
    onStep(delta) { experience.handleHeadDirection(delta < 0 ? 'left' : 'right'); },
  });

  const last = () => states.at(-1);
  await experience.start();
  assert.equal(trigger.isRunning(), true);
  let t = calibrate(sensors[0], 1000);

  // Move to commentary page (3 citations: 诗15:1, 约3:16, 罗8:10)
  experience.handleKey('ArrowDown');
  experience.handleKey('ArrowDown');
  assert.equal(last().citationLabel, '诗15:1');
  assert.equal(sensors.length, 1, 'page turns preserve calibration without restarting sensor');

  // Turn right -> 约3:16; turn right -> 罗8:10; turn left -> 约3:16
  t = turnAndReturn(sensors[0], t, { yaw: -1.8 });
  assert.equal(last().citationLabel, '约3:16');
  t = turnAndReturn(sensors[0], t, { yaw: -1.8 });
  assert.equal(last().citationLabel, '罗8:10');
  t = turnAndReturn(sensors[0], t, { yaw: 1.8 });
  assert.equal(last().citationLabel, '约3:16');

  // Opening daily menu stops gyroscope cleanly
  experience.activate();
  assert.equal(last().mode, 'daily-menu');
  assert.equal(trigger.isRunning(), false);

  // Returning to daily reading restarts gyroscope
  experience.handleKey('ArrowUp');
  experience.hide();
  experience.show();
  assert.equal(last().mode, 'reading');
  assert.equal(trigger.isRunning(), true);

  trigger.destroy();
  experience.destroy();
});
