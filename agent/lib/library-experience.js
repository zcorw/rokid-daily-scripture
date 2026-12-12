import { createReadingExperience } from './reading-experience.js';
import { languageLabel } from './data-source.js';
import { buildDisplayBiblePages, displayPageIndexForVerse, displayVerseForPage } from './bible-reader-model.js';
import { getAgentLayout, highlightLineFields, lineFields } from './agent-layout.js';
import { createRecentBook } from './recent-book.js';
import { createVoiceDateInput } from './voice-date-input.js';
import { searchBooks } from './book-search.js';

const PREFERENCE_KEY = 'rokid-daily-scripture.language';

/** Host-independent module navigation. Full Bible content stays in Cloudflare. */
export function createLibraryExperience({ readBooks, readChapter, onChange, config = {},
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, selectionTimeoutMs = 8000,
  preferenceStore, layout = getAgentLayout(), createVoiceInput = createVoiceDateInput, onExit, ...dailyOptions }) {
  let module = 'daily', screen = 'books', mode = 'library-list';
  let visible = true, disposed = false, generation = 0, timer = null;
  let dailyState = {}, lang = config.defaultLanguage || 'ja';
  let books = [], booksLang = '', bookIndex = 0, chapterChoice = 1, chapter = null, chapterDisplay = null, pages = [], pageIndex = 0;
  let choiceIndex = 0, notice = '', retry = null, errorReturn = 'reading';
  const catalogs = {};
  let reflowOffset = null;
  let searchActive = false, searchFocused = false, searchText = '', searchVoice = null, searchVoiceToken = 0;
  let highlightedVerses = new Set(), cameFromCitation = false;
  const recent = createRecentBook({ preferenceStore });
  let store = preferenceStore;
  if (store === undefined) {
    try { store = typeof localStorage !== 'undefined' ? localStorage : null; } catch { store = null; }
  }
  let persistence = store && typeof store.getItem === 'function' && typeof store.setItem === 'function' ? 'device' : 'session';
  if (persistence === 'session') store = null;
  if (store) { try { store.getItem(PREFERENCE_KEY); } catch { store = null; persistence = 'session'; } }
  function rememberLanguage() {
    if (store) {
      try { store.setItem(PREFERENCE_KEY, lang); } catch { store = null; persistence = 'session'; }
    }
  }
  const hasExit = typeof onExit === 'function';
  const daily = createReadingExperience({ ...dailyOptions, config, preferenceStore, layout, createVoiceInput,
    setTimeoutFn, clearTimeoutFn, selectionTimeoutMs,
    onOpenCitation(citation) { return openCitation(citation); },
    onExit: hasExit ? () => requestExit() : undefined,
    onChange(state) {
      dailyState = state;
      if (module === 'daily' && visible && !disposed) onChange({ ...state, module: 'daily', bookSearchVisible: false,
        searchFocused: false, searchText: '', canExit: hasExit, marker: 'RDS-AGENT-20261211-J' });
    },
  });
  function clearTimer() { if (timer !== null) { clearTimeoutFn(timer); timer = null; } }
  function active(token) { return !disposed && visible && module === 'bible' && token === generation; }
  function currentBook() { return books[bookIndex]; }
  function emit() {
    if (!visible || disposed || module !== 'bible') return;
    const book = currentBook();
    let title = '圣经书卷', section = languageLabel(lang), lines = [], selectedRow = -1;
    let hlFields = highlightLineFields();
    if (screen === 'books') {
      section = `${bookIndex + 1}/${books.length || '—'} · ${languageLabel(lang)}`;
      if (searchActive) title = '搜索结果';
      else if (books[0]?.book_id === recent.get()) title = '圣经书卷 · 最近置顶';
      const start = Math.floor(bookIndex / layout.lines) * layout.lines;
      lines = books.slice(start, start + layout.lines).map((item) => item.name);
      selectedRow = searchFocused ? -1 : bookIndex - start;
    } else if (screen === 'chapters') {
      title = book?.name || '选择章节';
      section = `选章 ${chapterChoice}/${book?.chapter_count || '—'}`;
      const start = Math.floor((chapterChoice - 1) / layout.lines) * layout.lines + 1;
      for (let number = start; number < start + layout.lines && number <= book.chapter_count; number++) lines.push(`第 ${number} 章`);
      selectedRow = (chapterChoice - 1) % layout.lines;
    } else {
      title = book?.name || '圣经原文';
      section = `${chapter?.chapter || ''}章 · ${languageLabel(lang)} ${pageIndex + 1}/${pages.length || '—'}`;
      const currentPage = pages[pageIndex];
      lines = (currentPage?.lines || []).map((line) => line.replace(/(?:\r\n|\r|\n)$/, ''));
      if (mode === 'reading' && chapterDisplay && currentPage && highlightedVerses.size) {
        const ranges = chapterDisplay.verses
          .filter((item) => highlightedVerses.has(item.verse))
          .map((item) => ({ start: item.start_utf16, end: item.end_utf16 }));
        hlFields = highlightLineFields(currentPage.lines, currentPage.start_utf16, ranges);
      }
    }
    if (mode === 'bible-menu') { title = '阅读选项'; section = ''; }
    else if (mode === 'book-search-listening') { title = '语音搜索书名'; section = '中文语音'; }
    else if (mode === 'book-search-loading') { title = '匹配书卷'; section = ''; }
    else if (mode === 'book-search-error' || mode === 'book-search-empty') { title = '书名未确认'; section = ''; }
    else if (mode === 'reading' && notice) title = notice;
    onChange({ module: 'bible', mode, screen, dateLabel: title, sectionLabel: section,
      selectedLanguage: lang, languageLabel: languageLabel(lang), languagePersistence: persistence,
      ...lineFields(lines), ...hlFields, rowCount: layout.lines,
      listRow: selectedRow, choiceIndex, notice, statusLabel: '',
      hasCitation: false, citationLabel: '', canExit: hasExit,
      bookSearchVisible: screen === 'books' && mode === 'library-list', searchFocused, searchText,
      bookId: book?.book_id, chapterNumber: chapter?.chapter, chapterChoice,
      pageIndex, pageCount: pages.length, bookIndex, bookCount: books.length,
      highlightedVerses: [...highlightedVerses],
      marker: 'RDS-AGENT-20261211-J' });
  }
  function armMenuTimer() {
    clearTimer();
    timer = setTimeoutFn(() => { timer = null; if (mode === 'bible-menu') { mode = 'reading'; emit(); } }, selectionTimeoutMs);
  }
  async function catalog(language) {
    if (!catalogs[language]) catalogs[language] = (await readBooks(language)).books;
    return catalogs[language];
  }
  function failed(error, again, returnMode) {
    mode = 'bible-error'; notice = error?.message || '圣经资料读取失败'; retry = again; errorReturn = returnMode; emit();
  }
  function cancelBookVoice() {
    searchVoiceToken++;
    const previous = searchVoice; searchVoice = null;
    if (previous) { try { previous.cancel(); } catch { /* Recorder already released. */ } }
  }
  async function matchBookSearch(text, token) {
    try {
      // Supplemental aliases are optional: their network failure cannot discard the current catalog.
      const other = lang === 'ja' ? 'zh-CN' : 'ja';
      if (!catalogs[other]) { try { await catalog(other); } catch { /* Use available names and local aliases. */ } }
      if (!active(token) || screen !== 'books' || mode !== 'book-search-loading') return;
      const current = catalogs[lang] || [];
      books = searchBooks(text, catalogs).map((match) => current.find((book) => book.book_id === match.book_id)).filter(Boolean);
      bookIndex = 0; searchFocused = false;
      mode = books.length ? 'library-list' : 'book-search-empty';
      notice = books.length ? '' : '没有匹配的书卷，请说完整一些';
      emit();
    } catch {
      if (!active(token)) return;
      mode = 'book-search-error'; notice = '书名匹配失败，请重试'; emit();
    }
  }
  function startBookSearch() {
    if (disposed || !visible || module !== 'bible' || screen !== 'books'
      || !['library-list', 'book-search-error', 'book-search-empty'].includes(mode) || booksLang !== lang) return;
    clearTimer(); cancelBookVoice();
    const token = ++generation, voiceToken = searchVoiceToken;
    searchActive = true; searchFocused = false; searchText = ''; notice = '请说书名，例如“约翰福音”';
    mode = 'book-search-listening'; emit();
    const listening = () => active(token) && voiceToken === searchVoiceToken && mode === 'book-search-listening';
    const failedVoice = (error) => {
      if (!listening()) return;
      cancelBookVoice(); mode = 'book-search-error'; notice = error?.message || '语音识别失败，请重试'; emit();
    };
    try {
      const input = createVoiceInput({ lang: 'zh-CN',
        onState(state) {
          if (!listening()) return;
          if (state === 'preparing') notice = '等待录音授权…';
          else if (state === 'listening') notice = '请说书名，单击结束录音';
          else if (state === 'recognizing') notice = '正在识别…';
          else return;
          emit();
        },
        onPartial(text) { if (listening()) { searchText = String(text || '').slice(0, 160); emit(); } },
        onFinal(text) {
          if (!listening()) return;
          cancelBookVoice(); searchText = String(text || '').slice(0, 160);
          mode = 'book-search-loading'; notice = '正在匹配书卷…'; emit();
          matchBookSearch(searchText, token);
        },
        onError: failedVoice,
      });
      searchVoice = input;
      const started = input.start();
      if (started?.catch) started.catch(failedVoice);
      // A synchronous callback can finish before start() returns.
      if (!listening()) { try { input.cancel(); } catch { /* Already finished. */ } }
    } catch (error) { failedVoice(error); }
  }
  async function showBooks() {
    if (disposed || !visible) return;
    if (module === 'daily') {
      lang = dailyState.selectedLanguage || lang;
      daily.hide();
    }
    cancelBookVoice(); searchActive = false; searchFocused = false; searchText = '';
    cameFromCitation = false; highlightedVerses = new Set();
    module = 'bible'; screen = 'books'; clearTimer(); notice = ''; retry = null;
    const token = ++generation;
    mode = 'bible-loading'; emit();
    try {
      const result = await catalog(lang);
      if (!active(token)) return;
      books = recent.order(result); booksLang = lang;
      bookIndex = 0;
      mode = 'library-list'; emit();
    } catch (error) { if (active(token)) failed(error, showBooks, 'library-list'); }
  }
  function selectBook() {
    const selected = currentBook();
    if (!selected) return;
    if (searchActive && catalogs[lang]?.length) {
      books = recent.order(catalogs[lang]);
      const index = books.findIndex((item) => item.book_id === selected.book_id);
      if (index >= 0) bookIndex = index;
    }
    searchActive = false; searchFocused = false;
    screen = 'chapters'; mode = 'library-list'; notice = ''; retry = null;
    chapterChoice = chapter?.book_id === selected.book_id ? chapter.chapter : 1;
    emit();
  }
  async function openChapter(number, { language = lang, fromEnd = false, verse, bookIdOverride, highlightVerses, fromCitation } = {}) {
    if (disposed || !visible || module !== 'bible') return;
    const bookId = bookIdOverride ?? currentBook()?.book_id;
    const returnMode = screen === 'chapter' && chapter ? 'reading' : 'library-list';
    const token = ++generation;
    clearTimer(); mode = 'bible-loading'; notice = ''; retry = null; emit();
    const again = () => openChapter(number, { language, fromEnd, verse, bookIdOverride, highlightVerses, fromCitation });
    try {
      // Resolve metadata and content before committing either language or position.
      const nextBooks = (language === booksLang && books.length) ? books : recent.order(await catalog(language));
      if (!active(token)) return;
      const nextBookIndex = nextBooks.findIndex((book) => book.book_id === bookId);
      if (nextBookIndex < 0) throw new Error('所选语言中没有这本书卷');
      const nextChapter = await readChapter(bookId, number, language);
      if (!active(token)) return;
      const nextDisplay = buildDisplayBiblePages(nextChapter, layout);
      const nextPages = nextDisplay.pages;
      let nextIndex = fromEnd ? nextPages.length - 1 : 0;
      const missingVerse = verse !== undefined && !nextChapter.verses.some((item) => item.verse === verse);
      if (verse !== undefined && !missingVerse) nextIndex = displayPageIndexForVerse(nextDisplay, verse);
      books = nextBooks; booksLang = language; bookIndex = nextBookIndex; lang = language;
      chapter = nextChapter; chapterDisplay = nextDisplay; pages = nextPages; pageIndex = Math.max(0, nextIndex); chapterChoice = number;
      reflowOffset = null;
      if (highlightVerses !== undefined) highlightedVerses = new Set(highlightVerses);
      else if (chapter?.book_id !== bookId || chapter?.chapter !== number) highlightedVerses = new Set();
      if (fromCitation !== undefined) cameFromCitation = fromCitation;
      screen = 'chapter'; mode = 'reading'; rememberLanguage(); recent.remember(bookId);
      if (missingVerse) notice = '该语言无对应节，已回章首';
      emit();
    } catch (error) { if (active(token)) failed(error, again, returnMode); }
  }
  function openCitation(citation) {
    if (disposed || !visible || !citation || !Number.isSafeInteger(citation.book_id) || !Number.isSafeInteger(citation.chapter)) return;
    if (module === 'daily') {
      lang = dailyState.selectedLanguage || lang;
      daily.hide();
    }
    cancelBookVoice(); searchActive = false; searchFocused = false; searchText = '';
    cameFromCitation = true;
    module = 'bible'; screen = 'chapter'; chapter = null; chapterDisplay = null; pages = []; pageIndex = 0;
    const verses = Array.isArray(citation.verses) ? citation.verses : [];
    const primary = verses.length ? verses[0] : (Number.isSafeInteger(citation.primaryVerse) ? citation.primaryVerse : undefined);
    return openChapter(citation.chapter, {
      language: lang, bookIdOverride: citation.book_id, verse: primary,
      highlightVerses: verses, fromCitation: true,
    });
  }
  function switchBibleLanguage() {
    let verse;
    if (chapterDisplay && pages[pageIndex]) {
      const page = pages[pageIndex];
      const activeHl = highlightedVerses.size
        ? chapterDisplay.verses.find((item) => highlightedVerses.has(item.verse) && item.end_utf16 > page.start_utf16 && item.start_utf16 < page.end_utf16)
        : null;
      verse = activeHl ? activeHl.verse : displayVerseForPage(chapterDisplay, pageIndex)?.verse;
    }
    return openChapter(chapter.chapter, { language: lang === 'ja' ? 'zh-CN' : 'ja', verse, highlightVerses: [...highlightedVerses] });
  }
  function returnDaily() {
    if (disposed || !visible) return;
    generation++; clearTimer(); cancelBookVoice(); searchActive = false; cameFromCitation = false; highlightedVerses = new Set();
    module = 'daily'; notice = ''; retry = null;
    daily.show();
    if (dailyState.selectedLanguage !== lang) return daily.switchLanguage(lang);
  }
  function requestExit() {
    if (disposed || !visible || !hasExit) return;
    generation++; clearTimer(); cancelBookVoice();
    if (mode === 'bible-menu') { mode = 'reading'; emit(); }
    return onExit();
  }
  function openMenu() { mode = 'bible-menu'; choiceIndex = 0; notice = ''; emit(); armMenuTimer(); }
  function activate() {
    if (disposed || !visible) return;
    if (module === 'daily') return daily.activate();
    if (mode === 'book-search-listening') { try { return searchVoice?.stop(); } catch { return; } }
    if (mode === 'book-search-loading') return;
    if (mode === 'book-search-error' || mode === 'book-search-empty') return startBookSearch();
    if (mode === 'bible-loading') return;
    if (mode === 'bible-error') return retry?.();
    if (mode === 'bible-menu') {
      if (choiceIndex === 0) return switchBibleLanguage();
      if (choiceIndex === 1) return returnDaily();
      if (hasExit && choiceIndex === 2) return requestExit();
      return;
    }
    if (screen === 'books') return searchFocused ? startBookSearch() : selectBook();
    if (screen === 'chapters') return openChapter(chapterChoice, { highlightVerses: [], fromCitation: false });
    openMenu();
  }
  function navigate(delta) {
    if (mode.startsWith('book-search-')) return;
    if (mode === 'bible-loading') return;
    if (mode === 'bible-error') {
      if (errorReturn === 'library-list' && (!books.length || booksLang !== lang)) return;
      if (cameFromCitation && !chapter) return returnDaily();
      mode = errorReturn; notice = ''; retry = null; emit(); return;
    }
    if (mode === 'bible-menu') { const count = hasExit ? 3 : 2; choiceIndex = (choiceIndex + delta + count) % count; emit(); armMenuTimer(); return; }
    notice = '';
    if (screen === 'books') {
      if (searchFocused) { if (delta > 0) { searchFocused = false; bookIndex = 0; } }
      else if (bookIndex === 0 && delta < 0) searchFocused = true;
      else bookIndex = Math.max(0, Math.min(books.length - 1, bookIndex + delta));
    }
    else if (screen === 'chapters') chapterChoice = Math.max(1, Math.min(currentBook().chapter_count, chapterChoice + delta));
    else {
      reflowOffset = null;
      const next = pageIndex + delta;
      if (next >= 0 && next < pages.length) pageIndex = next;
      else {
        const number = chapter.chapter + delta;
        if (number >= 1 && number <= currentBook().chapter_count) return openChapter(number, { fromEnd: delta < 0, highlightVerses: [] });
        notice = delta < 0 ? '已到本卷第一章' : '已到本卷最后一章';
      }
    }
    emit();
  }
  return {
    start(query) {
      if (disposed) return;
      generation++; clearTimer(); cancelBookVoice(); searchActive = false; cameFromCitation = false; highlightedVerses = new Set();
      module = 'daily'; visible = true;
      return daily.start(query);
    },
    activate,
    chooseCitation() { if (module === 'daily') return daily.chooseCitation(); },
    chooseDate() { if (module === 'daily') return daily.chooseDate(); },
    chooseVoice() { if (module === 'daily') return daily.chooseVoice(); },
    chooseLanguage() {
      if (module === 'daily') return daily.chooseLanguage();
      if (mode === 'bible-menu') return switchBibleLanguage();
    },
    chooseExit() {
      if (module === 'daily') return daily.chooseExit();
      if (mode === 'bible-menu') return requestExit();
    },
    handleHeadGesture(gesture) {
      if (disposed || !visible || module !== 'daily') return false;
      return daily.handleHeadGesture(gesture);
    },
    returnDaily, showBooks, startBookSearch, openCitation,
    setLayout(next) {
      if (disposed || (next.columns === layout.columns && next.lines === layout.lines)) return;
      const offset = reflowOffset === null ? (pages[pageIndex]?.start_utf16 || 0) : reflowOffset;
      if (chapter) {
        reflowOffset = offset;
        const nextDisplay = buildDisplayBiblePages(chapter, next);
        const nextPages = nextDisplay.pages;
        pageIndex = Math.max(0, nextPages.findIndex((page) => page.end_utf16 > offset));
        chapterDisplay = nextDisplay;
        pages = nextPages;
      }
      layout = next; daily.setLayout(next); emit();
    },
    canHandleBack() { return !disposed && visible && !(module === 'bible' && screen === 'books' && !searchActive); },
    handleBack() {
      if (disposed || !visible) return false;
      if (module === 'bible' && screen === 'books' && !searchActive) return false; // Root returns to the host.
      if (module === 'bible' && cameFromCitation) { returnDaily(); return true; }
      showBooks(); return true;
    },
    handleKey(code) {
      if (disposed || !visible) return false;
      if (code === 'Backspace') return this.handleBack();
      if (module === 'daily') return daily.handleKey(code);
      if (code === 'Enter') { activate(); return true; }
      if (code === 'ArrowUp' || code === 'ArrowDown') { navigate(code === 'ArrowUp' ? -1 : 1); return true; }
      return false;
    },
    hide() {
      if (disposed) return;
      visible = false; generation++; clearTimer(); cancelBookVoice(); daily.hide();
      if (searchActive) {
        searchActive = false; searchFocused = false; searchText = '';
        books = recent.order(catalogs[lang] || []); bookIndex = 0; screen = 'books'; mode = 'library-list';
      }
      if (mode === 'bible-menu') mode = 'reading';
      // A hidden in-flight request must not leave a permanent loading screen.
      if (mode === 'bible-loading') {
        if (cameFromCitation && !chapter) { module = 'daily'; cameFromCitation = false; highlightedVerses = new Set(); }
        else mode = screen === 'chapter' && chapter ? 'reading' : 'library-list';
      }
    },
    show() {
      if (disposed) return;
      visible = true;
      if (module === 'daily') return daily.show();
      if (screen === 'books' && (!books.length || booksLang !== lang)) return showBooks();
      emit();
    },
    destroy() { if (disposed) return; disposed = true; visible = false; generation++; clearTimer(); cancelBookVoice(); daily.destroy(); books = []; pages = []; },
  };
}
