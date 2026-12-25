// Persisted user viewport height and vertical position settings delegated to rokid-ink-pager.
import {
  createViewportSettings as createPagerViewportSettings,
  HEADER_AND_PADDING,
  HEIGHT_STEP,
  LINE_HEIGHT,
  MIN_VIEWPORT_HEIGHT,
  MIN_VIEWPORT_LINES,
  resolveViewportBox,
  TOP_STEP,
} from './ink-pager.js';

export const VIEWPORT_STORAGE_KEY = 'rokid-daily-scripture.viewport';
export {
  HEADER_AND_PADDING,
  LINE_HEIGHT,
  MIN_VIEWPORT_LINES,
  MIN_VIEWPORT_HEIGHT,
  HEIGHT_STEP,
  TOP_STEP,
  resolveViewportBox,
};

export function createViewportSettings({ preferenceStore } = {}) {
  return createPagerViewportSettings({
    storageKey: VIEWPORT_STORAGE_KEY,
    preferenceStore,
  });
}
