CREATE TABLE IF NOT EXISTS bible_editions_v2 (
  lang TEXT NOT NULL CHECK (lang IN ('ja', 'zh-CN')),
  edition_id TEXT NOT NULL PRIMARY KEY CHECK (length(edition_id) BETWEEN 1 AND 96 AND edition_id GLOB '[a-zA-Z0-9]*' AND edition_id NOT GLOB '*[^a-zA-Z0-9._-]*'),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
  title TEXT NOT NULL,
  revision TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  book_count INTEGER NOT NULL CHECK (book_count > 0),
  chapter_count INTEGER NOT NULL CHECK (chapter_count > 0),
  verse_row_count INTEGER NOT NULL CHECK (verse_row_count > 0),
  object_prefix TEXT NOT NULL UNIQUE
);
CREATE UNIQUE INDEX IF NOT EXISTS bible_default_by_language_v2 ON bible_editions_v2(lang) WHERE is_default = 1;
CREATE TABLE IF NOT EXISTS bible_books_v2 (
  edition_id TEXT NOT NULL REFERENCES bible_editions_v2(edition_id),
  book_id INTEGER NOT NULL CHECK (book_id BETWEEN 1 AND 66),
  name TEXT NOT NULL,
  section TEXT NOT NULL,
  chapter_count INTEGER NOT NULL CHECK (chapter_count > 0),
  verse_row_count INTEGER NOT NULL CHECK (verse_row_count > 0),
  PRIMARY KEY (edition_id, book_id)
);
CREATE TABLE IF NOT EXISTS bible_book_aliases_v2 (
  edition_id TEXT NOT NULL,
  alias TEXT NOT NULL CHECK (length(alias) > 0),
  book_id INTEGER NOT NULL,
  PRIMARY KEY (edition_id, alias),
  FOREIGN KEY (edition_id, book_id) REFERENCES bible_books_v2(edition_id, book_id)
);
CREATE TABLE IF NOT EXISTS bible_chapters_v2 (
  edition_id TEXT NOT NULL,
  book_id INTEGER NOT NULL,
  chapter_number INTEGER NOT NULL CHECK (chapter_number > 0),
  source_chapter_id INTEGER NOT NULL,
  verse_row_count INTEGER NOT NULL CHECK (verse_row_count > 0),
  object_key TEXT NOT NULL,
  object_sha256 TEXT NOT NULL,
  object_bytes INTEGER NOT NULL CHECK (object_bytes > 0),
  object_offset INTEGER NOT NULL CHECK (object_offset >= 0),
  PRIMARY KEY (edition_id, book_id, chapter_number),
  FOREIGN KEY (edition_id, book_id) REFERENCES bible_books_v2(edition_id, book_id)
);
CREATE TABLE IF NOT EXISTS bible_verses_v2 (
  edition_id TEXT NOT NULL,
  book_id INTEGER NOT NULL,
  chapter_number INTEGER NOT NULL,
  verse_number INTEGER NOT NULL CHECK (verse_number >= 0),
  verse_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('verse', 'superscription', 'omitted')),
  label TEXT NOT NULL,
  verse_index INTEGER NOT NULL CHECK (verse_index >= 0),
  anchor_id TEXT NOT NULL,
  start_utf16 INTEGER NOT NULL CHECK (start_utf16 >= 0),
  end_utf16 INTEGER NOT NULL CHECK (end_utf16 > start_utf16),
  offset_match TEXT NOT NULL CHECK (offset_match IN ('exact', 'whitespace', 'acrostic')),
  PRIMARY KEY (edition_id, book_id, chapter_number, verse_number),
  UNIQUE (edition_id, verse_id),
  UNIQUE (edition_id, anchor_id),
  FOREIGN KEY (edition_id, book_id, chapter_number)
    REFERENCES bible_chapters_v2(edition_id, book_id, chapter_number)
);
CREATE INDEX IF NOT EXISTS bible_aliases_by_book_v2 ON bible_book_aliases_v2(edition_id, book_id);
CREATE INDEX IF NOT EXISTS bible_books_by_section_v2 ON bible_books_v2(edition_id, section, book_id);
CREATE INDEX IF NOT EXISTS bible_verses_by_kind_v2 ON bible_verses_v2(edition_id, kind, book_id, chapter_number);
