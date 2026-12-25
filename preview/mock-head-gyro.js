// Development preview only. Simulates a 60Hz Gyroscope for rokid-head-control without hardware.
let activeSensor = null;

function buildWaveform(action) {
  const frames = [];
  if (action === 'right' || action === 'left') {
    // In rokid-head-control: rawVx = -(yaw - biasY). Negative yaw turns right (+x), positive yaw turns left (-x).
    const yaw = action === 'right' ? -1.8 : 1.8;
    for (let i = 0; i < 10; i++) frames.push({ pitch: 0, yaw });
    for (let i = 0; i < 4; i++) frames.push({ pitch: 0, yaw: 0 });
    for (let i = 0; i < 10; i++) frames.push({ pitch: 0, yaw: -yaw });
    for (let i = 0; i < 4; i++) frames.push({ pitch: 0, yaw: 0 });
  } else if (action === 'nod') {
    for (let i = 0; i < 10; i++) frames.push({ pitch: -1.8, yaw: 0 });
    for (let i = 0; i < 4; i++) frames.push({ pitch: 0, yaw: 0 });
    for (let i = 0; i < 10; i++) frames.push({ pitch: 1.8, yaw: 0 });
    for (let i = 0; i < 4; i++) frames.push({ pitch: 0, yaw: 0 });
  }
  return frames;
}

export function triggerSimulatedHeadTurn(action) {
  if (!activeSensor) return false;
  activeSensor.enqueue(buildWaveform(action));
  return true;
}

export function createPreviewGyroscope({ frequency = 60 } = {}) {
  const stepMs = Math.max(10, Math.round(1000 / frequency));
  const listeners = { reading: new Set(), error: new Set() };
  const queue = [];
  let timer = null;
  let timestamp = 0;
  let running = false;

  const sensor = {
    timestamp: 0,
    x: 0,
    y: 0,
    hasReading: false,
    enqueue(frames) {
      for (const frame of frames) queue.push(frame);
    },
    addEventListener(type, fn) {
      listeners[type]?.add(fn);
    },
    removeEventListener(type, fn) {
      listeners[type]?.delete(fn);
    },
    start() {
      if (running) return;
      running = true;
      activeSensor = sensor;
      timestamp = 1000;
      const emitFrame = (pitch, yaw) => {
        if (!running) return;
        timestamp += stepMs;
        sensor.timestamp = timestamp;
        sensor.x = pitch;
        sensor.y = yaw;
        sensor.hasReading = true;
        for (const fn of listeners.reading) fn();
      };
      // Feed 28 initial still frames (~448ms) so rokid-head-control completes 400ms calibration immediately.
      for (let i = 0; i < 28; i++) emitFrame(0, 0);
      timer = setInterval(() => {
        const next = queue.length ? queue.shift() : { pitch: 0, yaw: 0 };
        emitFrame(next.pitch, next.yaw);
      }, stepMs);
    },
    stop() {
      running = false;
      queue.length = 0;
      if (timer !== null) { clearInterval(timer); timer = null; }
      if (activeSensor === sensor) activeSensor = null;
    },
  };
  return sensor;
}
