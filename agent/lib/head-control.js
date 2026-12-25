// rokid-head-control 0.1.0 | Portable ESM for AIUI Pages.
export const DIRECTIONS = ['up', 'right', 'down', 'left'];
export const DIRECTION_LABELS = ['上', '右', '下', '左'];
export const names = DIRECTION_LABELS;
export const MODES = ['four', 'lr', 'ud'];
export const axesModes = MODES;

const degree = 180 / Math.PI;

// Screen coordinates: +x right, +y down. Clockwise cardinal sectors: 0 up, 1 right, 2 down, 3 left.
export function sector(x, y) {
  return Math.abs(x) >= Math.abs(y) ? (x >= 0 ? 1 : 3) : (y >= 0 ? 2 : 0);
}

// Move active focus inside a rows x cols button grid according to current gesture mode.
// dir: 0/'up', 1/'right', 2/'down', 3/'left'.
export function moveFocus(index, dir, mode = 'four', rows = 3, cols = 3) {
  const dirId = typeof dir === 'string' ? DIRECTIONS.indexOf(dir) : dir;
  const total = rows * cols;
  const cur = ((index % total) + total) % total;
  const row = Math.floor(cur / cols);
  const col = cur % cols;
  if (mode === 'lr') {
    if (dirId === 1) return (cur + 1) % total;
    if (dirId === 3) return (cur - 1 + total) % total;
    return cur;
  }
  if (mode === 'ud') {
    if (dirId === 2) {
      const nextRow = (row + 1) % rows;
      const nextCol = nextRow === 0 ? (col + 1) % cols : col;
      return nextRow * cols + nextCol;
    }
    if (dirId === 0) {
      const prevRow = (row - 1 + rows) % rows;
      const prevCol = row === 0 ? (col - 1 + cols) % cols : col;
      return prevRow * cols + prevCol;
    }
    return cur;
  }
  if (dirId === 0) return ((row - 1 + rows) % rows) * cols + col;
  if (dirId === 1) return row * cols + ((col + 1) % cols);
  if (dirId === 2) return ((row + 1) % rows) * cols + col;
  if (dirId === 3) return row * cols + ((col - 1 + cols) % cols);
  return cur;
}

export const moveGridFocus = moveFocus;

export function createGesture(centered = false, initialMode = 'four') {
  const levels = centered ? [7, 10, 4] : [10, 14, 7];
  const s = {
    threshold: levels[0],
    axes: MODES.includes(initialMode) ? initialMode : 'four'
  };
  let previous, start, count, sumX, sumY, biasX, biasY, pending, returned;
  let lockedX, lockedY, outwardAtX, outwardAtY, lastFireAt, stillStart, restStart;

  function clear() {
    s.counts = DIRECTION_LABELS.map(() => 0);
    s.total = 0;
    s.last = -1;
  }

  function calibrate() {
    previous = start = pending = returned = stillStart = restStart = null;
    lockedX = lockedY = 0;
    outwardAtX = outwardAtY = lastFireAt = -Infinity;
    count = sumX = sumY = biasX = biasY = 0;
    s.x = s.y = 0;
    s.mode = 'calibrate';
  }

  function setThreshold(deg) {
    if (!Number.isFinite(deg) || deg <= 0) return s.threshold;
    s.threshold = deg;
    if (centered) calibrate();
    else {
      pending = null;
      outwardAtX = outwardAtY = -Infinity;
    }
    return s.threshold;
  }

  function changeLevel() {
    const idx = levels.indexOf(s.threshold);
    return setThreshold(levels[(idx + 1) % levels.length]);
  }

  function setAxes(nextAxes, step = 1, shouldClear = true) {
    const target = MODES.includes(nextAxes)
      ? nextAxes
      : MODES[(MODES.indexOf(s.axes) + step + MODES.length) % MODES.length];
    if (target === s.axes) return s.axes;
    s.axes = target;
    if (shouldClear) clear();
    pending = null;
    returned = null;
    outwardAtX = outwardAtY = -Infinity;
    if (s.axes === 'lr') {
      s.y = 0;
      lockedY = 0;
    } else if (s.axes === 'ud') {
      s.x = 0;
      lockedX = 0;
    }
    if (!centered && (s.mode === 'held' || s.mode === 'return')) {
      s.mode = (lockedX || lockedY) ? 'held' : 'ready';
    }
    return s.axes;
  }

  function toggleAxes(step = 1, shouldClear = true) {
    return setAxes(null, step, shouldClear);
  }

  // Return false for invalid readings. Use sensor time, independently of painting.
  function sample(ms, pitch, yaw) {
    if (![ms, pitch, yaw].every(Number.isFinite)) return false;
    if (previous !== null && ms <= previous) return false;
    if (s.mode === 'recenter') return true;
    const isLR = s.axes === 'lr';
    const isUD = s.axes === 'ud';
    const curR = isLR ? Math.abs(s.x) : isUD ? Math.abs(s.y) : Math.max(Math.abs(s.x), Math.abs(s.y));
    if (previous !== null && ms - previous > 100) {
      if (!centered && (lockedX || lockedY || curR > s.threshold * 0.45)) {
        // Lost motion cannot be reconstructed. Never adopt a side pose as zero.
        s.mode = 'recenter';
        return true;
      }
      calibrate();
    }
    const dt = previous === null ? 0 : ms - previous;
    previous = ms;
    if (s.mode === 'calibrate') {
      if (Math.hypot(pitch, yaw) > 0.055) {
        start = null;
        count = sumX = sumY = 0;
      } else {
        if (start === null) start = ms;
        sumX += pitch;
        sumY += yaw;
        count++;
        if (ms - start >= 400) {
          biasX = sumX / count;
          biasY = sumY / count;
          s.mode = 'ready';
        }
      }
      return true;
    }
    const rawVx = -(yaw - biasY);
    const rawVy = -(pitch - biasX);
    const vx = isUD ? 0 : rawVx;
    const vy = isLR ? 0 : rawVy;
    const speed = isLR ? Math.abs(vx) : isUD ? Math.abs(vy) : Math.hypot(vx, vy);
    const fullSpeed = Math.hypot(rawVx, rawVy);

    // Strict stillness (< 0.04 rad/s) tracks slow gyro zero-bias drift.
    if (fullSpeed < 0.04) {
      if (stillStart === null) stillStart = ms;
      if (!centered && ms - stillStart >= 300) {
        const alpha = Math.min(0.05, dt / 1500);
        biasX += (pitch - biasX) * alpha;
        biasY += (yaw - biasY) * alpha;
      }
    } else {
      stillStart = null;
    }

    // Human-realistic head steadiness (< 0.15 rad/s ≈ 8.6°/s) drives center drift recovery.
    if (fullSpeed < 0.15) {
      if (restStart === null) restStart = ms;
    } else {
      restStart = null;
    }

    // Position is always measured from the calibrated forward pose. Include
    // slow movement here even when it is too slow to count as a gesture.
    const dtDeg = speed > 0.015 ? dt * degree / 1000 : 0;
    s.x = isUD ? 0 : s.x + vx * dtDeg;
    s.y = isLR ? 0 : s.y + vy * dtDeg;

    const inner = s.threshold * 0.45;
    if (!centered && restStart !== null) {
      const restMs = ms - restStart;
      const rNow = isLR ? Math.abs(s.x) : isUD ? Math.abs(s.y) : Math.max(Math.abs(s.x), Math.abs(s.y));
      if (s.mode === 'ready' && !lockedX && !lockedY && restMs >= 250 && rNow > 0 && rNow <= inner) {
        const decay = Math.exp(-dt / 350);
        s.x *= decay;
        s.y *= decay;
        if (Math.abs(s.x) < 0.05) s.x = 0;
        if (Math.abs(s.y) < 0.05) s.y = 0;
      } else if (restMs >= 1200 && rNow > 0) {
        const decay = Math.exp(-dt / 450);
        s.x *= decay;
        s.y *= decay;
        if (Math.abs(s.x) < 0.05) s.x = 0;
        if (Math.abs(s.y) < 0.05) s.y = 0;
      }
    }

    const r = isLR ? Math.abs(s.x) : isUD ? Math.abs(s.y) : Math.max(Math.abs(s.x), Math.abs(s.y));
    if (s.mode === 'return') {
      if (r <= inner && speed < 0.14) {
        if (returned === null) returned = ms;
        if (ms - returned >= 120) {
          s.mode = 'ready';
          s.x = s.y = 0;
          returned = null;
        }
      } else returned = null;
      return true;
    }

    // Unlock horizontal and vertical axes independently so diagonal transitions
    // (e.g. Up -> down-right) are never blocked by the orthogonal return lock.
    if (lockedX && s.x * lockedX <= inner) {
      lockedX = 0;
      outwardAtX = -Infinity;
    }
    if (lockedY && s.y * lockedY <= inner) {
      lockedY = 0;
      outwardAtY = -Infinity;
    }
    if (!centered && s.mode === 'held' && !lockedX && !lockedY) {
      s.mode = 'ready';
    }

    const minSpeed = s.threshold >= 10 ? 0.24 : 0.055;
    const radX = s.x !== 0 ? vx * Math.sign(s.x) : Math.abs(vx);
    const radY = s.y !== 0 ? vy * Math.sign(s.y) : Math.abs(vy);
    if (!centered) {
      if (!lockedX && radX >= minSpeed) outwardAtX = ms;
      if (!lockedY && radY >= minSpeed) outwardAtY = ms;
    }

    const crossOk = centered || ms - lastFireAt >= 160;
    const canX = !isUD && !lockedX && (centered || (crossOk && (pending && pending.axis === 'x' || (ms - outwardAtX <= 120 && radX >= 0))));
    const canY = !isLR && !lockedY && (centered || (crossOk && (pending && pending.axis === 'y' || (ms - outwardAtY <= 120 && radY >= 0))));
    const ax = canX ? Math.abs(s.x) : 0;
    const ay = canY ? Math.abs(s.y) : 0;
    const activeR = Math.max(ax, ay);

    if (activeR + 1e-9 >= s.threshold) {
      const useX = ax >= ay;
      if (!pending) pending = { ms, r: activeR, axis: useX ? 'x' : 'y' };
      if (activeR >= pending.r) {
        pending.r = activeR;
        pending.axis = useX ? 'x' : 'y';
        pending.id = useX ? (s.x >= 0 ? 1 : 3) : (s.y >= 0 ? 2 : 0);
        pending.sign = useX ? (s.x >= 0 ? 1 : -1) : (s.y >= 0 ? 1 : -1);
      }
      if (ms - pending.ms >= 50 || activeR < pending.r - 0.4) fire(ms);
    } else if (pending) {
      if (ms - pending.ms >= 20) fire(ms);
      else pending = null;
    }
    return true;
  }

  function fire(ms) {
    s.last = pending.id;
    s.counts[s.last]++;
    s.total++;
    s.mode = centered ? 'return' : 'held';
    if (!centered) {
      if (pending.axis === 'x') {
        lockedX = pending.sign;
        outwardAtX = -Infinity;
      } else {
        lockedY = pending.sign;
        outwardAtY = -Infinity;
      }
      lastFireAt = ms;
    }
    pending = null;
  }

  clear();
  calibrate();
  return { state: s, sample, clear, calibrate, changeLevel, setThreshold, setAxes, toggleAxes };
}

/**
 * High-level head-gesture controller for Rokid Glasses (AIUI / Ink) or custom sensors.
 * Supports three modes: 'four' (四向), 'lr' (仅左右), and 'ud' (仅上下).
 */
export function createHeadControl(options = {}) {
  const {
    mode = 'four',
    centered = false,
    threshold = null,
    frequency = 60,
    timeoutMs = 3000,
    createSensor = null,
    onDirection = null,
    onStateChange = null,
    onSample = null,
    onRate = null,
    onError = null,
    onRelease = null
  } = options;

  const gesture = createGesture(centered, mode);
  if (threshold !== null) gesture.setThreshold(threshold);

  let sensor = null;
  let watch = null;
  let readHandler = null;
  let errorHandler = null;
  let lastTime = 0;
  let windowStart = 0;
  let frames = 0;

  function snapshot() {
    const s = gesture.state;
    const isLR = s.axes === 'lr';
    const isUD = s.axes === 'ud';
    const angle = isLR ? Math.abs(s.x) : isUD ? Math.abs(s.y) : Math.max(Math.abs(s.x), Math.abs(s.y));
    return {
      mode: s.axes,
      status: s.mode,
      x: s.x,
      y: s.y,
      angle,
      threshold: s.threshold,
      total: s.total,
      last: s.last,
      lastDirection: s.last >= 0 ? DIRECTIONS[s.last] : null,
      lastLabel: s.last >= 0 ? DIRECTION_LABELS[s.last] : null,
      counts: s.counts.slice(),
      running: sensor !== null
    };
  }

  function stop() {
    if (watch != null) {
      clearInterval(watch);
      watch = null;
    }
    const active = sensor;
    sensor = null;
    if (!active) return;
    if (active.removeEventListener) {
      if (readHandler) active.removeEventListener('reading', readHandler);
      if (errorHandler) active.removeEventListener('error', errorHandler);
    }
    if (active.stop) active.stop();
    readHandler = errorHandler = null;
    if (onRelease) onRelease();
  }

  function fail(message) {
    stop();
    const msg = String(message || 'sensor error');
    if (onError) onError(msg);
  }

  function feed(ms, pitch, yaw) {
    const s = gesture.state;
    const prevStatus = s.mode;
    const prevTotal = s.total;
    if (!gesture.sample(ms, pitch, yaw)) return false;
    const fired = s.total !== prevTotal && s.last >= 0;
    const statusChanged = s.mode !== prevStatus;
    const snap = (fired || statusChanged || onSample) ? snapshot() : null;
    if (fired && onDirection) {
      onDirection({
        id: s.last,
        direction: DIRECTIONS[s.last],
        label: DIRECTION_LABELS[s.last],
        mode: s.axes,
        total: s.total,
        x: s.x,
        y: s.y,
        state: snap
      });
    }
    if ((fired || statusChanged) && onStateChange) {
      onStateChange(snap);
    }
    if (onSample) {
      onSample(snap, { fired, statusChanged });
    }
    return true;
  }

  function start() {
    stop();
    gesture.calibrate();
    lastTime = windowStart = Date.now();
    frames = 0;
    try {
      const active = createSensor
        ? createSensor({ frequency })
        : new Gyroscope({ frequency });
      sensor = active;
      readHandler = () => {
        if (active !== sensor || active.hasReading === false) return;
        if (!feed(active.timestamp, active.x, active.y)) return;
        const now = lastTime = Date.now();
        frames++;
        if (now - windowStart >= 1000) {
          const hz = Math.round(frames * 1000 / (now - windowStart));
          windowStart = now;
          frames = 0;
          if (onRate) onRate(hz);
        }
      };
      errorHandler = e => {
        if (active === sensor) fail(e && (e.message || e.error));
      };
      active.addEventListener('reading', readHandler);
      active.addEventListener('error', errorHandler);
      if (timeoutMs > 0) {
        watch = setInterval(() => {
          if (sensor === active && Date.now() - lastTime >= timeoutMs) fail('timeout');
        }, 500);
      }
      active.start();
      return true;
    } catch (e) {
      fail(e && e.message ? e.message : e);
      return false;
    }
  }

  function calibrate() {
    gesture.calibrate();
    if (onStateChange) onStateChange(snapshot());
  }

  function clear() {
    gesture.clear();
    if (onStateChange) onStateChange(snapshot());
  }

  function setMode(nextMode, { clearCounts = true } = {}) {
    const result = gesture.setAxes(nextMode, 1, clearCounts);
    if (onStateChange) onStateChange(snapshot());
    return result;
  }

  function nextMode(opts) {
    const result = gesture.toggleAxes(1, opts ? opts.clearCounts !== false : true);
    if (onStateChange) onStateChange(snapshot());
    return result;
  }

  function prevMode(opts) {
    const result = gesture.toggleAxes(-1, opts ? opts.clearCounts !== false : true);
    if (onStateChange) onStateChange(snapshot());
    return result;
  }

  function setThreshold(deg) {
    const result = gesture.setThreshold(deg);
    if (onStateChange) onStateChange(snapshot());
    return result;
  }

  function changeThreshold() {
    const result = gesture.changeLevel();
    if (onStateChange) onStateChange(snapshot());
    return result;
  }

  // Optional helper for Rokid temple touchpad keys (ignores companion ArrowLeft/ArrowRight).
  function handleKey(code) {
    if (code === 'Backspace') {
      stop();
      return 'stop';
    }
    if (code === 'Enter') {
      if (!sensor) {
        start();
        return 'start';
      }
      calibrate();
      return 'calibrate';
    }
    if (!sensor) return null;
    if (code === 'ArrowDown') {
      nextMode();
      return 'nextMode';
    }
    if (code === 'ArrowUp') {
      prevMode();
      return 'prevMode';
    }
    return null;
  }

  return {
    state: gesture.state,
    getState: snapshot,
    start,
    stop,
    feed,
    calibrate,
    clear,
    setMode,
    nextMode,
    prevMode,
    setThreshold,
    changeThreshold,
    handleKey,
    isRunning: () => sensor !== null
  };
}
// Generated by rokid-head-control. SHA256 3f7ffc8bcea19e911b02292f6996209c0c593f6473c67c0c2e81a97daa07dce9
