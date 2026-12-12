import { createReadingExperience } from './reading-experience.js';
import { languageLabel } from './data-source.js';
import { buildDisplayBiblePages, displayPageIndexForVerse, displayVerseForPage } from './bible-reader-model.js';
import { getAgentLayout, getHostViewport, highlightLineFields, layoutForViewport, lineFields, menuWindow } from './agent-layout.js';
import { createReadingHistory } from './reading-history.js';
import { createVoiceDateInput } from './voice-date-input.js';
import { searchBooks } from './book-search.js';
import { createViewportSettings, HEIGHT_STEP, resolveViewportBox, TOP_STEP } from './viewport-settings.js';

const PREFERENCE_KEY = 'rokid-daily-scripture.language';

/** Host-independent module navigation. Full Bible content stays in Cloudflare. */
export function createLibraryExperience({ readBooks, readChapter, onChange, config = {},
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, selectionTimeoutMs = 8000,
  preferenceStore, layout, hostViewport, enableViewport = false, createVoiceInput = createVoiceDateInput, onExit, ...dailyOptions }) {
  let host = hostViewport && Number.isFinite(hostViewport.width) && Number.isFinite(hostViewport.height)
    ? { width: Math.floor(hostViewport.width), height: Math.floor(hostViewport.height) }
    : getHostViewport();
  const hasViewport = Boolean(enableViewport);
  const viewportSettings = createViewportSettings({ preferenceStore });
  let effectiveBox = hasViewport ? viewportSettings.resolve(host.height) : resolveViewportBox(host.height, { height: null, top: 0 });
  let currentLayout = layout || layoutForViewport(host.width, effectiveBox.height);
  let viewportMode = null, viewportOrigin = 'daily', viewportDraft = { height: effectiveBox.height, top: effectiveBox.top }, viewportSaved = null;
  let module = 'daily', screen = 'books', mode = 'library-list';
  let visible = true, disposed = false, generation = 0, timer = null;
  let dailyState = {}, lang = config.defaultLanguage || 'ja';
  let books = [], booksLang = '', bookIndex = 0, historyIndex = 0, chapterChoice = 1, chapter = null, chapterDisplay = null, pages = [], pageIndex = 0;
  let choiceIndex = 0, notice = '', retry = null, errorReturn = 'reading';
  const catalogs = {};
  let reflowOffset = null;
  let searchActive = false, headerFocus = '', searchText = '', searchVoice = null, searchVoiceToken = 0;
  let highlightedVerses = new Set(), cameFromCitation = false;
  const history = createReadingHistory({ preferenceStore, now: dailyOptions.now });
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
  const daily = createReadingExperience({ ...dailyOptions, config, preferenceStore, layout: currentLayout, createVoiceInput,
    setTimeoutFn, clearTimeoutFn, selectionTimeoutMs,
    onOpenCitation(citation) { return openCitation(citation); },
    onOpenViewport: hasViewport ? () => openViewportSettings('daily') : undefined,
    onExit: hasExit ? () => requestExit() : undefined,
    onChange(state) {
      dailyState = state;
      if (module === 'daily' && !viewportMode && visible && !disposed) {
        const totalMenu = 3 + (state.hasCitation ? 1 : 0) + (hasViewport ? 1 : 0) + (hasExit ? 1 : 0);
        const bounds = menuWindow(totalMenu, state.choiceIndex || 0, effectiveBox.height);
        onChange({ ...state, module: 'daily', bookSearchVisible: false, historyVisible: false,
          searchFocused: false, historyFocused: false, searchText: '', canAdjustViewport: hasViewport, canExit: hasExit,
          viewportHeight: effectiveBox.height, viewportTop: effectiveBox.top, viewportEditing: false,
          ...bounds, marker: 'RDS-AGENT-20261212-K' });
      }
    },
  });
  function clearTimer() { if (timer !== null) { clearTimeoutFn(timer); timer = null; } }
  function active(token) { return !disposed && visible && module === 'bible' && token === generation; }
  function currentBook() { return books[bookIndex]; }
  function emitViewport() {
    if (!visible || disposed || !viewportMode) return;
    const draftBox = resolveViewportBox(host.height, viewportDraft);
    const draftLayout = layoutForViewport(host.width, draftBox.height);
    const isHeight = viewportMode === 'viewport-height';
    const title = isHeight ? '视窗高度' : '视窗位置';
    const section = isHeight
      ? `${draftBox.height}px · ${draftLayout.lines}行`
      : (draftBox.maxTop > 0 ? `距顶 ${draftBox.top}/${draftBox.maxTop}px` : '已满屏');
    const guide = isHeight
      ? ['上/下滑：增减高度（每步1行）', '单击：下一步调位置', '双击：取消并恢复']
      : [draftBox.maxTop > 0 ? '上/下滑：上下移动视窗' : '当前已满屏，无需移动位置', '单击：保存并生效', '双击：返回调高度'];
    onChange({ module: viewportOrigin, mode: viewportMode, screen, dateLabel: title, sectionLabel: section,
      selectedLanguage: lang, languageLabel: languageLabel(lang), languagePersistence: persistence,
      ...lineFields(guide), ...highlightLineFields(), rowCount: draftLayout.lines,
      listRow: -1, choiceIndex: 0, notice: '', statusLabel: '',
      hasCitation: false, citationLabel: '', canAdjustViewport: hasViewport, canExit: hasExit,
      bookSearchVisible: false, historyVisible: false, searchFocused: false, historyFocused: false, searchText: '',
      viewportHeight: draftBox.height, viewportTop: draftBox.top, viewportEditing: true,
      viewportMaxTop: draftBox.maxTop, viewportMinHeight: draftBox.minHeight, hostHeight: draftBox.hostHeight,
      menuStart: 0, menuEnd: 8, marker: 'RDS-AGENT-20261212-K' });
  }
  function openViewportSettings(origin = module) {
    if (disposed || !visible || !hasViewport) return;
    clearTimer(); cancelBookVoice();
    viewportOrigin = origin;
    if (origin === 'daily') daily.hide();
    else if (mode === 'bible-menu') mode = 'reading';
    viewportSaved = viewportSettings.get();
    effectiveBox = viewportSettings.resolve(host.height);
    viewportDraft = { height: effectiveBox.height, top: effectiveBox.top };
    viewportMode = 'viewport-height';
    emitViewport();
  }
  function closeViewportSettings(saveChanges) {
    if (!viewportMode) return;
    const origin = viewportOrigin;
    if (saveChanges) {
      viewportSettings.save(viewportDraft, host.height);
    } else if (viewportSaved) {
      viewportSettings.save(viewportSaved, host.height);
    }
    viewportMode = null; viewportSaved = null;
    effectiveBox = viewportSettings.resolve(host.height);
    const nextLayout = layoutForViewport(host.width, effectiveBox.height);
    applyLayout(nextLayout, false);
    if (origin === 'daily') {
      module = 'daily';
      daily.show();
    } else {
      module = 'bible';
      emit();
    }
  }
  function recordCurrentChapter() {
    if (!chapter || !chapterDisplay || !pages.length) return;
    const currentPage = pages[pageIndex];
    const verseObj = displayVerseForPage(chapterDisplay, pageIndex);
    history.record({
      book_id: chapter.book_id,
      chapter: chapter.chapter,
      pageIndex,
      offsetUtf16: currentPage?.start_utf16 || 0,
      verse: verseObj ? verseObj.verse : null,
      lang,
      columns: currentLayout.columns,
      lines: currentLayout.lines,
    });
  }
  function applyLayout(next, shouldEmit = true) {
    if (disposed) return;
    const changed = next.columns !== currentLayout.columns || next.lines !== currentLayout.lines;
    if (changed) {
      const offset = reflowOffset === null ? (pages[pageIndex]?.start_utf16 || 0) : reflowOffset;
      if (chapter) {
        reflowOffset = offset;
        const nextDisplay = buildDisplayBiblePages(chapter, next);
        const nextPages = nextDisplay.pages;
        pageIndex = Math.max(0, nextPages.findIndex((page) => page.end_utf16 > offset));
        chapterDisplay = nextDisplay;
        pages = nextPages;
      }
      currentLayout = next;
      if (chapter && screen === 'chapter') recordCurrentChapter();
      daily.setLayout(next);
    }
    if (shouldEmit && !viewportMode) {
      if (module === 'bible') emit();
      else if (dailyState.phase) daily.show();
    }
  }
  function emit() {
    if (!visible || disposed || module !== 'bible' || viewportMode) return;
    const book = currentBook();
    const historyEntries = history.list();
    let title = '圣经书卷', section = languageLabel(lang), lines = [], selectedRow = -1;
    let hlFields = highlightLineFields();
    if (screen === 'books') {
      section = `${bookIndex + 1}/${books.length || '—'} · ${languageLabel(lang)}`;
      if (searchActive) title = '搜索结果';
      const start = Math.floor(bookIndex / currentLayout.lines) * currentLayout.lines;
      lines = books.slice(start, start + currentLayout.lines).map((item) => item.name);
      selectedRow = headerFocus ? -1 : bookIndex - start;
    } else if (screen === 'history') {
      title = '观看历史';
      if (historyEntries.length) {
        historyIndex = Math.max(0, Math.min(historyEntries.length - 1, historyIndex));
        section = `${historyIndex + 1}/${historyEntries.length} · ${languageLabel(lang)}`;
        const start = Math.floor(historyIndex / currentLayout.lines) * currentLayout.lines;
        const catalogList = catalogs[lang] || books;
        lines = historyEntries.slice(start, start + currentLayout.lines).map((entry) => {
          const found = catalogList.find((b) => b.book_id === entry.book_id);
          const name = found ? found.name : `书卷 ${entry.book_id}`;
          return `${name} 第${entry.chapter}章 · 第${entry.pageIndex + 1}页`;
        });
        selectedRow = historyIndex - start;
      } else {
        section = languageLabel(lang);
        selectedRow = -1;
      }
    } else if (screen === 'chapters') {
      title = book?.name || '选择章节';
      section = `选章 ${chapterChoice}/${book?.chapter_count || '—'}`;
      const start = Math.floor((chapterChoice - 1) / currentLayout.lines) * currentLayout.lines + 1;
      for (let number = start; number < start + currentLayout.lines && number <= book.chapter_count; number++) lines.push(`第 ${number} 章`);
      selectedRow = (chapterChoice - 1) % currentLayout.lines;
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
    const bibleMenuTotal = 2 + (hasViewport ? 1 : 0) + (hasExit ? 1 : 0);
    const bounds = menuWindow(bibleMenuTotal, choiceIndex, effectiveBox.height);
    onChange({ module: 'bible', mode, screen, dateLabel: title, sectionLabel: section,
      selectedLanguage: lang, languageLabel: languageLabel(lang), languagePersistence: persistence,
      ...lineFields(lines), ...hlFields, rowCount: currentLayout.lines,
      listRow: selectedRow, choiceIndex, notice, statusLabel: '',
      hasCitation: false, citationLabel: '', canAdjustViewport: hasViewport, canExit: hasExit,
      viewportHeight: effectiveBox.height, viewportTop: effectiveBox.top, viewportEditing: false,
      ...bounds,
      bookSearchVisible: screen === 'books' && mode === 'library-list',
      historyVisible: screen === 'books' && mode === 'library-list' && !searchActive,
      searchFocused: headerFocus === 'search',
      historyFocused: headerFocus === 'history',
      searchText,
      bookId: book?.book_id, chapterNumber: chapter?.chapter, chapterChoice,
      pageIndex, pageCount: pages.length, bookIndex, bookCount: books.length,
      historyIndex, historyCount: historyEntries.length,
      highlightedVerses: [...highlightedVerses],
      marker: 'RDS-AGENT-20261212-K' });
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
      bookIndex = 0; headerFocus = '';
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
    searchActive = true; headerFocus = ''; searchText = ''; notice = '请说书名，例如“约翰福音”';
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
    cancelBookVoice(); searchActive = false; headerFocus = ''; searchText = '';
    cameFromCitation = false; highlightedVerses = new Set();
    module = 'bible'; screen = 'books'; clearTimer(); notice = ''; retry = null;
    const token = ++generation;
    mode = 'bible-loading'; emit();
    try {
      const result = await catalog(lang);
      if (!active(token)) return;
      books = result.slice(); booksLang = lang;
      bookIndex = 0;
      mode = 'library-list'; emit();
    } catch (error) { if (active(token)) failed(error, showBooks, 'library-list'); }
  }
  function openHistory() {
    if (disposed || !visible || module !== 'bible' || screen !== 'books' || mode !== 'library-list') return;
    cancelBookVoice(); searchActive = false; headerFocus = ''; searchText = ''; notice = ''; retry = null;
    screen = 'history'; historyIndex = 0;
    mode = history.list().length ? 'library-list' : 'history-empty';
    emit();
  }
  function selectBook() {
    const selected = currentBook();
    if (!selected) return;
    if (searchActive && catalogs[lang]?.length) {
      books = catalogs[lang].slice();
      const index = books.findIndex((item) => item.book_id === selected.book_id);
      if (index >= 0) bookIndex = index;
    }
    searchActive = false; headerFocus = '';
    screen = 'chapters'; mode = 'library-list'; notice = ''; retry = null;
    chapterChoice = chapter?.book_id === selected.book_id ? chapter.chapter : 1;
    emit();
  }
  async function openChapter(number, { language = lang, fromEnd = false, verse, bookIdOverride, highlightVerses, fromCitation, resumeHistory } = {}) {
    if (disposed || !visible || module !== 'bible') return;
    const bookId = bookIdOverride ?? currentBook()?.book_id;
    const returnMode = screen === 'chapter' && chapter ? 'reading' : 'library-list';
    const token = ++generation;
    clearTimer(); mode = 'bible-loading'; notice = ''; retry = null; emit();
    const again = () => openChapter(number, { language, fromEnd, verse, bookIdOverride, highlightVerses, fromCitation, resumeHistory });
    try {
      // Resolve metadata and content before committing either language or position.
      const nextBooks = (language === booksLang && books.length && !searchActive) ? books : (await catalog(language)).slice();
      if (!active(token)) return;
      const nextBookIndex = nextBooks.findIndex((book) => book.book_id === bookId);
      if (nextBookIndex < 0) throw new Error('所选语言中没有这本书卷');
      const nextChapter = await readChapter(bookId, number, language);
      if (!active(token)) return;
      const nextDisplay = buildDisplayBiblePages(nextChapter, currentLayout);
      const nextPages = nextDisplay.pages;
      let nextIndex = fromEnd ? nextPages.length - 1 : 0;
      const missingVerse = verse !== undefined && !nextChapter.verses.some((item) => item.verse === verse);
      if (verse !== undefined && !missingVerse) nextIndex = displayPageIndexForVerse(nextDisplay, verse);
      else if (resumeHistory) {
        if (resumeHistory.lang === language && resumeHistory.columns === currentLayout.columns
          && resumeHistory.lines === currentLayout.lines && resumeHistory.pageIndex < nextPages.length) {
          nextIndex = resumeHistory.pageIndex;
        } else if (resumeHistory.lang === language && resumeHistory.offsetUtf16 > 0) {
          const idx = nextPages.findIndex((p) => p.end_utf16 > resumeHistory.offsetUtf16);
          nextIndex = idx >= 0 ? idx : Math.min(nextPages.length - 1, resumeHistory.pageIndex || 0);
        } else if (resumeHistory.verse !== null && resumeHistory.verse !== undefined
          && nextChapter.verses.some((item) => item.verse === resumeHistory.verse)) {
          nextIndex = displayPageIndexForVerse(nextDisplay, resumeHistory.verse);
        } else {
          nextIndex = Math.max(0, Math.min(nextPages.length - 1, resumeHistory.pageIndex || 0));
        }
      }
      books = nextBooks; booksLang = language; bookIndex = nextBookIndex; lang = language;
      chapter = nextChapter; chapterDisplay = nextDisplay; pages = nextPages; pageIndex = Math.max(0, nextIndex); chapterChoice = number;
      reflowOffset = null;
      if (highlightVerses !== undefined) highlightedVerses = new Set(highlightVerses);
      else if (chapter?.book_id !== bookId || chapter?.chapter !== number) highlightedVerses = new Set();
      if (fromCitation !== undefined) cameFromCitation = fromCitation;
      screen = 'chapter'; mode = 'reading'; rememberLanguage(); recordCurrentChapter();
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
    cancelBookVoice(); searchActive = false; headerFocus = ''; searchText = '';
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
    if (viewportMode === 'viewport-height') { viewportMode = 'viewport-position'; emitViewport(); return; }
    if (viewportMode === 'viewport-position') { closeViewportSettings(true); return; }
    if (module === 'daily') return daily.activate();
    if (mode === 'book-search-listening') { try { return searchVoice?.stop(); } catch { return; } }
    if (mode === 'book-search-loading') return;
    if (mode === 'book-search-error' || mode === 'book-search-empty') return startBookSearch();
    if (mode === 'bible-loading') return;
    if (mode === 'bible-error') return retry?.();
    if (mode === 'bible-menu') {
      if (choiceIndex === 0) return switchBibleLanguage();
      if (choiceIndex === 1) return returnDaily();
      if (hasViewport && choiceIndex === 2) return openViewportSettings('bible');
      const exitIdx = 2 + (hasViewport ? 1 : 0);
      if (hasExit && choiceIndex === exitIdx) return requestExit();
      return;
    }
    if (screen === 'books') {
      if (headerFocus === 'history') return openHistory();
      if (headerFocus === 'search') return startBookSearch();
      return selectBook();
    }
    if (screen === 'history') {
      const entry = history.list()[historyIndex];
      if (!entry) return;
      return openChapter(entry.chapter, { bookIdOverride: entry.book_id, highlightVerses: [], fromCitation: false, resumeHistory: entry });
    }
    if (screen === 'chapters') return openChapter(chapterChoice, { highlightVerses: [], fromCitation: false });
    openMenu();
  }
  function navigate(delta) {
    if (viewportMode === 'viewport-height') {
      // ArrowUp (delta < 0) increases height; ArrowDown (delta > 0) decreases height.
      const step = delta < 0 ? HEIGHT_STEP : -HEIGHT_STEP;
      const box = resolveViewportBox(host.height, { height: viewportDraft.height + step, top: viewportDraft.top });
      viewportDraft = { height: box.height, top: box.top };
      emitViewport(); return;
    }
    if (viewportMode === 'viewport-position') {
      // ArrowUp (delta < 0) moves viewport up; ArrowDown (delta > 0) moves viewport down.
      const step = delta < 0 ? -TOP_STEP : TOP_STEP;
      const box = resolveViewportBox(host.height, { height: viewportDraft.height, top: viewportDraft.top + step });
      viewportDraft = { height: box.height, top: box.top };
      emitViewport(); return;
    }
    if (mode.startsWith('book-search-')) return;
    if (mode === 'bible-loading') return;
    if (mode === 'bible-error') {
      if (errorReturn === 'library-list' && (!books.length || booksLang !== lang)) return;
      if (cameFromCitation && !chapter) return returnDaily();
      mode = errorReturn; notice = ''; retry = null; emit(); return;
    }
    if (mode === 'bible-menu') {
      const count = 2 + (hasViewport ? 1 : 0) + (hasExit ? 1 : 0);
      choiceIndex = (choiceIndex + delta + count) % count; emit(); armMenuTimer(); return;
    }
    notice = '';
    if (screen === 'books') {
      if (headerFocus === 'history') {
        if (delta > 0) headerFocus = 'search';
      } else if (headerFocus === 'search') {
        if (delta < 0 && !searchActive) headerFocus = 'history';
        else if (delta > 0) { headerFocus = ''; bookIndex = 0; }
      } else if (bookIndex === 0 && delta < 0) {
        headerFocus = 'search';
      } else {
        bookIndex = Math.max(0, Math.min(books.length - 1, bookIndex + delta));
      }
    } else if (screen === 'history') {
      const count = history.list().length;
      if (count) historyIndex = Math.max(0, Math.min(count - 1, historyIndex + delta));
    } else if (screen === 'chapters') chapterChoice = Math.max(1, Math.min(currentBook().chapter_count, chapterChoice + delta));
    else {
      reflowOffset = null;
      const next = pageIndex + delta;
      if (next >= 0 && next < pages.length) {
        pageIndex = next;
        recordCurrentChapter();
      } else {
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
      viewportMode = null; viewportSaved = null;
      effectiveBox = hasViewport ? viewportSettings.resolve(host.height) : resolveViewportBox(host.height, { height: null, top: 0 });
      module = 'daily'; visible = true;
      return daily.start(query);
    },
    activate,
    chooseCitation() { if (!viewportMode && module === 'daily') return daily.chooseCitation(); },
    chooseDate() { if (!viewportMode && module === 'daily') return daily.chooseDate(); },
    chooseVoice() { if (!viewportMode && module === 'daily') return daily.chooseVoice(); },
    chooseLanguage() {
      if (viewportMode) return;
      if (module === 'daily') return daily.chooseLanguage();
      if (mode === 'bible-menu') return switchBibleLanguage();
    },
    chooseViewport() {
      if (viewportMode || !hasViewport) return;
      if (module === 'daily') return daily.chooseViewport();
      if (mode === 'bible-menu') return openViewportSettings('bible');
    },
    chooseExit() {
      if (viewportMode) return;
      if (module === 'daily') return daily.chooseExit();
      if (mode === 'bible-menu') return requestExit();
    },
    handleHeadGesture(gesture) {
      if (disposed || !visible || viewportMode || module !== 'daily') return false;
      return daily.handleHeadGesture(gesture);
    },
    returnDaily, showBooks, openHistory, startBookSearch, openCitation,
    setLayout(next) { applyLayout(next, true); },
    setHostViewport(nextHost) {
      if (disposed || !nextHost || !Number.isFinite(nextHost.width) || !Number.isFinite(nextHost.height)) return;
      const w = Math.floor(nextHost.width), h = Math.floor(nextHost.height);
      if (w === host.width && h === host.height) return;
      host = { width: w, height: h };
      effectiveBox = hasViewport ? viewportSettings.resolve(h) : resolveViewportBox(h, { height: null, top: 0 });
      if (viewportMode) { emitViewport(); return; }
      applyLayout(layoutForViewport(w, effectiveBox.height), true);
    },
    canHandleBack() { return !disposed && visible && (Boolean(viewportMode) || !(module === 'bible' && screen === 'books' && !searchActive)); },
    handleBack() {
      if (disposed || !visible) return false;
      if (viewportMode === 'viewport-position') { viewportMode = 'viewport-height'; emitViewport(); return true; }
      if (viewportMode === 'viewport-height') { closeViewportSettings(false); return true; }
      if (module === 'bible' && screen === 'books' && !searchActive) return false; // Root returns to the host.
      if (module === 'bible' && cameFromCitation) { returnDaily(); return true; }
      showBooks(); return true;
    },
    handleKey(code) {
      if (disposed || !visible) return false;
      if (code === 'Backspace') return this.handleBack();
      if (viewportMode) {
        if (code === 'Enter') { activate(); return true; }
        if (code === 'ArrowUp' || code === 'ArrowDown') { navigate(code === 'ArrowUp' ? -1 : 1); return true; }
        return false;
      }
      if (module === 'daily') return daily.handleKey(code);
      if (code === 'Enter') { activate(); return true; }
      if (code === 'ArrowUp' || code === 'ArrowDown') { navigate(code === 'ArrowUp' ? -1 : 1); return true; }
      return false;
    },
    hide() {
      if (disposed) return;
      visible = false; generation++; clearTimer(); cancelBookVoice(); daily.hide();
      if (viewportMode) {
        if (viewportSaved) viewportSettings.save(viewportSaved, host.height);
        viewportMode = null; viewportSaved = null;
        effectiveBox = viewportSettings.resolve(host.height);
        module = viewportOrigin;
      }
      if (searchActive) {
        searchActive = false; headerFocus = ''; searchText = '';
        books = (catalogs[lang] || []).slice(); bookIndex = 0; screen = 'books'; mode = 'library-list';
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
