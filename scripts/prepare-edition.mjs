import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildDisplayBiblePages } from '../agent/lib/bible-reader-model.js';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const validText = (v) => typeof v === 'string' && v.trim() && !/[\0\r\n]/.test(v);
const quote = (v) => {
  if (Number.isSafeInteger(v)) return String(v);
  if (typeof v !== 'string' || /[\0\r\n]/.test(v)) throw Error('Invalid index value');
  return "'" + v.replaceAll("'", "''") + "'";
};
const tuple = (values) => '(' + values.map(quote).join(',') + ')';

// Consume one independent, immutable 66-book dataset. No network writes.
export async function prepareEdition(root) {
  const meta = JSON.parse(await readFile(resolve(root, 'edition.json'), 'utf8'));
  const { edition_id: id, lang, title, revision, source_hash: digest, books } = meta;
  if (!validText(id) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(id) || !['zh-CN', 'ja'].includes(lang)
    || !validText(title) || typeof revision !== 'string' || !validText(digest) || !/^[a-f0-9]{64}$/.test(digest)
    || (meta.is_default !== undefined && typeof meta.is_default !== 'boolean')
    || !Array.isArray(books) || books.length !== 66) throw Error('Invalid edition.json');
  const prefix = `bible/v1/${lang}/${id}/${digest.slice(0, 16)}`;
  const objects = [], rows = { books: [], book_aliases: [], chapters: [], verses: [] };
  const aliases = new Map(), verseIds = new Set();
  for (const [index, book] of books.entries()) {
    const number = index + 1;
    if (book.book_id !== number || !validText(book.name) || !validText(book.section)
      || !Array.isArray(book.aliases ?? [])) throw Error('Invalid book ' + number);
    for (const value of [book.name, ...(book.aliases ?? [])]) {
      if (!validText(value)) throw Error('Invalid alias');
      const alias = value.normalize('NFKC').toLowerCase().replace(/\p{White_Space}/gu, '');
      if (aliases.has(alias) && aliases.get(alias) !== number) throw Error('Ambiguous alias ' + alias);
      aliases.set(alias, number);
    }
    const key = `${prefix}/${number}.jsonl`, local_path = 'r2/' + key;
    const bytes = await readFile(resolve(root, local_path));
    let start = 0, count = 0, verses = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);
      if (end <= start) throw Error('Expected LF-terminated chapter in ' + key);
      const line = bytes.subarray(start, end);
      const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line));
      buildDisplayBiblePages(body, { columns: 22, lines: 10 });
      count++;
      if (body.lang !== lang || body.edition_id !== id || body.source?.sqlite_sha256 !== digest
        || body.book_id !== number || body.book_name !== book.name || body.chapter !== count
        || !Number.isSafeInteger(body.source_chapter_id) || body.source_chapter_id < 1
        || [body.html, body.pre_text, body.post_text].some((v) => typeof v !== 'string')) throw Error('Chapter identity mismatch in ' + key);
      rows.chapters.push(tuple([id, number, count, body.source_chapter_id, body.verses.length, key, hash(line), line.length, start]));
      for (const v of body.verses) {
        if (typeof v.html !== 'string' || verseIds.has(v.verse_id)) throw Error('Invalid verse in ' + key);
        verseIds.add(v.verse_id);
        rows.verses.push(tuple([id, number, count, v.verse, v.verse_id, v.kind, v.label, v.index,
          v.anchor_id, v.start_utf16, v.end_utf16, v.offset_match]));
        verses++;
      }
      start = end + 1;
    }
    if (!count) throw Error('Empty book ' + number);
    rows.books.push(tuple([id, number, book.name, book.section, count, verses]));
    objects.push({ kind: 'book', key, local_path, bytes: bytes.length, sha256: hash(bytes) });
  }
  for (const [alias, book] of aliases) rows.book_aliases.push(tuple([id, alias, book]));

  // A conflicting ID with a different source must fail the NOT NULL constraint.
  const sql = [`INSERT INTO bible_editions_v2 (lang,edition_id,title,revision,source_hash,book_count,chapter_count,verse_row_count,object_prefix,is_default)
VALUES ${tuple([lang, id, title, revision, digest, 66, rows.chapters.length, rows.verses.length, prefix, meta.is_default === true ? 1 : 0])}
ON CONFLICT(edition_id) DO UPDATE SET source_hash =
  CASE WHEN excluded.lang = lang AND excluded.source_hash = source_hash AND excluded.object_prefix = object_prefix
    AND excluded.title = title AND excluded.revision = revision AND excluded.is_default = is_default
    AND excluded.chapter_count = chapter_count AND excluded.verse_row_count = verse_row_count
    THEN source_hash ELSE NULL END;`];
  for (const [table, values] of Object.entries(rows)) {
    let group = [], size = 0;
    const flush = () => {
      sql.push(`INSERT INTO bible_${table}_v2 VALUES ${group.join(',')} ON CONFLICT DO NOTHING;`);
      group = []; size = 0;
    };
    for (const row of values) {
      const length = Buffer.byteLength(row) + 1;
      if (length > 60000) throw Error('Index row too large');
      if (size + length > 60000) flush();
      group.push(row); size += length;
    }
    if (group.length) flush();
  }
  const checks = Object.entries(rows).map(([table, values]) =>
    `(SELECT COUNT(*) FROM bible_${table}_v2 WHERE edition_id = ${quote(id)}) = ${values.length}`);
  sql.push(`UPDATE bible_editions_v2 SET published = CASE WHEN ${checks.join(' AND ')} THEN 1 ELSE NULL END WHERE edition_id = ${quote(id)};`);
  await writeFile(resolve(root, 'upload-manifest.json'), JSON.stringify({ schema_version: 1, object_count: objects.length, objects }));
  await writeFile(resolve(root, 'import-v2.sql'), sql.join('\n') + '\n');
  return { id, lang, books: 66, chapters: rows.chapters.length, verses: rows.verses.length };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Supply a directory containing edition.json and r2/');
  console.log(await prepareEdition(resolve(process.argv[2])));
}
