import { buildReadingPages, getLocalDate, isIsoDate, shiftDate } from './reader-model.js';
import { isSupportedLanguage, languageLabel, ReaderError } from './data-source.js';
import { highlightLineFields, lineFields } from './agent-layout.js';
import { citationsForDailyPage } from './bible-citation.js';

const PREFERENCE_KEY = 'rokid-daily-scripture.language';

function launchValue(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' || /^(null|undefined)$/i.test(trimmed) ? undefined : trimmed;
}

function runtimePreferences() {
  // Official Agent-isolated Web Storage; Ink may expose a lexical binding.
  // https://open.rokid.com/aiui/api/storage/storage-api?lang=zh-CN&version=0.19.0
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

function messageFor(error) {
  if (error?.code === 'NO_DATA') return '这一天没有经文数据';
  if (error?.code === 'NO_LANGUAGE') return '这一天没有所选语言的数据';
  if (['NETWORK', 'SERVICE', 'TIMEOUT', 'CONFIG', 'INVALID_DATE', 'INVALID_LANGUAGE'].includes(error?.code)) return error.message;
  return '经文数据无法读取，请重试';
}

function validateRecord(record, target, lang) {
  if (record?.date !== target || record?.language !== lang || record?.schema_version !== 1) {
    throw new ReaderError('INVALID_DATA', '返回的日期或语言不一致');
  }
}

/** Shared reading state. A future Widget can reuse the language transaction. */
export function createReaderSession({ readRecord, onChange, config = {}, now = () => Date.now(), preferenceStore,
  layout = { columns: 20, lines: 4 } }) {
  let generation = 0, visible = true, disposed = false;
  let pages = [], index = 0, date = '', dateNote = '', phase = 'idle', lastError = '';
  let automaticDate = false;
  let retainedRecord = null;
  let reflowAnchor = null;
  let pageCitations = [], citationIndex = -1;
  let store = preferenceStore === undefined ? runtimePreferences() : preferenceStore;
  let persistence = store && typeof store.getItem === 'function' && typeof store.setItem === 'function' ? 'device' : 'session';
  if (persistence === 'session') store = null;
  let preferredLanguage = config.defaultLanguage === undefined ? 'ja' : config.defaultLanguage;
  if (store) {
    try {
      const saved = store.getItem(PREFERENCE_KEY);
      if (isSupportedLanguage(saved)) preferredLanguage = saved;
    } catch { store = null; persistence = 'session'; }
  }
  let language = preferredLanguage;

  function remember(lang) {
    preferredLanguage = lang;
    if (store) {
      try { store.setItem(PREFERENCE_KEY, lang); }
      catch { store = null; persistence = 'session'; }
    }
  }

  function syncCitations() {
    pageCitations = phase === 'ready' && retainedRecord && pages[index]
      ? citationsForDailyPage(pages, index, retainedRecord) : [];
    citationIndex = pageCitations.length ? 0 : -1;
  }

  function emit() {
    if (!visible || disposed) return;
    const page = pages[index];
    const bodyLines = page ? page.lines.map((line) => line.replace(/(?:\r\n|\r|\n)$/, '')) : [];
    const activeCitation = citationIndex >= 0 && citationIndex < pageCitations.length ? pageCitations[citationIndex] : null;
    const hlRanges = activeCitation ? [{ start: activeCitation.start, end: activeCitation.end }] : [];
    onChange({
      phase, selectedDate: date, dateLabel: date + (config.timeZoneLabel ? ' ' + config.timeZoneLabel : ''),
      selectedLanguage: language, languageLabel: languageLabel(language), languagePersistence: persistence,
      selectedSection: page?.sectionKey || 'scripture',
      dateNote, sectionLabel: page ? `${page.section} ${index + 1}/${pages.length}` : '',
      bodyLines, ...lineFields(bodyLines), ...highlightLineFields(page?.lines || [], 0, hlRanges), rowCount: layout.lines,
      citationCount: pageCitations.length, citationIndex, activeCitation,
      hasCitation: Boolean(activeCitation), citationLabel: activeCitation?.label || '',
      footerLabel: phase === 'error' ? '单击选择 · 双击返回' :
        ((dateNote && dateNote !== '指定日期') ? dateNote : (page ? '上/下滑翻页 · 单击选择' : '正在读取…')),
      statusLabel: page ? '' : lastError || (phase === 'loading' ? '正在读取…' : '请选择日期'),
      marker: 'RDS-AGENT-20261212-K', pageIndex: index, pageCount: pages.length,
    });
  }

  const firstSection = (nextPages, section) => Math.max(0, nextPages.findIndex((page) => page.sectionKey === section));

  async function load(target, section = 'scripture', lang = language) {
    if (disposed) return;
    const token = ++generation;
    pages = []; retainedRecord = null; reflowAnchor = null; index = 0; date = target; lastError = '';
    pageCitations = []; citationIndex = -1;
    if (isSupportedLanguage(lang)) language = lang;
    if (!isIsoDate(target) || !isSupportedLanguage(lang)) {
      phase = 'error'; lastError = !isIsoDate(target) ? '日期无效，请使用 YYYY-MM-DD' : '仅支持日文或简体中文';
      emit(); return;
    }
    phase = 'loading'; emit();
    try {
      const record = await readRecord(target, lang);
      if (token !== generation || !visible || disposed) return;
      validateRecord(record, target, lang);
      pages = buildReadingPages(record, layout); retainedRecord = record; index = firstSection(pages, section);
      phase = 'ready'; syncCitations(); remember(lang);
    } catch (error) {
      if (token !== generation || !visible || disposed) return;
      pages = []; pageCitations = []; citationIndex = -1; phase = 'error'; lastError = messageFor(error);
    }
    emit();
  }

  return {
    async start(options = {}) {
      if (disposed) return;
      visible = true;
      const query = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
      const requestedDate = launchValue(query.date), requestedLanguage = launchValue(query.lang);
      automaticDate = requestedDate === undefined && !config.dateOverride;
      let target;
      if (requestedDate !== undefined) { target = requestedDate; dateNote = '指定日期'; }
      else if (config.dateOverride) { target = config.dateOverride; dateNote = '测试日期'; }
      else {
        target = getLocalDate(now(), config.utcOffsetMinutes); dateNote = '';
        if (!target) { target = config.buildDate; dateNote = '设备日期不可用 · 请确认日期'; }
      }
      return load(target, query.section || 'scripture', requestedLanguage === undefined ? preferredLanguage : requestedLanguage);
    },
    selectDate(target) { automaticDate = false; dateNote = '指定日期'; return load(target); },
    async confirmDate(target) {
      if (disposed || !visible) return { ok: false, cancelled: true };
      if (!isIsoDate(target)) return { ok: false, message: '日期无效，请使用 YYYY-MM-DD' };
      const token = ++generation, lang = language;
      try {
        const record = await readRecord(target, lang);
        if (disposed || !visible || token !== generation) return { ok: false, cancelled: true };
        validateRecord(record, target, lang);
        const nextPages = buildReadingPages(record, layout);
        pages = nextPages; retainedRecord = record; reflowAnchor = null; index = 0; date = target; phase = 'ready'; lastError = '';
        automaticDate = false; dateNote = '指定日期'; syncCitations(); remember(lang); emit();
        return { ok: true };
      } catch (error) {
        if (disposed || !visible || token !== generation) return { ok: false, cancelled: true };
        return { ok: false, code: error?.code, message: messageFor(error) };
      }
    },
    async confirmLanguage(lang) {
      if (disposed || !visible) return { ok: false, cancelled: true };
      if (!isSupportedLanguage(lang)) return { ok: false, code: 'INVALID_LANGUAGE', message: '仅支持日文或简体中文' };
      if (!isIsoDate(date)) return { ok: false, message: '请先选择有效日期' };
      if (lang === language && phase === 'ready') { generation++; return { ok: true }; }
      const token = ++generation, target = date, section = pages[index]?.sectionKey || 'scripture';
      try {
        const record = await readRecord(target, lang);
        if (disposed || !visible || token !== generation) return { ok: false, cancelled: true };
        validateRecord(record, target, lang);
        const nextPages = buildReadingPages(record, layout);
        const nextIndex = nextPages.findIndex((page) => page.sectionKey === section);
        if (nextIndex < 0) throw new ReaderError('INVALID_DATA', '所选章节不可用');
        pages = nextPages; retainedRecord = record; reflowAnchor = null; index = nextIndex; language = lang; phase = 'ready'; lastError = '';
        syncCitations(); remember(lang); emit();
        return { ok: true };
      } catch (error) {
        if (disposed || !visible || token !== generation) return { ok: false, cancelled: true };
        return { ok: false, code: error?.code, message: messageFor(error) };
      }
    },
    cancelConfirmation() { generation++; },
    setLayout(next) {
      if (disposed || (next.columns === layout.columns && next.lines === layout.lines)) return;
      const page = pages[index];
      let offset = 0;
      for (let i = 0; i < index; i++) {
        if (pages[i].sectionKey === page.sectionKey && pages[i].paragraphIndex === page.paragraphIndex) offset += pages[i].text.length;
      }
      if (!reflowAnchor && page) reflowAnchor = { sectionKey: page.sectionKey, paragraphIndex: page.paragraphIndex, offset };
      const anchor = reflowAnchor;
      const nextPages = retainedRecord ? buildReadingPages(retainedRecord, next) : [];
      let consumed = 0, nextIndex = 0;
      if (anchor) {
        for (let i = 0; i < nextPages.length; i++) {
          if (nextPages[i].sectionKey !== anchor.sectionKey || nextPages[i].paragraphIndex !== anchor.paragraphIndex) continue;
          nextIndex = i;
          if (consumed + nextPages[i].text.length > anchor.offset) break;
          consumed += nextPages[i].text.length;
        }
      }
      layout = next; pages = nextPages; index = nextIndex; syncCitations(); emit();
    },
    stepDate(delta) {
      const target = shiftDate(date, delta);
      if (!target) return;
      automaticDate = false; dateNote = '指定日期'; return load(target);
    },
    today() { return this.start({}); },
    retry() { return load(date); },
    next() { if (phase === 'ready') { reflowAnchor = null; const next = Math.min(pages.length - 1, index + 1); if (next !== index) { index = next; syncCitations(); } emit(); } },
    previous() { if (phase === 'ready') { reflowAnchor = null; const prev = Math.max(0, index - 1); if (prev !== index) { index = prev; syncCitations(); } emit(); } },
    stepCitation(delta = 1) {
      if (phase !== 'ready' || pageCitations.length <= 1) return false;
      citationIndex = (citationIndex + delta + pageCitations.length) % pageCitations.length;
      emit();
      return true;
    },
    toggleSection() {
      if (phase === 'error') return load(date);
      if (phase !== 'ready') return;
      reflowAnchor = null;
      index = pages[index]?.sectionKey === 'commentary' ? 0 : firstSection(pages, 'commentary'); syncCitations(); emit();
    },
    hide() { visible = false; generation++; if (phase === 'loading') phase = 'idle'; },
    show() {
      if (disposed) return;
      visible = true;
      if (automaticDate) {
        const current = getLocalDate(now(), config.utcOffsetMinutes);
        if (current && current !== date) { dateNote = ''; return load(current); }
      }
      if (phase === 'idle' && date) return load(date);
      emit();
    },
    destroy() { disposed = true; visible = false; generation++; pages = []; },
  };
}
