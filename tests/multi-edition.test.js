import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareEdition } from '../scripts/prepare-edition.mjs';
import { handleBibleRequest } from '../src/bible.js';
import { createBibleDataSource } from '../agent/lib/bible-data-source.js';

const migration = (name) => readFile(new URL('../migrations/bible-' + name + '.sql', import.meta.url), 'utf8');

test('migration preserves legacy IDs, aliases, offsets and verses on repeated runs', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(await migration('schema'));
  db.exec(`
    INSERT INTO bible_editions VALUES ('ja','legacy','旧版','1','hash',1,1,1,'prefix');
    INSERT INTO bible_books VALUES ('ja',1,'巻','test',1,1);
    INSERT INTO bible_book_aliases VALUES ('ja','alias',1);
    INSERT INTO bible_chapters VALUES ('ja',1,1,9,1,'key','hash',123,20);
    INSERT INTO bible_verses VALUES ('ja',1,1,1,7,'verse','1',0,'b1-c1-v1',2,6,'exact');
  `);
  for (let i = 0; i < 2; i++) {
    db.exec(await migration('v2'));
    db.exec(await migration('upgrade'));
    assert.equal(db.prepare('SELECT edition_id FROM bible_editions_v2 WHERE published AND is_default').get().edition_id, 'legacy');
    assert.equal(db.prepare('SELECT book_id FROM bible_book_aliases_v2').get().book_id, 1);
    assert.equal(db.prepare('SELECT object_offset FROM bible_chapters_v2').get().object_offset, 20);
    assert.equal(db.prepare('SELECT verse_id FROM bible_verses_v2').get().verse_id, 7);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bible_verses').get().n, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  }
  const dbMigration = await migration('upgrade');
  db.exec("UPDATE bible_editions SET source_hash='changed'");
  assert.throws(() => db.exec(dbMigration), /NOT NULL/);
});

// Two invented complete catalogs with identical numeric IDs and aliases.
async function dataset(root, id, digit, isDefault) {
  const digest = digit.repeat(64);
  const books = Array.from({ length: 66 }, (_, i) => ({
    book_id: i + 1, name: id + '书' + (i + 1), section: '自创', aliases: ['共同别名' + (i + 1)],
  }));
  const dir = join(root, 'r2', 'bible', 'v1', 'zh-CN', id, digest.slice(0, 16));
  await mkdir(dir, { recursive: true });
  await writeFile(join(root, 'edition.json'), JSON.stringify({ lang: 'zh-CN', edition_id: id,
    source_hash: digest, title: id + "'s 译本", revision: '1', books, is_default: isDefault }));
  for (const book of books) {
    const lines = [1, 2].map((chapter) => {
      const text = id + '自创正文' + chapter;
      return JSON.stringify({ schema_version: 1, edition_id: id, lang: 'zh-CN', book_id: book.book_id, book_name: book.name,
        chapter, source_chapter_id: chapter, source: { sqlite_sha256: digest }, text, html: '', pre_text: '', post_text: '',
        verses: [{ verse: 1, index: 0, verse_id: book.book_id * 2 + chapter, kind: 'verse', label: '1',
          text, html: '', anchor_id: `b${book.book_id}-c${chapter}-v1`, start_utf16: 0, end_utf16: text.length, offset_match: 'exact' }] });
    });
    await writeFile(join(dir, book.book_id + '.jsonl'), lines.join('\n') + '\n');
  }
  const result = await prepareEdition(root);
  assert.equal(result.verses, 132);
  return readFile(join(root, 'import-v2.sql'), 'utf8');
}

test('edition package → SQLite → Worker → client isolates defaults, explicit choices, cached chapters and HTML', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'edition-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(await migration('v2'));
  const env = {
    BIBLE_DB: { prepare(sql) {
      const stmt = db.prepare(sql);
      return { bind: (...args) => ({ first: () => stmt.get(...args), all: () => ({ results: stmt.all(...args) }) }) };
    } },
    BIBLE_BUCKET: { async get(key, { range }) {
      const data = await readFile(join(root, 'r2', key));
      return { key, arrayBuffer: () => data.subarray(range.offset, range.offset + range.length) };
    } },
  };
  const requests = [];
  const fetchImpl = (url) => { requests.push(url); return handleBibleRequest(new Request(url), env); };
  const raw = (path) => fetchImpl('https://test.example/bible/' + path);
  const client = createBibleDataSource({ config: { apiUrl: 'https://test.example' }, fetchImpl, bilingualPrefetch: true });
  const first = await dataset(root, 'z-original', 'a', true);
  db.exec(first); db.exec(first);
  assert.equal((await client.readEditions('zh-CN')).length, 1);
  const second = await dataset(root, 'alternate', 'b', false);
  db.exec(second.slice(0, second.lastIndexOf('UPDATE bible_editions_v2')));
  assert.equal((await raw('books?edition=alternate')).status, 404);
  db.exec(second); db.exec(second);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal((await (await raw('editions')).json()).editions.length, 2);
  assert.deepEqual((await client.readEditions('zh-CN')).map(e => [e.edition_id, e.is_default]),
    [['z-original', true], ['alternate', false]]);
  assert.equal((await (await raw('books')).json()).edition.edition_id, 'z-original');
  assert.equal((await (await raw('books?edition=alternate&book=共同别名1')).json()).book.name, 'alternate书1');
  const chapter = await (await raw('chapter?edition=alternate&book=1&chapter=2&verse=1')).json();
  assert.equal(chapter.target.verse, 1);
  assert.equal(chapter.text, 'alternate自创正文2');
  const html = await (await raw('read?edition=alternate&book=1&chapter=1')).text();
  assert.match(html, /chapter=2&amp;edition=alternate/);
  assert.match(html, /books\?lang=zh-CN&amp;edition=alternate/);
  for (const path of ['books?edition=', 'books?edition=bad%20id', 'books?edition=a&edition=b', 'editions?book=1', 'editions?lang=en']) {
    assert.equal((await raw(path)).status, 400, path);
  }
  assert.equal((await raw('books?lang=ja&edition=alternate')).status, 404);
  assert.equal((await raw('chapter?edition=missing&book=1&chapter=1')).status, 404);
  assert.equal((await client.readBooks('zh-CN', 'alternate')).books[0].name, 'alternate书1');
  assert.equal((await client.readBooks('zh-CN', 'z-original')).books[0].name, 'z-original书1');
  const load = id => client.readChapter(1, 1, 'zh-CN', id);
  const [original, alternate, duplicate] = await Promise.all([load('z-original'), load('alternate'), load('alternate')]);
  assert.notEqual(original.text, alternate.text);
  assert.equal(alternate, duplicate);
  assert.equal(await load('z-original'), original);
  assert.equal(requests.filter(url => url.includes('/chapter?book=1&chapter=1&lang=zh-CN&edition=alternate')).length, 1);
  assert.throws(() => db.exec(second.replaceAll('b'.repeat(64), 'c'.repeat(64))), /NOT NULL/);
  assert.throws(() => db.exec("UPDATE bible_editions_v2 SET is_default=1 WHERE edition_id='alternate'"), /UNIQUE/);
});
