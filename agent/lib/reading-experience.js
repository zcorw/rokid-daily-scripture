import { createReaderSession } from './reader-session.js';
import { getLocalDate, isIsoDate, shiftDate } from './reader-model.js';
import { parseSpokenDate } from './spoken-date.js';
import { createVoiceDateInput } from './voice-date-input.js';
import { isSupportedLanguage, languageLabel } from './data-source.js';
import { menuWindow } from './agent-layout.js';

/** Interaction state shared by the compact Agent Page and a future Widget. */
export function createReadingExperience({ readRecord, config = {}, onChange,
  createVoiceInput = createVoiceDateInput, now = () => Date.now(),
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, selectionTimeoutMs = 8000, preferenceStore, layout,
  onOpenCitation, onOpenViewport, onExit }) {
  let mode = 'reading';
  let choiceIndex = 0;
  let candidateDate = '';
  let candidateLanguage = '';
  let voiceText = '';
  let notice = '';
  let visible = true;
  let disposed = false;
  let timer = null;
  let voice = null;
  let voiceToken = 0;
  let actionToken = 0;
  let reading = { phase: 'idle', dateLabel: '', selectedDate: '', sectionLabel: '', statusLabel: '正在读取…' };

  function canJumpCitation() {
    return Boolean(typeof onOpenCitation === 'function' && reading.hasCitation && reading.activeCitation);
  }
  function hasViewport() { return typeof onOpenViewport === 'function'; }
  function hasExit() { return typeof onExit === 'function'; }
  function menuOffset() { return canJumpCitation() ? 1 : 0; }
  function menuCount() { return 3 + (canJumpCitation() ? 1 : 0) + (hasViewport() ? 1 : 0) + (hasExit() ? 1 : 0); }

  function emit() {
    if (disposed || !visible) return;
    const valid = isIsoDate(reading.selectedDate);
    const note = reading.dateNote || '';
    const suffix = note === '测试日期' ? ' · 测试' : note.includes('日期不可用') ? ' · 日期待确认' : '';
    const hasJump = canJumpCitation();
    const citeHint = reading.citationCount > 1 ? ` · 引${reading.citationIndex + 1}/${reading.citationCount}` : '';
    const dateTitle = valid ? reading.selectedDate.slice(5).replace('-', '/') + citeHint : reading.dateLabel;
    const windowBounds = menuWindow(menuCount(), choiceIndex, (reading.rowCount || 10) * 28 + 64);
    onChange({ ...reading, mode, choiceIndex, candidateDate, candidateLanguage,
      candidateLanguageLabel: candidateLanguage ? languageLabel(candidateLanguage) : '', voiceText, notice,
      hasCitation: hasJump, citationLabel: hasJump ? reading.citationLabel : '',
      canAdjustViewport: hasViewport(), canExit: hasExit(), ...windowBounds,
      dateLabel: mode === 'reading' ? dateTitle :
        (mode.startsWith('voice-') ? '语音日期' : mode.startsWith('language-') ? '切换语言' : '选择日期'),
      sectionLabel: mode === 'reading' ? (reading.sectionLabel || '') + ' · ' + (reading.languageLabel || '日文') + suffix : '',
      marker: 'RDS-AGENT-20261212-K' });
  }

  const reader = createReaderSession({ readRecord, config, now, preferenceStore, layout, onChange(state) { reading = state; emit(); } });
  function clearTimer() { if (timer !== null) { clearTimeoutFn(timer); timer = null; } }
  function cancelVoice() {
    voiceToken++;
    const current = voice; voice = null;
    if (current) { try { current.cancel(); } catch { /* Already stopped. */ } }
  }
  function cancelSelection() {
    if (disposed) return;
    if (mode === 'date-loading' || mode === 'language-loading') reader.cancelConfirmation();
    actionToken++; clearTimer(); cancelVoice(); mode = 'reading'; notice = ''; voiceText = ''; candidateLanguage = ''; emit();
  }
  function armTimer() {
    clearTimer();
    if (!disposed && visible && !['reading', 'voice-listening', 'date-loading', 'language-loading'].includes(mode)) {
      timer = setTimeoutFn(() => { timer = null; cancelSelection(); }, selectionTimeoutMs);
    }
  }
  function today() { return getLocalDate(now(), config.utcOffsetMinutes); }
  function openMenu() {
    if (disposed || !visible || reading.phase === 'loading') return;
    cancelVoice(); actionToken++;
    mode = 'date-menu'; choiceIndex = 0; voiceText = ''; notice = ''; candidateLanguage = '';
    candidateDate = isIsoDate(reading.selectedDate) ? reading.selectedDate : (today() || config.buildDate || '');
    emit(); armTimer();
  }
  function chooseCitation() {
    if (disposed || !visible || mode !== 'date-menu' || !canJumpCitation()) return;
    const target = reading.activeCitation;
    clearTimer(); cancelVoice(); actionToken++;
    mode = 'reading'; notice = ''; voiceText = ''; candidateLanguage = '';
    return onOpenCitation(target);
  }
  function chooseViewport() {
    if (disposed || !visible || mode !== 'date-menu' || !hasViewport()) return;
    clearTimer(); cancelVoice(); actionToken++;
    mode = 'reading'; notice = ''; voiceText = ''; candidateLanguage = '';
    return onOpenViewport();
  }
  function chooseExit() {
    if (disposed || !visible || mode !== 'date-menu' || !hasExit()) return;
    clearTimer(); cancelVoice(); actionToken++;
    mode = 'reading'; notice = ''; voiceText = ''; candidateLanguage = ''; emit();
    return onExit();
  }
  function chooseDate() {
    if (disposed || !visible || mode !== 'date-menu') return;
    mode = 'date-adjust'; notice = ''; emit(); armTimer();
  }
  async function switchLanguage(target) {
    if (disposed || !visible || !isSupportedLanguage(target)) return;
    clearTimer(); cancelVoice(); candidateLanguage = target;
    mode = 'language-loading'; notice = '正在切换为' + languageLabel(target) + '…'; emit();
    const token = ++actionToken;
    const result = await reader.confirmLanguage(target);
    if (disposed || !visible || token !== actionToken || result.cancelled) return;
    if (result.ok) { mode = 'reading'; notice = ''; candidateLanguage = ''; voiceText = ''; emit(); }
    else { mode = 'language-error'; notice = result.message; emit(); armTimer(); }
  }
  function chooseLanguage() {
    if (disposed || !visible || !['date-menu', 'language-error'].includes(mode)) return;
    const target = mode === 'language-error' && isSupportedLanguage(candidateLanguage)
      ? candidateLanguage : reading.selectedLanguage === 'ja' ? 'zh-CN' : 'ja';
    return switchLanguage(target);
  }
  function chooseVoice() {
    if (disposed || !visible || !['date-menu', 'voice-error'].includes(mode)) return;
    clearTimer(); cancelVoice();
    const token = ++voiceToken;
    voiceText = ''; notice = ''; mode = 'voice-listening'; emit();
    const active = () => !disposed && visible && token === voiceToken && mode === 'voice-listening';
    function failed(message) {
      if (!active()) return;
      cancelVoice(); mode = 'voice-error'; notice = message || '语音识别失败，请重试'; emit(); armTimer();
    }
    try {
      voice = createVoiceInput({
        onState(state) {
          if (!active()) return;
          if (state === 'preparing') notice = '等待录音授权…';
          else if (state === 'listening') notice = '请说日期，单击结束录音';
          else if (state === 'recognizing') notice = '正在识别…';
          else return;
          emit();
        },
        onPartial(text) { if (active()) { voiceText = String(text || '').slice(0, 160); emit(); } },
        onFinal(text) {
          if (!active()) return;
          cancelVoice(); voiceText = String(text || '').slice(0, 160);
          const parsed = parseSpokenDate(String(text || ''), today());
          if (parsed.ok) { candidateDate = parsed.date; mode = 'voice-confirm'; notice = ''; }
          else { mode = 'voice-error'; notice = parsed.message; }
          emit(); armTimer();
        },
        onError(error) { failed(typeof error === 'string' ? error : error?.message); },
      });
      const started = voice.start();
      if (started?.catch) started.catch((error) => failed(error?.message));
    } catch (error) { failed(error?.message); }
  }
  async function commitDate() {
    if (disposed || !visible || !isIsoDate(candidateDate)) return;
    clearTimer(); cancelVoice(); mode = 'date-loading'; notice = ''; emit();
    const token = ++actionToken;
    const result = await reader.confirmDate(candidateDate);
    if (disposed || !visible || token !== actionToken || result.cancelled) return;
    if (result.ok) { mode = 'reading'; voiceText = ''; notice = ''; emit(); }
    else { mode = 'date-error'; notice = result.message; emit(); armTimer(); }
  }
  function adjust(delta) {
    const next = shiftDate(candidateDate, delta);
    if (next) candidateDate = next;
    if (mode === 'date-error') mode = 'date-adjust';
    notice = ''; emit(); armTimer();
  }
  function activate() {
    if (disposed || !visible) return;
    if (mode === 'reading') return openMenu();
    if (mode === 'date-menu') {
      const offset = menuOffset();
      if (offset && choiceIndex === 0) return chooseCitation();
      if (choiceIndex === offset) return chooseDate();
      if (choiceIndex === offset + 1) return chooseLanguage();
      if (choiceIndex === offset + 2) return chooseVoice();
      const viewportIdx = offset + 3;
      if (hasViewport() && choiceIndex === viewportIdx) return chooseViewport();
      const exitIdx = viewportIdx + (hasViewport() ? 1 : 0);
      if (hasExit() && choiceIndex === exitIdx) return chooseExit();
      return;
    }
    if (['date-adjust', 'voice-confirm', 'date-error'].includes(mode)) return commitDate();
    if (mode === 'voice-error') return chooseVoice();
    if (mode === 'language-error') return chooseLanguage();
    if (mode === 'voice-listening') { try { return voice?.stop(); } catch { return; } }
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
      actionToken++; clearTimer(); cancelVoice();
      mode = 'reading'; choiceIndex = 0; candidateDate = ''; candidateLanguage = ''; voiceText = ''; notice = '';
      visible = true; return reader.start(query);
    },
    activate, chooseCitation, chooseDate, chooseLanguage, chooseVoice, chooseViewport, chooseExit, cancelSelection, switchLanguage, handleHeadGesture,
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
      else if (mode === 'date-menu') { const count = menuCount(); choiceIndex = (choiceIndex + delta + count) % count; emit(); armTimer(); }
      else if (['date-adjust', 'voice-confirm', 'date-error'].includes(mode)) adjust(delta);
      else if (mode === 'voice-error') { mode = 'date-menu'; choiceIndex = menuOffset() + 2; notice = ''; emit(); armTimer(); }
      else if (mode === 'language-error') { mode = 'date-menu'; choiceIndex = menuOffset() + 1; notice = ''; emit(); armTimer(); }
      return true;
    },
    hide() { if (disposed) return; visible = false; actionToken++; clearTimer(); cancelVoice(); mode = 'reading'; reader.hide(); },
    show() { if (disposed) return; visible = true; reader.show(); },
    destroy() { if (disposed) return; disposed = true; visible = false; actionToken++; clearTimer(); cancelVoice(); reader.destroy(); },
  };
}
