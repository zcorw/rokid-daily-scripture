import { createReaderSession } from './reader-session.js';
import { isIsoDate } from './reader-model.js';
import { isSupportedLanguage, languageLabel } from './data-source.js';
import { menuWindow } from './agent-layout.js';

/** Interaction state shared by the compact Agent Page and a future Widget. */
export function createReadingExperience({ readRecord, config = {}, onChange,
  now = () => Date.now(),
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, selectionTimeoutMs = 8000, preferenceStore, layout,
  onOpenCitation, getRecent = () => null, onOpenRecent, onOpenViewport, onExit }) {
  let mode = 'reading';
  let choiceIndex = 0;
  let candidateLanguage = '';
  let notice = '';
  let visible = true;
  let disposed = false;
  let timer = null;
  let actionToken = 0;
  let reading = { phase: 'idle', dateLabel: '', selectedDate: '', sectionLabel: '', statusLabel: '正在读取…' };

  function canJumpCitation() {
    return Boolean(typeof onOpenCitation === 'function' && reading.hasCitation && reading.activeCitation);
  }
  function hasViewport() { return typeof onOpenViewport === 'function'; }
  function hasExit() { return typeof onExit === 'function'; }
  function menuOffset() { return canJumpCitation() ? 1 : 0; }
  function menuCount() { return 2 + menuOffset() + (hasViewport() ? 1 : 0) + (hasExit() ? 1 : 0); }

  function emit() {
    if (disposed || !visible) return;
    const valid = isIsoDate(reading.selectedDate);
    const note = reading.dateNote || '';
    const suffix = note === '测试日期' ? ' · 测试' : note.includes('日期不可用') ? ' · 日期待确认' : '';
    const hasJump = canJumpCitation();
    const citeHint = reading.citationCount > 1 ? ` · 引${reading.citationIndex + 1}/${reading.citationCount}` : '';
    const dateTitle = valid ? reading.selectedDate.slice(5).replace('-', '/') + citeHint : reading.dateLabel;
    const menuTotal = menuCount();
    const windowBounds = menuWindow(menuTotal, choiceIndex, (reading.rowCount || 10) * 28 + 64);
    onChange({ ...reading, mode, choiceIndex, menuTotal, candidateLanguage,
      candidateLanguageLabel: candidateLanguage ? languageLabel(candidateLanguage) : '', notice,
      hasRecent: mode === 'daily-menu' && Boolean(getRecent()),
      hasCitation: hasJump, citationLabel: hasJump ? reading.citationLabel : '',
      canAdjustViewport: hasViewport(), canExit: hasExit(), ...windowBounds,
      dateLabel: mode === 'reading' ? dateTitle : mode === 'daily-menu' ? '阅读选项' : '切换语言',
      sectionLabel: mode === 'reading' ? (reading.sectionLabel || '') + ' · ' + (reading.languageLabel || '日文') + suffix : '',
      marker: 'RDS-AGENT-20261212-K' });
  }

  const reader = createReaderSession({ readRecord, config, now, preferenceStore, layout, onChange(state) { reading = state; emit(); } });
  function clearTimer() { if (timer !== null) { clearTimeoutFn(timer); timer = null; } }
  function cancelSelection() {
    if (disposed) return;
    if (mode === 'language-loading') reader.cancelConfirmation();
    actionToken++; clearTimer(); mode = 'reading'; notice = ''; candidateLanguage = ''; emit();
  }
  function armTimer() {
    clearTimer();
    if (!disposed && visible && !['reading', 'language-loading'].includes(mode)) {
      timer = setTimeoutFn(() => { timer = null; cancelSelection(); }, selectionTimeoutMs);
    }
  }
  function openMenu() {
    if (disposed || !visible || reading.phase === 'loading') return;
    actionToken++;
    mode = 'daily-menu'; choiceIndex = 0; notice = ''; candidateLanguage = '';
    emit(); armTimer();
  }
  function chooseCitation() {
    if (disposed || !visible || mode !== 'daily-menu' || !canJumpCitation()) return;
    const target = reading.activeCitation;
    clearTimer(); actionToken++;
    mode = 'reading'; notice = ''; candidateLanguage = '';
    return onOpenCitation(target);
  }
  function chooseViewport() {
    if (disposed || !visible || mode !== 'daily-menu' || !hasViewport()) return;
    clearTimer(); actionToken++;
    mode = 'reading'; notice = ''; candidateLanguage = '';
    return onOpenViewport();
  }
  function chooseExit() {
    if (disposed || !visible || mode !== 'daily-menu' || !hasExit()) return;
    clearTimer(); actionToken++;
    mode = 'reading'; notice = ''; candidateLanguage = ''; emit();
    return onExit();
  }
  function chooseRecent() {
    if (disposed || !visible || mode !== 'daily-menu') return;
    const entry = getRecent();
    if (!entry || !onOpenRecent) { armTimer(); return; }
    clearTimer(); actionToken++;
    mode = 'reading'; notice = ''; candidateLanguage = '';
    return onOpenRecent(entry);
  }
  async function switchLanguage(target) {
    if (disposed || !visible || !isSupportedLanguage(target)) return;
    clearTimer(); candidateLanguage = target;
    mode = 'language-loading'; notice = '正在切换为' + languageLabel(target) + '…'; emit();
    const token = ++actionToken;
    const result = await reader.confirmLanguage(target);
    if (disposed || !visible || token !== actionToken || result.cancelled) return;
    if (result.ok) { mode = 'reading'; notice = ''; candidateLanguage = ''; emit(); }
    else { mode = 'language-error'; notice = result.message; emit(); armTimer(); }
  }
  function chooseLanguage() {
    if (disposed || !visible || !['daily-menu', 'language-error'].includes(mode)) return;
    const target = mode === 'language-error' && isSupportedLanguage(candidateLanguage)
      ? candidateLanguage : reading.selectedLanguage === 'ja' ? 'zh-CN' : 'ja';
    return switchLanguage(target);
  }
  function quickSwitchLanguage() {
    if (disposed || !visible || mode !== 'reading' || reading.phase === 'loading') return false;
    const target = reading.selectedLanguage === 'ja' ? 'zh-CN' : 'ja';
    switchLanguage(target);
    return true;
  }
  function activate() {
    if (disposed || !visible) return;
    if (mode === 'reading') return openMenu();
    if (mode === 'daily-menu') {
      const offset = menuOffset();
      if (offset && choiceIndex === 0) return chooseCitation();
      if (choiceIndex === offset) return chooseRecent();
      if (choiceIndex === offset + 1) return chooseLanguage();
      const viewportIdx = offset + 2;
      if (hasViewport() && choiceIndex === viewportIdx) return chooseViewport();
      const exitIdx = viewportIdx + (hasViewport() ? 1 : 0);
      if (hasExit() && choiceIndex === exitIdx) return chooseExit();
      return;
    }
    if (mode === 'language-error') return chooseLanguage();
  }
  function handleHeadGesture(gesture) {
    if (disposed || !visible || mode !== 'reading') return false;
    const value = typeof gesture === 'string' ? gesture.toLowerCase() : '';
    if (value === 'left' || value === 'turn_left') return reader.stepCitation(-1);
    if (value === 'right' || value === 'turn_right' || value === 'shake' || value === 'nod') return reader.stepCitation(1);
    return false;
  }
  return {
    start(query) {
      if (disposed) return;
      actionToken++; clearTimer();
      mode = 'reading'; choiceIndex = 0; candidateLanguage = ''; notice = '';
      visible = true; return reader.start(query);
    },
    activate, chooseCitation, chooseRecent, chooseLanguage, quickSwitchLanguage, chooseViewport, chooseExit, cancelSelection, switchLanguage, handleHeadGesture,
    setLayout(next) { reader.setLayout(next); },
    handleKey(code) {
      if (disposed || !visible || !['Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) return false;
      if (code === 'ArrowLeft' || code === 'ArrowRight') {
        if (mode === 'reading') return reader.stepCitation(code === 'ArrowLeft' ? -1 : 1);
        return false;
      }
      if (code === 'Enter') { activate(); return true; }
      const delta = code === 'ArrowUp' ? -1 : 1;
      if (mode === 'reading') { if (delta < 0) reader.previous(); else reader.next(); }
      else if (mode === 'daily-menu') { const count = menuCount(); choiceIndex = (choiceIndex + delta + count) % count; emit(); armTimer(); }
      else if (mode === 'language-error') { mode = 'daily-menu'; choiceIndex = menuOffset() + 1; notice = ''; emit(); armTimer(); }
      return true;
    },
    hide() { if (disposed) return; visible = false; actionToken++; clearTimer(); mode = 'reading'; reader.hide(); },
    show() { if (disposed) return; visible = true; reader.show(); },
    destroy() { if (disposed) return; disposed = true; visible = false; actionToken++; clearTimer(); reader.destroy(); },
  };
}
