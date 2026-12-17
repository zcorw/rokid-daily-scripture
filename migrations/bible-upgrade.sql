-- Apply after bible-schema.sql + legacy import and bible-v2.sql.
-- Keep the original IDs and R2 objects intact. Publish only after copying all tables.
INSERT INTO bible_editions_v2
  (lang, edition_id, title, revision, source_hash, book_count, chapter_count, verse_row_count, object_prefix, is_default)
SELECT lang, edition_id, title, revision, source_hash, book_count, chapter_count, verse_row_count, object_prefix, 1
FROM bible_editions WHERE true
ON CONFLICT(edition_id) DO UPDATE SET source_hash =
  CASE WHEN excluded.lang = lang AND excluded.source_hash = source_hash THEN source_hash ELSE NULL END;

INSERT INTO bible_books_v2 (edition_id, book_id, name, section, chapter_count, verse_row_count)
SELECT e.edition_id, v.book_id, v.name, v.section, v.chapter_count, v.verse_row_count
FROM bible_books v JOIN bible_editions e ON e.lang = v.lang
WHERE true ON CONFLICT DO NOTHING;

INSERT INTO bible_book_aliases_v2 (edition_id, alias, book_id)
SELECT e.edition_id, v.alias, v.book_id
FROM bible_book_aliases v JOIN bible_editions e ON e.lang = v.lang
WHERE true ON CONFLICT DO NOTHING;

INSERT INTO bible_chapters_v2 (edition_id, book_id, chapter_number, source_chapter_id, verse_row_count, object_key, object_sha256, object_bytes, object_offset)
SELECT e.edition_id, v.book_id, v.chapter_number, v.source_chapter_id, v.verse_row_count, v.object_key, v.object_sha256, v.object_bytes, v.object_offset
FROM bible_chapters v JOIN bible_editions e ON e.lang = v.lang
WHERE true ON CONFLICT DO NOTHING;

INSERT INTO bible_verses_v2 (edition_id, book_id, chapter_number, verse_number, verse_id, kind, label, verse_index, anchor_id, start_utf16, end_utf16, offset_match)
SELECT e.edition_id, v.book_id, v.chapter_number, v.verse_number, v.verse_id, v.kind, v.label, v.verse_index, v.anchor_id, v.start_utf16, v.end_utf16, v.offset_match
FROM bible_verses v JOIN bible_editions e ON e.lang = v.lang
WHERE true ON CONFLICT DO NOTHING;

UPDATE bible_editions_v2 SET published = CASE WHEN
  book_count = (SELECT COUNT(*) FROM bible_books_v2 b WHERE b.edition_id = bible_editions_v2.edition_id)
  AND chapter_count = (SELECT COUNT(*) FROM bible_chapters_v2 c WHERE c.edition_id = bible_editions_v2.edition_id)
  AND verse_row_count = (SELECT COUNT(*) FROM bible_verses_v2 v WHERE v.edition_id = bible_editions_v2.edition_id)
  THEN 1 ELSE NULL END
WHERE edition_id IN (SELECT edition_id FROM bible_editions);
