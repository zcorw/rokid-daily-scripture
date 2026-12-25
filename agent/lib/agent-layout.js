// Full immersive Agent geometry delegated to rokid-ink-pager.
import {
  getAgentLayout,
  getHostViewport,
  highlightLineFields,
  layoutForViewport,
  lineFields,
  MAX_READER_LINES,
  menuWindow as pagerMenuWindow,
} from './ink-pager.js';

export {
  MAX_READER_LINES,
  getHostViewport,
  layoutForViewport,
  getAgentLayout,
  lineFields,
  highlightLineFields,
};

/** Sliding window [menuStart, menuEnd) keeping choiceIndex visible inside any custom viewport height. */
export function menuWindow(total, choiceIndex, effectiveHeight = 352) {
  const { menuStart, menuEnd } = pagerMenuWindow(total, choiceIndex, effectiveHeight);
  return { menuStart, menuEnd };
}
