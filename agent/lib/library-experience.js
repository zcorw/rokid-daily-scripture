import { validEditionId } from './bible-data-source.js';
import { getWakeupGesture } from './temple-control.js';
import { createReadingExperience } from './reading-experience.js';
import { languageLabel } from './data-source.js';
import { buildDisplayBiblePages, displayPageIndexForVerse, displayVerseForPage } from './bible-reader-model.js';
import { getAgentLayout, getHostViewport, highlightLineFields, layoutForViewport, lineFields, menuWindow } from './agent-layout.js';
import { createReadingHistory } from './reading-history.js';
import { createVoiceDateInput } from './voice-date-input.js';
import { searchBooks } from './book-search.js';
import { createViewportSettings, resolveViewportBox } from './viewport-settings.js';
import { createViewportEditor, pageIndexForOffset } from './ink-pager.js';
import { createIdempotencyKey, formatVerseSelectionLabel } from './dochub-client.js';

const editionKey = (language) => 'rokid-daily-scripture.bible.edition.' + language;
const otherLanguage = (language) => language === 'ja' ? 'zh-CN' : 'ja';
const shortTitle = (title, limit = 10) => {
  const chars = Array.from(title || '');
  if (chars.length <= limit) return title || '';
  const name = title.replace(/\s*[（(][^）)]*[）)]$/, '');
  if (name && Array.from(name).length <= limit) return name;
  return chars.slice(0, limit - 1).join('') + '…';
};
const PREFERENCE_KEY = 'rokid-daily-scripture.language';

/** Host-independent module navigation. Full Bible content stays in Cloudflare. */
export function createLibraryExperience({ readEditions, readBooks, readChapter, onChange, config = {},
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, selectionTimeoutMs = 8000, pairingPollIntervalMs = 2500,
  preferenceStore, layout, hostViewport, enableViewport = false, createVoiceInput = createVoiceDateInput, dochubClient = null, onExit, ...dailyOptions }) {
  let host = hostViewport && Number.isFinite(hostViewport.width) && Number.isFinite(hostViewport.height)
    ? { width: Math.floor(hostViewport.width), height: Math.floor(hostViewport.height) }
    : getHostViewport();
  const hasViewport = Boolean(enableViewport);
  const viewportSettings = createViewportSettings({ preferenceStore });
  let effectiveBox = hasViewport ? viewportSettings.resolve(host.height) : resolveViewportBox(host.height, { height: null, top: 0 });
  let currentLayout = layout || layoutForViewport(host.width, effectiveBox.height);
  let viewportOrigin = 'daily';
  const viewportEditor = createViewportEditor({
    settings: viewportSettings,
    hostViewport: host,
    onChange(snap) { emitViewport(snap); },
    onDone() {
      const origin = viewportOrigin;
      effectiveBox = viewportSettings.resolve(host.height);
      const nextLayout = layoutForViewport(host.width, effectiveBox.height);
      applyLayout(nextLayout, false);
      module = origin;
      if (!visible || disposed) return;
      if (origin === 'daily') daily.show();
      else emit();
    },
  });
  let module = 'daily', screen = 'books', mode = 'library-list';
  let visible = true, disposed = false, generation = 0, timer = null;
  let dailyState = {}, lang = config.defaultLanguage || 'ja';
  let books = [], booksLang = '', bookIndex = 0, historyIndex = 0, chapterChoice = 1, chapter = null, chapterDisplay = null, pages = [], pageIndex = 0;
  let choiceIndex = 0, notice = '', retry = null, errorReturn = 'reading';
  const catalogs = {}, preferred = {};
  const canChooseEdition = typeof readEditions === 'function';
  const canClipNotion = Boolean(dochubClient && typeof dochubClient.isConfigured === 'function' && dochubClient.isConfigured());
  let currentEdition = null, editions = [], editionIndex = 0, choosingEdition = false;
  let reflowOffset = null;
  let searchActive = false, headerFocus = '', searchText = '', searchVoice = null, searchVoiceToken = 0;
  let highlightedVerses = new Set(), cameFromDaily = false;
  let clipCursorVerse = null, clipSelectedVerses = new Set(), clipOriginPage = 0, clipIdempotencyKey = '', clipConfirmIndex = 0;
  let pairingCode = '', pairingPollToken = '', pairingTimer = null, pairingAfterAction = '', pairingStatus = '', pairingError = '';
  let bindingChoiceIndex = 0;
  const history = createReadingHistory({ preferenceStore, now: dailyOptions.now });
  let store = preferenceStore;
  if (store === undefined) {
    try { store = typeof localStorage !== 'undefined' ? localStorage : null; } catch { store = null; }
  }
  let persistence = store && typeof store.getItem === 'function' && typeof store.setItem === 'function' ? 'device' : 'session';
  if (persistence === 'session') store = null;
  if (store) { try { store.getItem(PREFERENCE_KEY); } catch { store = null; persistence = 'session'; } }
  for (const language of ['ja', 'zh-CN']) {
    try {
      const value = store?.getItem(editionKey(language));
      if (validEditionId(value)) preferred[language] = value;
    } catch { /* Session preferences still work. */ }
  }
  function rememberEdition() {
    if (!currentEdition || currentEdition.edition_id === preferred[lang]) return;
    preferred[lang] = currentEdition.edition_id;
    try { store?.setItem(editionKey(lang), preferred[lang]); }
    catch { store = null; persistence = 'session'; }
  }
  function rememberLanguage() {
    if (store) {
      try { store.setItem(PREFERENCE_KEY, lang); } catch { store = null; persistence = 'session'; }
    }
  }
  const hasExit = typeof onExit === 'function';
  function getBibleMenuLayout() {
    let idx = 1; // 0 is language
    const editionIdx = canChooseEdition ? idx++ : -1;
    const clipIdx = (canClipNotion && screen === 'chapter' && chapter) ? idx++ : -1;
    const dailyIdx = idx++;
    const viewportIdx = hasViewport ? idx++ : -1;
    const notionBindIdx = canClipNotion ? idx++ : -1;
    const exitIdx = hasExit ? idx++ : -1;
    return { editionIdx, clipIdx, dailyIdx, viewportIdx, notionBindIdx, exitIdx, total: idx };
  }
  function clearPairingTimer() { if (pairingTimer !== null) { clearTimeoutFn(pairingTimer); pairingTimer = null; } }
  function resetClipState() { clipCursorVerse = null; clipSelectedVerses = new Set(); clipIdempotencyKey = ''; clipConfirmIndex = 0; }
  function selectableVerses() {
    const all = (chapterDisplay?.verses || []).filter((item) => item.kind !== 'omitted' && typeof item.text === 'string' && item.text.length > 0);
    const numbered = all.filter((item) => item.verse >= 1);
    return numbered.length ? numbered : all;
  }
  function selectedVerseObjects() {
    if (!clipSelectedVerses.size) return [];
    return selectableVerses().filter((item) => clipSelectedVerses.has(item.verse));
  }
  function clipHighlightRanges() {
    const list = selectableVerses();
    const ranges = [];
    for (const item of list) {
      const isSelected = clipSelectedVerses.has(item.verse);
      const isCursor = mode === 'clip-select' && item.verse === clipCursorVerse;
      if (!isSelected && !isCursor) continue;
      if (!isCursor) {
        ranges.push({ start: item.start_utf16, end: item.end_utf16 });
        continue;
      }
      const displaySlice = chapterDisplay?.text ? chapterDisplay.text.slice(item.start_utf16, item.end_utf16) : '';
      const badgeMatch = displaySlice.match(/^\[\d+\]\s*/);
      const badgeLen = badgeMatch ? badgeMatch[0].length : Math.min(3, item.end_utf16 - item.start_utf16);
      if (isSelected) {
        // Flip the [N] badge off while keeping the verse body inverted so the cursor stays obvious on selected verses.
        if (item.start_utf16 + badgeLen < item.end_utf16) {
          ranges.push({ start: item.start_utf16 + badgeLen, end: item.end_utf16 });
        } else {
          ranges.push({ start: item.start_utf16, end: item.end_utf16 });
        }
      } else {
        // Highlight only the [N] badge on an unselected verse under the cursor.
        ranges.push({ start: item.start_utf16, end: Math.min(item.end_utf16, item.start_utf16 + Math.max(1, badgeLen)) });
      }
    }
    return ranges;
  }
  function ensureVerseVisible(verseNum) {
    if (!chapterDisplay || !pages.length) return;
    const page = pages[pageIndex];
    const target = chapterDisplay.verses.find((item) => item.verse === verseNum);
    if (!target) return;
    if (!page || target.end_utf16 <= page.start_utf16 || target.start_utf16 >= page.end_utf16) {
      pageIndex = displayPageIndexForVerse(chapterDisplay, verseNum);
    }
  }
  const daily = createReadingExperience({ ...dailyOptions, config, preferenceStore, layout: currentLayout,
    setTimeoutFn, clearTimeoutFn, selectionTimeoutMs,
    onOpenCitation: openCitation,
    getRecent: () => history.latest(),
    onOpenRecent(entry) { return openFromDaily(entry, { resumeHistory: entry, highlightVerses: [] }); },
    onOpenViewport: hasViewport ? () => openViewportSettings('daily') : undefined,
    onExit: hasExit ? () => requestExit() : undefined,
    onChange(state) {
      dailyState = state;
      if (module === 'daily' && !viewportEditor.isActive() && visible && !disposed) {
        const bounds = menuWindow(state.menuTotal, state.choiceIndex || 0, effectiveBox.height);
        onChange({ ...state, module: 'daily', bookSearchVisible: false, historyVisible: false,
          searchFocused: false, historyFocused: false, searchActive: false, searchText: '', canAdjustViewport: hasViewport, canExit: hasExit,
          hostWidth: host.width, viewportHeight: effectiveBox.height, viewportTop: effectiveBox.top, viewportEditing: false,
          ...bounds, marker: 'RDS-AGENT-20261212-K' });
      }
    },
  });
  function clearTimer() { if (timer !== null) { clearTimeoutFn(timer); timer = null; } }
  function active(token) { return !disposed && visible && module === 'bible' && token === generation; }
  function currentBook() { return books[bookIndex]; }
  function emitViewport(snap = viewportEditor.getSnapshot()) {
    if (!visible || disposed || !snap.active) return;
    onChange({ module: viewportOrigin, mode: snap.mode === 'height' ? 'viewport-height' : 'viewport-position', screen,
      dateLabel: snap.title, sectionLabel: snap.sectionLabel,
      selectedLanguage: lang, languageLabel: languageLabel(lang), languagePersistence: persistence,
      ...lineFields(snap.guideLines), ...highlightLineFields(), rowCount: snap.layout.lines,
      listRow: -1, choiceIndex: 0, notice: '', statusLabel: '',
      hasCitation: false, citationLabel: '', canAdjustViewport: hasViewport, canExit: hasExit,
      bookSearchVisible: false, historyVisible: false, searchFocused: false, historyFocused: false, searchActive: false, searchText: '',
      hostWidth: host.width, viewportHeight: snap.viewportHeight, viewportTop: snap.viewportTop, viewportEditing: true,
      viewportMaxTop: snap.viewportMaxTop, viewportMinHeight: snap.viewportMinHeight, hostHeight: snap.hostHeight,
      menuStart: 0, menuEnd: 8, marker: 'RDS-AGENT-20261212-K' });
  }
  function openViewportSettings(origin = module) {
    if (disposed || !visible || !hasViewport) return;
    clearTimer(); clearPairingTimer(); cancelBookVoice();
    viewportOrigin = origin;
    if (origin === 'daily') daily.hide();
    else if (mode === 'bible-menu') mode = screen === 'chapter' ? 'reading' : 'library-list';
    effectiveBox = viewportSettings.resolve(host.height);
    viewportEditor.open(host);
  }
  function recordCurrentChapter() {
    if (!chapter || !chapterDisplay || !pages.length) return;
    const currentPage = pages[pageIndex];
    const verseObj = displayVerseForPage(chapterDisplay, pageIndex);
    history.record({
      editionId: currentEdition?.edition_id, editionTitle: currentEdition?.title,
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
        pageIndex = pageIndexForOffset(nextPages, offset);
        chapterDisplay = nextDisplay;
        pages = nextPages;
      }
      currentLayout = next;
      if (module === 'bible' && chapter && screen === 'chapter') recordCurrentChapter();
      daily.setLayout(next);
    }
    if (shouldEmit && !viewportEditor.isActive()) {
      if (module === 'bible') emit();
      else if (dailyState.phase) daily.show();
    }
  }
  function emit() {
    if (!visible || disposed || module !== 'bible' || viewportEditor.isActive()) return;
    const book = currentBook();
    const historyEntries = history.list();
    let title = '圣经书卷', section = languageLabel(lang), lines = [], selectedRow = -1;
    let hlFields = highlightLineFields();
    if (mode === 'edition-list') {
      title = '选择译本';
      section = `${editionIndex + 1}/${editions.length} · ${languageLabel(lang)}`;
      const start = Math.floor(editionIndex / currentLayout.lines) * currentLayout.lines;
      lines = editions.slice(start, start + currentLayout.lines).map((entry) =>
        (entry.edition_id === currentEdition?.edition_id ? '✓ ' : '  ') + shortTitle(entry.title, currentLayout.columns - 2));
      selectedRow = editionIndex - start;
    } else if (screen === 'books') {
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
          const version = entry.editionTitle ? ' · ' + shortTitle(entry.editionTitle, 6) : '';
          return `${name} 第${entry.chapter}章 · 第${entry.pageIndex + 1}页${version}`;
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
      if (currentEdition && chapter) title += ' · ' + shortTitle(currentEdition.title);
      section = `${chapter?.chapter || ''}章 · ${languageLabel(lang)} ${pageIndex + 1}/${pages.length || '—'}`;
      const currentPage = pages[pageIndex];
      lines = (currentPage?.lines || []).map((line) => line.replace(/(?:\r\n|\r|\n)$/, ''));
      if ((mode === 'clip-select' || mode === 'clip-confirm' || mode === 'clip-saving' || mode === 'clip-error') && chapterDisplay && currentPage) {
        hlFields = highlightLineFields(currentPage.lines, currentPage.start_utf16, clipHighlightRanges());
      } else if (mode === 'reading' && chapterDisplay && currentPage && highlightedVerses.size) {
        const ranges = chapterDisplay.verses
          .filter((item) => highlightedVerses.has(item.verse))
          .map((item) => ({ start: item.start_utf16, end: item.end_utf16 }));
        hlFields = highlightLineFields(currentPage.lines, currentPage.start_utf16, ranges);
      }
    }
    const selVerses = selectedVerseObjects();
    const selNums = selVerses.map((item) => item.verse);
    const clipRange = formatVerseSelectionLabel(selNums);
    const clipSummary = (clipRange && chapter)
      ? `${shortTitle(book?.name || '', 8)} ${chapter.chapter}:${shortTitle(clipRange, 14)}（共${selVerses.length}节）`
      : '';
    if (screen === 'books' && mode === 'library-list' && notice) title = notice;
    if (mode === 'bible-menu') { title = '阅读选项'; section = ''; }
    else if (mode === 'clip-select') {
      const cursorSelected = clipCursorVerse !== null && clipSelectedVerses.has(clipCursorVerse);
      if (selVerses.length > 0) {
        title = `已选 ${shortTitle(clipRange, 12)}（${selVerses.length}节）`;
        section = `第${clipCursorVerse ?? ''}节${cursorSelected ? '✓' : ''} · 双击提交`;
      } else {
        title = `摘录选节 · 第${clipCursorVerse ?? ''}节`;
        section = '单击勾选 · 双击退出';
      }
    } else if (mode === 'clip-confirm') {
      title = `确认摘录 · ${shortTitle(book?.name || '', 6)} ${chapter?.chapter || ''}:${shortTitle(clipRange, 10)}`;
      section = `共${selVerses.length}节`;
    } else if (mode === 'clip-saving') {
      title = '正在摘录到 Notion'; section = '';
    } else if (mode === 'clip-error') {
      title = '摘录未完成'; section = '';
    } else if (mode === 'notion-pairing') {
      title = '绑定 Notion（DocHub）'; section = pairingCode ? '10分钟内有效' : '';
    } else if (mode === 'notion-binding') {
      title = 'Notion 绑定设置'; section = dochubClient?.isBound() ? '已绑定' : '未绑定';
    } else if (mode === 'book-search-listening') { title = '语音搜索书名'; section = '中文语音'; }
    else if (mode === 'book-search-loading') { title = '匹配书卷'; section = ''; }
    else if (mode === 'book-search-error' || mode === 'book-search-empty') { title = '书名未确认'; section = ''; }
    else if (mode === 'reading' && notice) title = notice;
    const menuLayout = getBibleMenuLayout();
    const bindingCount = dochubClient?.isBound() ? 3 : 2;
    const activeMenuTotal = mode === 'notion-binding' ? bindingCount : menuLayout.total;
    const activeChoice = mode === 'notion-binding' ? bindingChoiceIndex : choiceIndex;
    const bounds = menuWindow(activeMenuTotal, activeChoice, effectiveBox.height);
    const notionBinding = canClipNotion ? dochubClient.getBinding() : null;
    onChange({ module: 'bible', mode, screen, dateLabel: title, sectionLabel: section,
      selectedLanguage: lang, languageLabel: languageLabel(lang), languagePersistence: persistence,
      ...lineFields(lines), ...hlFields, rowCount: currentLayout.lines,
      listRow: selectedRow, choiceIndex: activeChoice, notice, statusLabel: '',
      editionId: currentEdition?.edition_id || '', editionTitle: shortTitle(currentEdition?.title || '', 16),
      canChooseEdition, canClipNotion,
      clipIndex: menuLayout.clipIdx, dailyIndex: menuLayout.dailyIdx,
      viewportIndex: menuLayout.viewportIdx, notionBindIndex: menuLayout.notionBindIdx, exitIndex: menuLayout.exitIdx,
      notionBound: Boolean(notionBinding),
      notionTargetTitle: shortTitle(notionBinding?.targetTitle || '', 12),
      notionPersistence: canClipNotion ? dochubClient.getPersistence() : 'session',
      pairingCode, pairingStatus, pairingError,
      clipCursorVerse, clipSelectedVerses: selNums, clipSummary, clipConfirmIndex,
      hasCitation: false, citationLabel: '', canAdjustViewport: hasViewport, canExit: hasExit,
      hostWidth: host.width, viewportHeight: effectiveBox.height, viewportTop: effectiveBox.top, viewportEditing: false,
      ...bounds,
      bookSearchVisible: screen === 'books' && mode === 'library-list',
      historyVisible: screen === 'books' && mode === 'library-list' && !searchActive,
      searchFocused: headerFocus === 'search',
      historyFocused: headerFocus === 'history',
      searchActive,
      searchText,
      catalogBooks: screen === 'books' && !searchActive && mode === 'library-list'
        ? books.map((item) => ({ book_id: item.book_id, name: item.name, chapter_count: item.chapter_count }))
        : null,
      currentBookMeta: book ? { book_id: book.book_id, name: book.name, chapter_count: book.chapter_count } : null,
      bookId: book?.book_id, chapterNumber: chapter?.chapter, chapterChoice,
      pageIndex, pageCount: pages.length, bookIndex, bookCount: books.length,
      historyIndex, historyCount: historyEntries.length,
      highlightedVerses: [...highlightedVerses],
      marker: 'RDS-AGENT-20261212-K' });
  }
  function armMenuTimer() {
    clearTimer();
    timer = setTimeoutFn(() => {
      timer = null;
      if (mode === 'bible-menu') {
        mode = screen === 'chapter' ? 'reading' : 'library-list';
        emit();
      }
    }, selectionTimeoutMs);
  }
  async function loadCatalog(language, id = preferred[language]) {
    const result = await readBooks(language, id, preferred[otherLanguage(language)]);
    if (id && result.edition?.edition_id !== id) throw Error('书卷目录与译本不一致');
    return result;
  }
  function useCatalog(language, result) {
    catalogs[language] = result.books;
    books = result.books.slice(); booksLang = language;
    currentEdition = result.edition || null;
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
      let supplemental = catalogs[other];
      if (!supplemental) {
        try { supplemental = (await loadCatalog(other)).books; } catch { /* Search local aliases only. */ }
      }
      if (!active(token) || screen !== 'books' || mode !== 'book-search-loading') return;
      const current = catalogs[lang] || [];
      books = searchBooks(text, { [lang]: current, [other]: supplemental }).map((match) => current.find((book) => book.book_id === match.book_id)).filter(Boolean);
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
    cameFromDaily = false; highlightedVerses = new Set();
    module = 'bible'; screen = 'books'; clearTimer(); notice = ''; retry = null;
    const token = ++generation;
    mode = 'bible-loading'; emit();
    try {
      let result;
      try { result = await loadCatalog(lang); }
      catch (error) {
        if (!active(token) || !preferred[lang] || error?.code !== 'NO_EDITION') throw error;
        result = await loadCatalog(lang, null);
        if (!active(token)) return;
        notice = '原译本不可用，已打开默认译本目录';
      }
      if (!active(token)) return;
      useCatalog(lang, result);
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
  function selectBookById(bookId) {
    if (disposed || !visible || module !== 'bible' || screen !== 'books' || mode !== 'library-list') return false;
    const source = books.length ? books : (catalogs[lang] || []);
    const idx = source.findIndex((item) => item.book_id === bookId);
    if (idx < 0) return false;
    books = source.slice();
    bookIndex = idx;
    const selected = books[bookIndex];
    searchActive = false; headerFocus = ''; notice = ''; retry = null;
    if (Number(selected.chapter_count) === 1) {
      return openChapter(1, { bookIdOverride: selected.book_id, editionId: currentEdition?.edition_id, highlightVerses: [], fromDaily: false });
    }
    selectBook();
    return true;
  }
  function selectChapter(chapterNumber) {
    if (disposed || !visible || module !== 'bible' || screen !== 'chapters' || mode !== 'library-list') return false;
    const selected = currentBook();
    if (!selected) return false;
    const num = Math.floor(Number(chapterNumber));
    if (!Number.isSafeInteger(num) || num < 1 || num > Number(selected.chapter_count)) return false;
    chapterChoice = num;
    return openChapter(num, { editionId: currentEdition?.edition_id, highlightVerses: [], fromDaily: false });
  }
  async function openChapter(number, { language = lang, editionId = preferred[language], fromEnd = false, verse, bookIdOverride, highlightVerses, fromDaily, resumeHistory } = {}) {
    if (disposed || !visible || module !== 'bible') return;
    if (resumeHistory?.editionId && resumeHistory.lang) {
      language = resumeHistory.lang;
      editionId = resumeHistory.editionId;
    }
    const bookId = bookIdOverride ?? currentBook()?.book_id;
    const returnMode = screen === 'chapter' && chapter ? 'reading' : 'library-list';
    const token = ++generation;
    clearTimer(); mode = 'bible-loading'; notice = ''; retry = null; emit();
    const again = () => openChapter(number, { language, editionId, fromEnd, verse, bookIdOverride, highlightVerses, fromDaily, resumeHistory });
    try {
      // Resolve metadata and content before committing either language or position.
      const catalog = language === booksLang && catalogs[language] && (!editionId || currentEdition?.edition_id === editionId)
        ? { books: catalogs[language], edition: currentEdition } : await loadCatalog(language, editionId);
      if (!active(token)) return;
      const nextBookIndex = catalog.books.findIndex((book) => book.book_id === bookId);
      if (nextBookIndex < 0) throw new Error('所选译本中没有这本书卷');
      const nextId = catalog.edition?.edition_id;
      const nextChapter = await readChapter(bookId, number, language, nextId, preferred[otherLanguage(language)]);
      if (!active(token)) return;
      if (nextId && nextChapter.edition_id !== nextId) throw Error('章节与译本不一致');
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
      useCatalog(language, catalog); bookIndex = nextBookIndex; lang = language;
      chapter = nextChapter; chapterDisplay = nextDisplay; pages = nextPages; pageIndex = Math.max(0, nextIndex); chapterChoice = number;
      reflowOffset = null;
      if (highlightVerses !== undefined) highlightedVerses = new Set(highlightVerses);
      else if (chapter?.book_id !== bookId || chapter?.chapter !== number) highlightedVerses = new Set();
      if (fromDaily !== undefined) cameFromDaily = fromDaily;
      screen = 'chapter'; mode = 'reading'; rememberLanguage(); rememberEdition(); recordCurrentChapter();
      if (missingVerse) notice = choosingEdition ? '该译本无对应节，已回章首' : '该语言无对应节，已回章首';
      else if (choosingEdition && nextChapter.verses.some((item) => item.verse === verse && item.kind === 'omitted')) {
        notice = '该译本此节为缺省标记';
      }
      choosingEdition = false;
      emit();
    } catch (error) { if (active(token)) failed(error, again, returnMode); }
  }
  function openCitation(citation) {
    if (!citation || !Number.isSafeInteger(citation.book_id) || !Number.isSafeInteger(citation.chapter)) return;
    const verses = Array.isArray(citation.verses) ? citation.verses : [];
    const verse = verses.length ? verses[0] : (Number.isSafeInteger(citation.primaryVerse) ? citation.primaryVerse : undefined);
    return openFromDaily(citation, { verse, highlightVerses: verses });
  }
  function openFromDaily(target, options) {
    if (disposed || !visible) return;
    if (module === 'daily') {
      lang = dailyState.selectedLanguage || lang;
      daily.hide();
    }
    cancelBookVoice(); searchActive = false; headerFocus = ''; searchText = '';
    cameFromDaily = true;
    module = 'bible'; screen = 'chapter'; chapter = null; chapterDisplay = null; pages = []; pageIndex = 0;
    highlightedVerses = new Set();
    return openChapter(target.chapter, { ...options, bookIdOverride: target.book_id, fromDaily: true });
  }
  function cancelEdition() {
    generation++; clearTimer(); choosingEdition = false;
    mode = screen === 'chapter' ? 'reading' : 'library-list';
    notice = ''; retry = null; emit();
  }
  async function chooseEdition() {
    if (!canChooseEdition || !visible || disposed || viewportEditor.isActive() || module !== 'bible'
      || (mode !== 'bible-menu' && !(choosingEdition && mode === 'bible-error'))) return;
    const token = ++generation;
    const returnMode = screen === 'chapter' ? 'reading' : 'library-list';
    clearTimer(); choosingEdition = true; mode = 'bible-loading'; notice = ''; retry = null; emit();
    try {
      const result = await readEditions(lang);
      if (!active(token)) return;
      if (!result.length) throw Error('当前语言没有可用译本');
      editions = result;
      editionIndex = Math.max(0, editions.findIndex((item) => item.edition_id === currentEdition?.edition_id));
      mode = 'edition-list'; emit();
    } catch (error) { if (active(token)) failed(error, chooseEdition, returnMode); }
  }
  async function switchCatalogLanguage(targetLang = otherLanguage(lang), editionId = preferred[targetLang]) {
    if (disposed || !visible || module !== 'bible') return false;
    const token = ++generation;
    const prevBookId = currentBook()?.book_id;
    const keepChapters = screen === 'chapters' && Number.isSafeInteger(prevBookId);
    const again = () => switchCatalogLanguage(targetLang, editionId);
    clearTimer(); cancelBookVoice(); searchActive = false; headerFocus = ''; searchText = '';
    mode = 'bible-loading'; notice = ''; retry = null; emit();
    try {
      let result;
      try { result = await loadCatalog(targetLang, editionId); }
      catch (error) {
        if (!active(token) || !editionId || error?.code !== 'NO_EDITION') throw error;
        result = await loadCatalog(targetLang, null);
        if (!active(token)) return;
        notice = '原译本不可用，已打开默认译本目录';
      }
      if (!active(token)) return;
      useCatalog(targetLang, result);
      lang = targetLang;
      rememberLanguage();
      rememberEdition();
      choosingEdition = false;
      if (keepChapters) {
        const idx = books.findIndex((item) => item.book_id === prevBookId);
        if (idx >= 0) {
          bookIndex = idx;
          chapterChoice = Math.min(chapterChoice, books[idx].chapter_count);
          screen = 'chapters';
        } else {
          bookIndex = 0;
          screen = 'books';
        }
      } else {
        bookIndex = 0;
        screen = 'books';
      }
      mode = 'library-list';
      emit();
      return true;
    } catch (error) {
      if (active(token)) failed(error, again, 'library-list');
      return false;
    }
  }
  function switchBibleText(language = otherLanguage(lang), editionId = preferred[language]) {
    if (screen !== 'chapter' || !chapter) {
      return switchCatalogLanguage(language, editionId);
    }
    let verse;
    if (chapterDisplay && pages[pageIndex]) {
      const page = pages[pageIndex];
      const activeHl = highlightedVerses.size
        ? chapterDisplay.verses.find((item) => highlightedVerses.has(item.verse) && item.end_utf16 > page.start_utf16 && item.start_utf16 < page.end_utf16)
        : null;
      verse = activeHl ? activeHl.verse : displayVerseForPage(chapterDisplay, pageIndex)?.verse;
    }
    return openChapter(chapter.chapter, { language, editionId, verse, highlightVerses: [...highlightedVerses] });
  }
  function returnDaily() {
    if (disposed || !visible) return;
    generation++; clearTimer(); clearPairingTimer(); cancelBookVoice(); resetClipState(); searchActive = false; cameFromDaily = false; highlightedVerses = new Set();
    module = 'daily'; notice = ''; retry = null;
    daily.show();
    if (dailyState.selectedLanguage !== lang) return daily.switchLanguage(lang);
  }
  function requestExit() {
    if (disposed || !visible || !hasExit) return;
    generation++; clearTimer(); clearPairingTimer(); cancelBookVoice(); resetClipState();
    if (mode === 'bible-menu') { mode = screen === 'chapter' ? 'reading' : 'library-list'; emit(); }
    return onExit();
  }
  function openMenu() { mode = 'bible-menu'; choiceIndex = 0; notice = ''; emit(); armMenuTimer(); }
  function openCatalogMenu() {
    if (disposed || !visible || viewportEditor.isActive() || module !== 'bible') return false;
    if (mode !== 'library-list' || (screen !== 'books' && screen !== 'chapters')) return false;
    openMenu();
    return true;
  }
  async function startNotionPairing(afterAction = 'bind-only', initialNotice = '') {
    if (disposed || !visible || !canClipNotion || module !== 'bible') return false;
    clearTimer(); clearPairingTimer(); cancelBookVoice();
    const token = ++generation;
    pairingAfterAction = afterAction;
    pairingCode = ''; pairingPollToken = '';
    pairingStatus = '正在获取绑定短码…'; pairingError = '';
    notice = initialNotice;
    mode = 'notion-pairing';
    emit();
    try {
      const started = await dochubClient.startPairing('Rokid Glasses');
      if (!active(token) || mode !== 'notion-pairing') return false;
      pairingCode = started.shortCode;
      pairingPollToken = started.pollToken;
      pairingStatus = '等待 PC 端确认绑定…';
      pairingError = '';
      emit();
      const schedulePoll = () => {
        clearPairingTimer();
        pairingTimer = setTimeoutFn(async () => {
          pairingTimer = null;
          if (!active(token) || mode !== 'notion-pairing' || !pairingPollToken) return;
          try {
            const polled = await dochubClient.pollPairing(pairingPollToken);
            if (!active(token) || mode !== 'notion-pairing') return;
            if (polled?.status === 'confirmed') {
              const title = shortTitle(polled.targetTitle || dochubClient.getBinding()?.targetTitle || 'Notion', 10);
              pairingCode = ''; pairingPollToken = ''; pairingStatus = ''; pairingError = '';
              if (pairingAfterAction === 'retry-save' && clipSelectedVerses.size > 0) {
                notice = `已绑定：${title}`;
                await saveNotionClip();
              } else if (pairingAfterAction === 'clip' && screen === 'chapter' && chapter) {
                startNotionClip(`已绑定：${title}`);
              } else {
                mode = screen === 'chapter' ? 'reading' : 'library-list';
                notice = `已绑定：${title}`;
                emit();
              }
              return;
            }
            if (polled?.status === 'expired') {
              pairingCode = ''; pairingPollToken = '';
              pairingStatus = '';
              pairingError = '短码已过期，单击重新获取';
              emit();
              return;
            }
            schedulePoll();
          } catch (error) {
            if (!active(token) || mode !== 'notion-pairing') return;
            pairingCode = ''; pairingPollToken = '';
            pairingStatus = '';
            pairingError = error?.message || '检查绑定状态失败，单击重试';
            emit();
          }
        }, pairingPollIntervalMs);
      };
      schedulePoll();
      return true;
    } catch (error) {
      if (!active(token)) return false;
      pairingCode = ''; pairingPollToken = '';
      pairingStatus = '';
      pairingError = error?.message || '获取配对短码失败，单击重试';
      emit();
      return false;
    }
  }
  function startNotionClip(initialNotice = '') {
    if (disposed || !visible || !canClipNotion || module !== 'bible' || screen !== 'chapter' || !chapter) return false;
    clearTimer(); clearPairingTimer();
    if (!dochubClient.isBound()) {
      return startNotionPairing('clip', initialNotice);
    }
    const list = selectableVerses();
    if (!list.length) {
      mode = 'reading'; notice = '本章没有可摘录的经文'; emit(); return false;
    }
    clipOriginPage = pageIndex;
    const currentPage = pages[pageIndex];
    const onPage = currentPage
      ? list.find((item) => item.end_utf16 > currentPage.start_utf16 && item.start_utf16 < currentPage.end_utf16)
      : null;
    const first = onPage || list[0];
    clipCursorVerse = first.verse;
    clipSelectedVerses = new Set();
    clipIdempotencyKey = '';
    clipConfirmIndex = 0;
    notice = initialNotice;
    mode = 'clip-select';
    ensureVerseVisible(clipCursorVerse);
    emit();
    return true;
  }
  async function saveNotionClip() {
    if (disposed || !visible || !canClipNotion || module !== 'bible' || screen !== 'chapter' || !chapter) return false;
    const verses = selectedVerseObjects();
    if (!verses.length) {
      mode = 'clip-select'; emit(); return false;
    }
    clearTimer(); clearPairingTimer();
    const token = ++generation;
    const verseNums = verses.map((item) => item.verse);
    const lo = verseNums[0];
    const hi = verseNums[verseNums.length - 1];
    const rangeLabel = formatVerseSelectionLabel(verseNums);
    if (!clipIdempotencyKey) {
      clipIdempotencyKey = createIdempotencyKey(`b${chapter.book_id}c${chapter.chapter}n${verses.length}`);
    }
    mode = 'clip-saving'; notice = ''; emit();
    try {
      const result = await dochubClient.appendBibleClip({
        bookName: currentBook()?.name || `书卷 ${chapter.book_id}`,
        chapter: chapter.chapter,
        startVerse: lo,
        endVerse: hi,
        verses,
        editionTitle: currentEdition?.title || '',
        lang,
        idempotencyKey: clipIdempotencyKey,
      });
      if (!active(token)) return false;
      resetClipState();
      pageIndex = Math.max(0, Math.min(pages.length - 1, clipOriginPage));
      mode = 'reading';
      const target = result?.targetTitle ? `（${shortTitle(result.targetTitle, 8)}）` : '';
      notice = `已摘录 ${chapter.chapter}:${rangeLabel}${target}`;
      emit();
      return true;
    } catch (error) {
      if (!active(token)) return false;
      if (error?.isDeviceRevoked || error?.code === 'NOT_BOUND') {
        return startNotionPairing('retry-save', '绑定已失效，请重新配对');
      }
      mode = 'clip-error';
      notice = error?.message || '摘录到 Notion 失败，请重试';
      emit();
      return false;
    }
  }
  function openNotionBinding() {
    if (disposed || !visible || !canClipNotion || module !== 'bible') return false;
    clearTimer(); clearPairingTimer();
    bindingChoiceIndex = 0;
    notice = '';
    mode = 'notion-binding';
    emit();
    return true;
  }
  function activate() {
    if (disposed || !visible) return;
    if (viewportEditor.isActive()) { viewportEditor.confirm(); return; }
    if (module === 'daily') return daily.activate();
    if (mode === 'book-search-listening') { try { return searchVoice?.stop(); } catch { return; } }
    if (mode === 'book-search-loading') return;
    if (mode === 'book-search-error' || mode === 'book-search-empty') return startBookSearch();
    if (mode === 'bible-loading') return;
    if (mode === 'bible-error') return retry?.();
    if (mode === 'edition-list') {
      const id = editions[editionIndex].edition_id;
      if (id === currentEdition?.edition_id) return cancelEdition();
      return switchBibleText(lang, id);
    }
    if (mode === 'clip-saving') return;
    if (mode === 'clip-select') {
      if (clipCursorVerse === null) return;
      if (clipSelectedVerses.has(clipCursorVerse)) clipSelectedVerses.delete(clipCursorVerse);
      else clipSelectedVerses.add(clipCursorVerse);
      clipIdempotencyKey = '';
      notice = '';
      emit();
      return;
    }
    if (mode === 'clip-confirm') {
      if (clipConfirmIndex === 0) return saveNotionClip();
      if (clipConfirmIndex === 1) {
        mode = 'clip-select';
        notice = '';
        emit();
        return;
      }
      resetClipState();
      pageIndex = Math.max(0, Math.min(pages.length - 1, clipOriginPage));
      mode = 'reading';
      notice = '';
      emit();
      return;
    }
    if (mode === 'clip-error') return saveNotionClip();
    if (mode === 'notion-pairing') {
      if (pairingError || !pairingCode) return startNotionPairing(pairingAfterAction || 'bind-only');
      return;
    }
    if (mode === 'clip-confirm') {
      clipConfirmIndex = (clipConfirmIndex + delta + 3) % 3;
      emit();
      return;
    }
    if (mode === 'notion-binding') {
      const bound = Boolean(dochubClient?.isBound());
      if (bindingChoiceIndex === 0) return startNotionPairing('bind-only');
      if (bound && bindingChoiceIndex === 1) {
        dochubClient.clearBinding();
        bindingChoiceIndex = 0;
        notice = '已清除本机 Notion 绑定';
        emit();
        return;
      }
      mode = screen === 'chapter' ? 'reading' : 'library-list';
      notice = '';
      emit();
      return;
    }
    if (mode === 'bible-menu') {
      const menuLayout = getBibleMenuLayout();
      if (choiceIndex === 0) return switchBibleText();
      if (canChooseEdition && choiceIndex === menuLayout.editionIdx) return chooseEdition();
      if (canClipNotion && choiceIndex === menuLayout.clipIdx) return startNotionClip();
      if (choiceIndex === menuLayout.dailyIdx) return returnDaily();
      if (hasViewport && choiceIndex === menuLayout.viewportIdx) return openViewportSettings('bible');
      if (canClipNotion && choiceIndex === menuLayout.notionBindIdx) return openNotionBinding();
      if (hasExit && choiceIndex === menuLayout.exitIdx) return requestExit();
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
      return openChapter(entry.chapter, { bookIdOverride: entry.book_id, highlightVerses: [], fromDaily: false, resumeHistory: entry });
    }
    if (screen === 'chapters') return openChapter(chapterChoice, { editionId: currentEdition?.edition_id, highlightVerses: [], fromDaily: false });
    openMenu();
  }
  function navigate(delta) {
    if (viewportEditor.isActive()) { viewportEditor.step(delta); return; }
    if (mode.startsWith('book-search-')) return;
    if (mode === 'bible-loading' || mode === 'clip-saving' || mode === 'notion-pairing' || mode === 'clip-error') return;
    if (mode === 'clip-select') {
      const list = selectableVerses();
      if (!list.length) return;
      const idx = Math.max(0, list.findIndex((item) => item.verse === clipCursorVerse));
      const next = list[Math.max(0, Math.min(list.length - 1, idx + delta))];
      clipCursorVerse = next.verse;
      ensureVerseVisible(clipCursorVerse);
      emit();
      return;
    }
    if (mode === 'clip-confirm') {
      clipConfirmIndex = (clipConfirmIndex + delta + 3) % 3;
      emit();
      return;
    }
    if (mode === 'notion-binding') {
      const total = dochubClient?.isBound() ? 3 : 2;
      bindingChoiceIndex = (bindingChoiceIndex + delta + total) % total;
      emit();
      return;
    }
    if (mode === 'edition-list') {
      editionIndex = Math.max(0, Math.min(editions.length - 1, editionIndex + delta));
      emit(); return;
    }
    if (mode === 'bible-error') {
      if (choosingEdition) return cancelEdition();
      if (cameFromDaily && !chapter) return returnDaily();
      if (errorReturn === 'library-list' && (!books.length || booksLang !== lang)) return;
      mode = errorReturn; notice = ''; retry = null; emit(); return;
    }
    if (mode === 'bible-menu') {
      const menuLayout = getBibleMenuLayout();
      choiceIndex = (choiceIndex + delta + menuLayout.total) % menuLayout.total; emit(); armMenuTimer(); return;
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
      generation++; clearTimer(); cancelBookVoice(); searchActive = false; cameFromDaily = false; highlightedVerses = new Set();
      choosingEdition = false;
      if (viewportEditor.isActive()) viewportEditor.cancel();
      effectiveBox = hasViewport ? viewportSettings.resolve(host.height) : resolveViewportBox(host.height, { height: null, top: 0 });
      module = 'daily'; visible = true;
      return daily.start(query);
    },
    activate, chooseEdition,
    chooseCitation() { if (!viewportEditor.isActive() && module === 'daily') return daily.chooseCitation(); },
    chooseRecent() { if (!viewportEditor.isActive() && module === 'daily') return daily.chooseRecent(); },
    chooseLanguage() {
      if (viewportEditor.isActive()) return;
      if (module === 'daily') return daily.chooseLanguage();
      if (mode === 'bible-menu') return switchBibleText();
    },
    chooseViewport() {
      if (viewportEditor.isActive() || !hasViewport) return;
      if (module === 'daily') return daily.chooseViewport();
      if (mode === 'bible-menu') return openViewportSettings('bible');
    },
    chooseExit() {
      if (viewportEditor.isActive()) return;
      if (module === 'daily') return daily.chooseExit();
      if (mode === 'bible-menu') return requestExit();
    },
    handleHeadDirection(direction) {
      if (disposed || !visible || viewportEditor.isActive() || module !== 'daily') return false;
      return daily.handleHeadDirection(direction);
    },
    handleVoiceWakeup(event) {
      if (disposed || !visible || viewportEditor.isActive()) return false;
      // Legacy hosts may omit the keyword or supply it in detail instead.
      const keyword = typeof event?.keyword === 'string' ? event.keyword : event?.detail?.keyword;
      if (getWakeupGesture({ keyword: typeof keyword === 'string' ? keyword : '' }, true) !== 'longPress') return false;
      if (module === 'daily') return daily.quickSwitchLanguage();
      if (module === 'bible' && screen === 'chapter' && mode === 'reading' && chapter) {
        switchBibleText();
        return true;
      }
      if (module === 'bible' && mode === 'library-list' && (screen === 'books' || screen === 'chapters')) {
        switchCatalogLanguage(otherLanguage(lang));
        return true;
      }
      return false;
    },
    returnDaily, showBooks, openHistory, startBookSearch, openCitation, selectBookById, selectChapter, openCatalogMenu,
    chooseNotionClip() { if (!viewportEditor.isActive() && module === 'bible') return startNotionClip(); },
    chooseNotionBinding() { if (!viewportEditor.isActive() && module === 'bible') return openNotionBinding(); },
    confirmClipSave() { if (mode === 'clip-confirm') return saveNotionClip(); },
    continueClipSelect() { if (mode === 'clip-confirm') { mode = 'clip-select'; notice = ''; emit(); return true; } },
    cancelClipSelect() {
      if (mode === 'clip-confirm') {
        resetClipState();
        pageIndex = Math.max(0, Math.min(pages.length - 1, clipOriginPage));
        mode = 'reading'; notice = ''; emit(); return true;
      }
    },
    setLayout(next) { applyLayout(next, true); },
    setHostViewport(nextHost) {
      if (disposed || !nextHost || !Number.isFinite(nextHost.width) || !Number.isFinite(nextHost.height)) return;
      const w = Math.floor(nextHost.width), h = Math.floor(nextHost.height);
      if (w === host.width && h === host.height) return;
      host = { width: w, height: h };
      effectiveBox = hasViewport ? viewportSettings.resolve(h) : resolveViewportBox(h, { height: null, top: 0 });
      if (viewportEditor.isActive()) { viewportEditor.setHostViewport(host); return; }
      applyLayout(layoutForViewport(w, effectiveBox.height), true);
    },
    canHandleBack() {
      return !disposed && visible && (
        viewportEditor.isActive()
        || mode === 'bible-menu'
        || mode === 'clip-select'
        || mode === 'clip-confirm'
        || mode === 'clip-saving'
        || mode === 'clip-error'
        || mode === 'notion-pairing'
        || mode === 'notion-binding'
        || choosingEdition
        || !(module === 'bible' && screen === 'books' && !searchActive)
      );
    },
    handleBack() {
      if (disposed || !visible) return false;
      if (choosingEdition) { cancelEdition(); return true; }
      if (viewportEditor.isActive()) { viewportEditor.back(); return true; }
      if (module === 'bible' && (mode === 'clip-error' || mode === 'clip-confirm')) {
        mode = 'clip-select'; notice = ''; emit(); return true;
      }
      if (module === 'bible' && mode === 'clip-select') {
        if (clipSelectedVerses.size > 0) {
          clipConfirmIndex = 0;
          mode = 'clip-confirm';
          notice = '';
          emit();
          return true;
        }
        resetClipState();
        pageIndex = Math.max(0, Math.min(pages.length - 1, clipOriginPage));
        mode = 'reading'; notice = ''; emit(); return true;
      }
      if (module === 'bible' && mode === 'clip-saving') {
        generation++; resetClipState();
        pageIndex = Math.max(0, Math.min(pages.length - 1, clipOriginPage));
        mode = 'reading'; notice = ''; emit(); return true;
      }
      if (module === 'bible' && (mode === 'notion-pairing' || mode === 'notion-binding')) {
        generation++; clearPairingTimer();
        pairingCode = ''; pairingPollToken = ''; pairingStatus = ''; pairingError = '';
        if (pairingAfterAction === 'retry-save' && clipSelectedVerses.size > 0) {
          mode = 'clip-select'; notice = ''; emit(); return true;
        }
        resetClipState();
        mode = screen === 'chapter' ? 'reading' : 'library-list'; notice = ''; emit(); return true;
      }
      if (module === 'bible' && mode === 'bible-menu') {
        clearTimer();
        mode = screen === 'chapter' ? 'reading' : 'library-list';
        notice = '';
        emit();
        return true;
      }
      if (module === 'bible' && screen === 'books' && !searchActive) return false; // Root returns to the host.
      if (module === 'bible' && cameFromDaily) { returnDaily(); return true; }
      showBooks(); return true;
    },
    handleKey(code) {
      if (disposed || !visible) return false;
      if (code === 'Backspace') return this.handleBack();
      if (viewportEditor.isActive()) {
        return viewportEditor.handleKey(code);
      }
      if (module === 'daily') return daily.handleKey(code);
      if (code === 'Enter') { activate(); return true; }
      if (code === 'ArrowUp' || code === 'ArrowDown') { navigate(code === 'ArrowUp' ? -1 : 1); return true; }
      if (mode === 'clip-confirm' && (code === 'ArrowLeft' || code === 'ArrowRight')) { navigate(code === 'ArrowLeft' ? -1 : 1); return true; }
      return false;
    },
    hide() {
      if (disposed) return;
      visible = false; generation++; clearTimer(); clearPairingTimer(); cancelBookVoice(); daily.hide();
      if (viewportEditor.isActive()) {
        viewportEditor.cancel();
        effectiveBox = viewportSettings.resolve(host.height);
        module = viewportOrigin;
      }
      if (searchActive) {
        searchActive = false; headerFocus = ''; searchText = '';
        books = (catalogs[lang] || []).slice(); bookIndex = 0; screen = 'books'; mode = 'library-list';
      }
      if (choosingEdition) cancelEdition();
      if (['bible-menu', 'clip-select', 'clip-confirm', 'clip-saving', 'clip-error', 'notion-pairing', 'notion-binding'].includes(mode)) {
        resetClipState();
        pairingCode = ''; pairingPollToken = ''; pairingStatus = ''; pairingError = '';
        mode = screen === 'chapter' ? 'reading' : 'library-list';
      }
      // A hidden in-flight request must not leave a permanent loading screen.
      if (mode === 'bible-loading') {
        if (cameFromDaily && !chapter) { module = 'daily'; cameFromDaily = false; highlightedVerses = new Set(); }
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
    destroy() { if (disposed) return; disposed = true; visible = false; generation++; clearTimer(); clearPairingTimer(); cancelBookVoice(); resetClipState(); daily.destroy(); books = []; pages = []; },
  };
}
