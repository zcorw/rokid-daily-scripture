import { createHeadControl } from './head-control.js';

/**
 * Daily scripture citation-highlight trigger powered by rokid-head-control.
 * Uses left-right ('lr') gyroscope mode so left/right head turns step backward/forward
 * across citations on the current daily page while ignoring vertical nodding/pitch.
 */
export function createCitationHeadTrigger({
  onStep,
  createSensor = null,
  threshold = 10,
  frequency = 60,
  timeoutMs = 3000,
  onStateChange = null,
  onError = null,
} = {}) {
  let enabled = false;
  let disposed = false;

  const headControl = createHeadControl({
    mode: 'lr',
    threshold,
    frequency,
    timeoutMs,
    createSensor,
    onDirection(event) {
      if (disposed || !enabled || typeof onStep !== 'function') return;
      if (event?.direction === 'left') onStep(-1, event);
      else if (event?.direction === 'right') onStep(1, event);
    },
    onStateChange(snapshot) {
      if (!disposed && typeof onStateChange === 'function') onStateChange(snapshot);
    },
    onError(message) {
      if (!disposed && typeof onError === 'function') onError(message);
    },
  });

  function setEnabled(next) {
    if (disposed) return false;
    const target = Boolean(next);
    if (target === enabled) return headControl.isRunning();
    enabled = target;
    if (enabled) return headControl.start();
    headControl.stop();
    return false;
  }

  function start() { return setEnabled(true); }
  function stop() { return setEnabled(false); }

  function feed(ms, pitch, yaw) {
    if (disposed || !enabled) return false;
    return headControl.feed(ms, pitch, yaw);
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    enabled = false;
    headControl.stop();
  }

  return {
    start,
    stop,
    setEnabled,
    feed,
    calibrate() { if (!disposed) headControl.calibrate(); },
    getState() { return headControl.getState(); },
    isEnabled() { return enabled; },
    isRunning() { return headControl.isRunning(); },
    destroy,
  };
}
