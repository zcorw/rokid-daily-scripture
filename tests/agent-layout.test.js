import test from 'node:test';
import assert from 'node:assert/strict';
import { getAgentLayout, lineFields } from '../agent/lib/agent-layout.js';
import { createReaderSession } from '../agent/lib/reader-session.js';
import { buildReadingPages } from '../agent/lib/reader-model.js';

const record = (date = '2026-12-09') => ({ schema_version: 1, date, language: 'ja',
  scripture: { text: '完全自创的阅读正文。'.repeat(80), reference: '自创 1:1' },
  commentary: { paragraphs: [{ text: '自创的第一段解说。'.repeat(70) }, { text: '这是自创的第二段解说。'.repeat(100) }] } });

test('Agent uses the host viewport with a full-size fallback, rather than a Widget card', () => {
  assert.deepEqual(getAgentLayout(), { columns: 22, lines: 10 });
  assert.deepEqual(getAgentLayout({ innerWidth: 448, innerHeight: 352 }), { columns: 20, lines: 10 });
  assert.deepEqual(getAgentLayout({ innerWidth: 480, innerHeight: 512 }), { columns: 22, lines: 16 });
  assert.deepEqual(getAgentLayout({ innerWidth: NaN, innerHeight: 0 }), { columns: 22, lines: 10 });
  assert.deepEqual(getAgentLayout({ get innerWidth() { throw Error('host unavailable'); } }), { columns: 22, lines: 10 });
});
test('all 16 static slots are assigned, including empty slots after a shorter page', () => {
  const fields = lineFields(['自创一行', '']);
  assert.equal(Object.keys(fields).length, 16); assert.equal(fields.line1, '自创一行');
  for (let i = 2; i <= 16; i++) assert.equal(fields[`line${i}`], '');
});
test('daily reflow preserves the exact paragraph and source position instead of jumping to commentary start', async () => {
  const source = record(), states = [], oldLayout = { columns: 20, lines: 4 }, newLayout = { columns: 22, lines: 10 };
  const oldPages = buildReadingPages(source, oldLayout);
  const oldIndex = oldPages.findIndex((page) => page.sectionKey === 'commentary' && page.paragraphIndex === 1) + 2;
  const selected = oldPages[oldIndex];
  const offset = oldPages.slice(0, oldIndex).filter((page) => page.sectionKey === selected.sectionKey && page.paragraphIndex === selected.paragraphIndex)
    .reduce((sum, page) => sum + page.text.length, 0);
  const session = createReaderSession({ readRecord: async () => source, preferenceStore: null,
    onChange: (state) => states.push(state), layout: oldLayout });
  await session.start({ date: source.date }); for (let i = 0; i < oldIndex; i++) session.next();
  session.setLayout(newLayout);
  const newPages = buildReadingPages(source, newLayout), current = newPages[states.at(-1).pageIndex];
  assert.equal(current.sectionKey, 'commentary'); assert.equal(current.paragraphIndex, 1);
  const start = newPages.slice(0, states.at(-1).pageIndex).filter((page) => page.sectionKey === 'commentary' && page.paragraphIndex === 1)
    .reduce((sum, page) => sum + page.text.length, 0);
  assert(start <= offset && offset < start + current.text.length);
  assert.equal(states.at(-1).rowCount, 10); assert.equal(states.at(-1).line10, current.lines[9]?.replace(/(?:\r\n|\r|\n)$/, '') || '');
  session.setLayout({ columns: 20, lines: 4 });
  assert.equal(states.at(-1).pageIndex, oldIndex, 'round-trip layout must not drift to earlier text');
  for (let i = 5; i <= 16; i++) assert.equal(states.at(-1)[`line${i}`], '');
  session.destroy();
});
test('a pending daily load commits using the latest visible layout', async () => {
  let resolve; const pending = new Promise((done) => { resolve = done; }), states = [];
  const session = createReaderSession({ readRecord: () => pending, preferenceStore: null, onChange: (state) => states.push(state) });
  const loading = session.start({ date: '2026-12-09' });
  session.setLayout({ columns: 22, lines: 10 }); resolve(record()); await loading;
  assert.equal(states.at(-1).bodyLines.length, 10); assert.equal(states.at(-1).pageCount, buildReadingPages(record(), { columns: 22, lines: 10 }).length);
  session.destroy();
});
