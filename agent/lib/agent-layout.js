// Full immersive Agent geometry. The host-reported viewport is not a hardware promise.
export const MAX_READER_LINES = 16;

export function getHostViewport(viewport = typeof window !== 'undefined' ? window : undefined) {
  let width = 480, height = 352;
  try {
    if (Number.isFinite(viewport?.innerWidth) && viewport.innerWidth > 0) width = Math.floor(viewport.innerWidth);
    if (Number.isFinite(viewport?.innerHeight) && viewport.innerHeight > 0) height = Math.floor(viewport.innerHeight);
  } catch { /* Hosts without window dimensions retain the immersive preview baseline. */ }
  return { width, height };
}

export function layoutForViewport(width, height) {
  return {
    columns: Math.max(1, Math.min(60, Math.floor((width - 40) / 20) - 1)),
    lines: Math.max(1, Math.min(MAX_READER_LINES, Math.floor((height - 64) / 28))),
  };
}

export function getAgentLayout(viewport = typeof window !== 'undefined' ? window : undefined) {
  const { width, height } = getHostViewport(viewport);
  return layoutForViewport(width, height);
}

/** Sliding window [start, end) keeping choiceIndex visible inside any custom viewport height. */
export function menuWindow(total, choiceIndex, effectiveHeight = 352) {
  const safeTotal = Math.max(0, Math.floor(total || 0));
  const bodyHeight = Math.max(34, (Number.isFinite(effectiveHeight) ? effectiveHeight : 352) - 64);
  const capacity = Math.max(1, Math.floor((bodyHeight + 6) / 40));
  if (safeTotal <= capacity) return { menuStart: 0, menuEnd: safeTotal };
  const clamped = Math.max(0, Math.min(safeTotal - 1, choiceIndex || 0));
  const start = Math.max(0, Math.min(safeTotal - capacity, clamped - capacity + 1));
  return { menuStart: start, menuEnd: start + capacity };
}
export function lineFields(lines) {
  const fields = {};
  for (let i = 0; i < MAX_READER_LINES; i++) fields[`line${i + 1}`] = lines[i] || '';
  return fields;
}

/**
 * Project UTF-16 highlight ranges onto up to 16 scalar Pre/Hl/Post slots.
 * Keeps original line text verbatim while clearing unused slots cleanly.
 */
export function highlightLineFields(rawLines = [], pageStart = 0, ranges = []) {
  const fields = {};
  const valid = Array.isArray(ranges)
    ? ranges.filter((r) => r && Number.isSafeInteger(r.start) && Number.isSafeInteger(r.end) && r.end > r.start)
      .sort((a, b) => a.start - b.start)
    : [];
  let cursor = pageStart;
  for (let i = 0; i < MAX_READER_LINES; i++) {
    const n = i + 1;
    const raw = rawLines[i] || '';
    const display = raw.replace(/(?:\r\n|\r|\n)$/, '');
    const lineStart = cursor;
    const lineEnd = cursor + display.length;
    cursor += raw.length;
    let hlStart = -1, hlEnd = -1;
    if (display.length && valid.length) {
      for (const range of valid) {
        if (range.end <= lineStart) continue;
        if (range.start >= lineEnd) break;
        const s = Math.max(0, range.start - lineStart);
        const e = Math.min(display.length, range.end - lineStart);
        if (e <= s) continue;
        if (hlStart < 0) { hlStart = s; hlEnd = e; }
        else if (/^\s*$/.test(display.slice(hlEnd, s))) { hlEnd = Math.max(hlEnd, e); }
      }
    }
    if (hlStart >= 0 && hlEnd > hlStart) {
      fields[`line${n}Pre`] = display.slice(0, hlStart);
      fields[`line${n}Hl`] = display.slice(hlStart, hlEnd);
      fields[`line${n}Post`] = display.slice(hlEnd);
    } else {
      fields[`line${n}Pre`] = '';
      fields[`line${n}Hl`] = '';
      fields[`line${n}Post`] = '';
    }
  }
  return fields;
}
