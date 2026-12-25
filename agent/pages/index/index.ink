<script def>
{
  "navigationBarTitleText": "每日经文",
  "target": "_blank",
  "description": "默认打开每日经文，支持引用高亮、头动切换及跳转原文定位；返回键进入中日文圣经书卷、选章及全文阅读。",
  "disableScroll": true,
  "usingComponents": { "scripture-card": "/components/scripture-card/index" },
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "date": { "type": "string", "description": "可选 YYYY-MM-DD 日期。用户未指定日期时省略此字段；空值或空白也按配置时区的今天（JST）处理。" },
        "section": { "type": "string", "enum": ["scripture", "commentary"], "description": "首先展示经文或解说。" },
        "lang": { "type": "string", "enum": ["ja", "zh-CN"], "description": "可选阅读语言：ja 为日文，zh-CN 为中文。省略时使用已保存的语言选择。" }
      }
    }
  }
}
</script>

<script setup>
import config from '../../generated/config.js';
import records from '../../generated/scriptures.js';
import { createDataSource } from '../../lib/data-source.js';
import { createLibraryExperience } from '../../lib/library-experience.js';
import { createBibleDataSource } from '../../lib/bible-data-source.js';
import { getHostViewport, highlightLineFields, lineFields } from '../../lib/agent-layout.js';
import { createCitationHeadTrigger } from '../../lib/citation-head-trigger.js';

export default {
  data: {
    mode: 'reading', dateLabel: '', sectionLabel: '',
    ...lineFields([]), ...highlightLineFields(), rowCount: 10, statusLabel: '正在读取…',
    choiceIndex: 0, listRow: -1, module: 'daily',
    hasCitation: false, citationLabel: '', canAdjustViewport: true, viewportEditing: false,
    viewportHeight: 352, viewportTop: 0, menuStart: 0, menuEnd: 8, canExit: true,
    bookSearchVisible: false, historyVisible: false, searchFocused: false, historyFocused: false, searchText: '',
    canChooseEdition: false, editionTitle: '', dailyIndex: 1,
    hasRecent: false, languageLabel: '', selectedLanguage: '', languagePersistence: 'session', notice: ''
  },
  syncHeadControl(state) {
    if (!this.headTrigger) return;
    const active = Boolean(this.pageVisible && state && state.module === 'daily' && state.mode === 'reading' && !state.viewportEditing);
    this.headTrigger.setEnabled(active);
  },
  exitAgent() {
    this.pageVisible = false;
    if (this.headTrigger) this.headTrigger.destroy();
    if (typeof wx !== 'undefined' && typeof wx.exitMiniProgram === 'function') {
      try {
        wx.exitMiniProgram({
          fail: () => {
            try { if (typeof window !== 'undefined' && typeof window.close === 'function') window.close(); } catch { /* Host controls close. */ }
          },
        });
        return true;
      } catch { /* Fallback to window.close below. */ }
    }
    if (typeof window !== 'undefined' && typeof window.close === 'function') {
      try { window.close(); return true; } catch { /* Host controls close. */ }
    }
    return false;
  },
  onLoad(query) {
    const hostViewport = getHostViewport();
    this.hostKey = hostViewport.width + ':' + hostViewport.height;
    this.pageVisible = true;
    this.lastViewState = null;
    this.headTrigger = createCitationHeadTrigger({
      onStep: (delta) => {
        if (this.experience) this.experience.handleHeadDirection(delta < 0 ? 'left' : 'right');
      },
    });
    this.experience = createLibraryExperience({
      hostViewport, enableViewport: true,
      ...createBibleDataSource({ config, bilingualPrefetch: true }),
      readRecord: createDataSource({ config, records, bilingualPrefetch: true }), config,
      onExit: () => this.exitAgent(),
      onChange: (patch) => {
        this.lastViewState = patch;
        this.setData(patch);
        this.syncHeadControl(patch);
      }
    });
    this.experience.start(query);
  },
  refreshLayout() {
    if (!this.experience) return;
    const hostViewport = getHostViewport(), key = hostViewport.width + ':' + hostViewport.height;
    if (key !== this.hostKey) { this.hostKey = key; this.experience.setHostViewport(hostViewport); }
  },
  onReady() { this.refreshLayout(); console.log('[RDS] RDS-AGENT-20261212-K'); },
  onShow() { this.pageVisible = true; this.refreshLayout(); if (this.experience) this.experience.show(); this.syncHeadControl(this.lastViewState); },
  onTargetChanged() { this.refreshLayout(); },
  onStatusBarChange() { this.refreshLayout(); },
  onHide() { this.pageVisible = false; if (this.headTrigger) this.headTrigger.setEnabled(false); if (this.experience) this.experience.hide(); },
  onUnload() { this.pageVisible = false; if (this.headTrigger) { this.headTrigger.destroy(); this.headTrigger = null; } if (this.experience) this.experience.destroy(); this.experience = null; },
  onVoiceWakeup(event) {
    if (!this.experience) return;
    this.refreshLayout();
    if (this.experience.handleVoiceWakeup(event)) {
      if (typeof event?.preventDefault === 'function') event.preventDefault();
    }
  },
  onKeyUp(event) {
    if (!this.experience) return;
    this.refreshLayout();
    const code = event.code;
    if (code === 'Backspace') {
      // Cancel the host default synchronously, before starting any internal navigation.
      if (this.experience.canHandleBack()) { event.preventDefault(); this.experience.handleBack(); }
      return;
    }
    if (code === 'ArrowDown' || code === 'ArrowUp' || code === 'Enter') {
      event.preventDefault();
      this.experience.handleKey(code);
      return;
    }
    if (code === 'ArrowLeft' || code === 'ArrowRight') {
      if (this.experience.handleKey(code)) event.preventDefault();
    }
  },
  onReaderActivate() { if (this.experience) this.experience.activate(); },
  onChooseCitation() { if (this.experience) this.experience.chooseCitation(); },
  onChooseRecent() { if (this.experience) this.experience.chooseRecent(); },
  onChooseEdition() { if (this.experience) this.experience.chooseEdition(); },
  onChooseLanguage() { if (this.experience) this.experience.chooseLanguage(); },
  onChooseViewport() { if (this.experience) this.experience.chooseViewport(); },
  onReturnDaily() { if (this.experience) this.experience.returnDaily(); },
  onOpenHistory() { if (this.experience) this.experience.openHistory(); },
  onBookSearch() { if (this.experience) this.experience.startBookSearch(); },
  onExitAgent() { if (this.experience) this.experience.chooseExit(); }
};
</script>

<page>
  <view class="reader-page">
    <view class="card-host" style="margin-top: {{viewportTop}}px; height: {{viewportHeight}}px;">
      <scripture-card rowCount="{{rowCount}}" mode="{{mode}}" module="{{module}}" listRow="{{listRow}}" dateLabel="{{dateLabel}}" sectionLabel="{{sectionLabel}}" languagePersistence="{{languagePersistence}}"
        line1="{{line1}}" line2="{{line2}}" line3="{{line3}}" line4="{{line4}}" statusLabel="{{statusLabel}}"
        line5="{{line5}}" line6="{{line6}}" line7="{{line7}}" line8="{{line8}}" line9="{{line9}}" line10="{{line10}}" line11="{{line11}}" line12="{{line12}}" line13="{{line13}}" line14="{{line14}}" line15="{{line15}}" line16="{{line16}}"
        line1Pre="{{line1Pre}}" line1Hl="{{line1Hl}}" line1Post="{{line1Post}}"
        line2Pre="{{line2Pre}}" line2Hl="{{line2Hl}}" line2Post="{{line2Post}}"
        line3Pre="{{line3Pre}}" line3Hl="{{line3Hl}}" line3Post="{{line3Post}}"
        line4Pre="{{line4Pre}}" line4Hl="{{line4Hl}}" line4Post="{{line4Post}}"
        line5Pre="{{line5Pre}}" line5Hl="{{line5Hl}}" line5Post="{{line5Post}}"
        line6Pre="{{line6Pre}}" line6Hl="{{line6Hl}}" line6Post="{{line6Post}}"
        line7Pre="{{line7Pre}}" line7Hl="{{line7Hl}}" line7Post="{{line7Post}}"
        line8Pre="{{line8Pre}}" line8Hl="{{line8Hl}}" line8Post="{{line8Post}}"
        line9Pre="{{line9Pre}}" line9Hl="{{line9Hl}}" line9Post="{{line9Post}}"
        line10Pre="{{line10Pre}}" line10Hl="{{line10Hl}}" line10Post="{{line10Post}}"
        line11Pre="{{line11Pre}}" line11Hl="{{line11Hl}}" line11Post="{{line11Post}}"
        line12Pre="{{line12Pre}}" line12Hl="{{line12Hl}}" line12Post="{{line12Post}}"
        line13Pre="{{line13Pre}}" line13Hl="{{line13Hl}}" line13Post="{{line13Post}}"
        line14Pre="{{line14Pre}}" line14Hl="{{line14Hl}}" line14Post="{{line14Post}}"
        line15Pre="{{line15Pre}}" line15Hl="{{line15Hl}}" line15Post="{{line15Post}}"
        line16Pre="{{line16Pre}}" line16Hl="{{line16Hl}}" line16Post="{{line16Post}}"
        canChooseEdition="{{canChooseEdition}}" editionTitle="{{editionTitle}}" dailyIndex="{{dailyIndex}}"
        choiceIndex="{{choiceIndex}}" hasCitation="{{hasCitation}}" citationLabel="{{citationLabel}}" canAdjustViewport="{{canAdjustViewport}}" viewportEditing="{{viewportEditing}}" menuStart="{{menuStart}}" menuEnd="{{menuEnd}}" canExit="{{canExit}}" hasRecent="{{hasRecent}}" languageLabel="{{languageLabel}}" notice="{{notice}}"
        bookSearchVisible="{{bookSearchVisible}}" historyVisible="{{historyVisible}}" searchFocused="{{searchFocused}}" historyFocused="{{historyFocused}}" searchText="{{searchText}}"
        bindreaderactivate="onReaderActivate" bindchoosecitation="onChooseCitation" bindchooserecent="onChooseRecent" bindchooseedition="onChooseEdition" bindchooselanguage="onChooseLanguage" bindchooseviewport="onChooseViewport" bindreturndaily="onReturnDaily" bindopenhistory="onOpenHistory" bindsearchbooks="onBookSearch" bindexitagent="onExitAgent" />
    </view>
  </view>
</page>

<style>
.reader-page {
  width: 100%;
  height: 100%;
  background-color: #000000;
  color: #40ff5e;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
}
.card-host { width: 100%; height: 100%; flex-shrink: 0; }
scripture-card { display: block; width: 100%; height: 100%; }
</style>
