CREATE TABLE IF NOT EXISTS bible_editions (
  lang TEXT PRIMARY KEY CHECK (lang IN ('ja', 'zh-CN')),
  edition_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  revision TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  book_count INTEGER NOT NULL CHECK (book_count > 0),
  chapter_count INTEGER NOT NULL CHECK (chapter_count > 0),
  verse_row_count INTEGER NOT NULL CHECK (verse_row_count > 0),
  object_prefix TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bible_books (
  lang TEXT NOT NULL REFERENCES bible_editions(lang),
  book_id INTEGER NOT NULL CHECK (book_id BETWEEN 1 AND 66),
  name TEXT NOT NULL,
  section TEXT NOT NULL,
  chapter_count INTEGER NOT NULL CHECK (chapter_count > 0),
  verse_row_count INTEGER NOT NULL CHECK (verse_row_count > 0),
  PRIMARY KEY (lang, book_id)
);
CREATE TABLE IF NOT EXISTS bible_book_aliases (
  lang TEXT NOT NULL,
  alias TEXT NOT NULL CHECK (length(alias) > 0),
  book_id INTEGER NOT NULL,
  PRIMARY KEY (lang, alias),
  FOREIGN KEY (lang, book_id) REFERENCES bible_books(lang, book_id)
);
CREATE TABLE IF NOT EXISTS bible_chapters (
  lang TEXT NOT NULL,
  book_id INTEGER NOT NULL,
  chapter_number INTEGER NOT NULL CHECK (chapter_number > 0),
  source_chapter_id INTEGER NOT NULL,
  verse_row_count INTEGER NOT NULL CHECK (verse_row_count > 0),
  object_key TEXT NOT NULL,
  object_sha256 TEXT NOT NULL,
  object_bytes INTEGER NOT NULL CHECK (object_bytes > 0),
  object_offset INTEGER NOT NULL CHECK (object_offset >= 0),
  PRIMARY KEY (lang, book_id, chapter_number),
  FOREIGN KEY (lang, book_id) REFERENCES bible_books(lang, book_id)
);
CREATE TABLE IF NOT EXISTS bible_verses (
  lang TEXT NOT NULL,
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
  PRIMARY KEY (lang, book_id, chapter_number, verse_number),
  UNIQUE (lang, verse_id),
  UNIQUE (lang, anchor_id),
  FOREIGN KEY (lang, book_id, chapter_number)
    REFERENCES bible_chapters(lang, book_id, chapter_number)
);
CREATE INDEX IF NOT EXISTS bible_aliases_by_book ON bible_book_aliases(lang, book_id);
CREATE INDEX IF NOT EXISTS bible_books_by_section ON bible_books(lang, section, book_id);
CREATE INDEX IF NOT EXISTS bible_verses_by_kind ON bible_verses(lang, kind, book_id, chapter_number);
