<script def>
{
  "navigationBarTitleText": "每日经文",
  "target": "_blank",
  "description": "默认打开每日经文，支持引用高亮、头动切换及跳转原文定位；返回键进入中日文圣经希伯来/希腊双页头部指针目录、选章及全文阅读。",
  "disableScroll": true,
  "usingComponents": {
    "scripture-card": "/components/scripture-card/index"
  },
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
import { createTempleControl } from '../../lib/temple-control.js';
import records from '../../generated/scriptures.js';
import { createDataSource } from '../../lib/data-source.js';
import { createLibraryExperience } from '../../lib/library-experience.js';
import { createBibleDataSource } from '../../lib/bible-data-source.js';
import { getHostViewport, highlightLineFields, lineFields } from '../../lib/agent-layout.js';
import { createCitationHeadTrigger } from '../../lib/citation-head-trigger.js';
import { createBibleGridController, initialGridData } from '../../lib/bible-grid-pointer.js';
import { createDocHubClient } from '../../lib/dochub-client.js';

export default {
  data: {
    mode: 'reading', dateLabel: '', sectionLabel: '',
    ...lineFields([]), ...highlightLineFields(), rowCount: 10, statusLabel: '正在读取…',
    choiceIndex: 0, listRow: -1, module: 'daily',
    hasCitation: false, citationLabel: '', canAdjustViewport: true, viewportEditing: false,
    viewportHeight: 352, viewportTop: 0, menuStart: 0, menuEnd: 8, canExit: true,
    bookSearchVisible: false, historyVisible: false, searchFocused: false, historyFocused: false, searchText: '',
    canChooseEdition: false, editionTitle: '', canClipNotion: false,
    clipIndex: -1, dailyIndex: 1, viewportIndex: 2, notionBindIndex: -1, exitIndex: 3,
    notionBound: false, notionTargetTitle: '', notionPersistence: 'session',
    pairingCode: '', pairingStatus: '', pairingError: '',
    clipSummary: '', clipConfirmIndex: 0,
    hasRecent: false, languageLabel: '', selectedLanguage: '', languagePersistence: 'session', notice: '',
    ...initialGridData(),
  },
  syncSensors(state) {
    const dailyHeadActive = Boolean(
      this.pageVisible && state && state.module === 'daily' && state.mode === 'reading' && !state.viewportEditing,
    );
    if (dailyHeadActive) {
      if (this.gridPointer) this.gridPointer.sync(state, false);
      if (this.headTrigger) this.headTrigger.setEnabled(true);
    } else {
      if (this.headTrigger) this.headTrigger.setEnabled(false);
      if (this.gridPointer) this.gridPointer.sync(state, this.pageVisible);
    }
  },
  exitAgent() {
    this.pageVisible = false;
    if (this.headTrigger) this.headTrigger.destroy();
    if (this.gridPointer) this.gridPointer.destroy();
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
    this.gridPointer = createBibleGridController({
      onPatch: (patch) => this.setData(patch),
      onSelectBook: (bookId) => { if (this.experience) this.experience.selectBookById(bookId); },
      onSelectChapter: (chapterNum) => { if (this.experience) this.experience.selectChapter(chapterNum); },
      onOpenHistory: () => { if (this.experience) this.experience.openHistory(); },
      onStartSearch: () => { if (this.experience) this.experience.startBookSearch(); },
      onBackToBooks: () => { if (this.experience) this.experience.handleBack(); },
    });
    this.experience = createLibraryExperience({
      hostViewport, enableViewport: true,
      dochubClient: createDocHubClient({ config }),
      ...createBibleDataSource({ config, bilingualPrefetch: true }),
      readRecord: createDataSource({ config, records, bilingualPrefetch: true }), config,
      onExit: () => this.exitAgent(),
      onChange: (patch) => {
        this.lastViewState = patch;
        const { catalogBooks, currentBookMeta, ...viewPatch } = patch;
        this.setData(viewPatch);
        this.syncSensors(patch);
      },
    });
    const swipe = (event, direction) => {
      if (!this.gridPointer?.isActive()) return this.experience.handleKey(event.code);
      const scene = this.gridPointer.getScene();
      if (scene?.screen === 'books') return this.gridPointer.toggleTestament();
      const step = Math.max(80, Math.round((scene?.clipHeight || 160) * 0.75));
      this.gridPointer.scrollBy(direction * step);
    };
    this.temple = createTempleControl({
      canHandle: (gesture) => {
        if (gesture !== 'doubleTap' || this.experience.canHandleBack()) return true;
        // At the catalog root, release both sensors and leave Backspace to the host.
        this.headTrigger?.setEnabled(false);
        this.gridPointer?.stop();
        return false;
      },
      onDoubleTap: () => this.experience.handleBack(),
      onTap: (event) => {
        if (this.gridPointer?.isActive()) this.experience.openCatalogMenu();
        else this.experience.handleKey(event.code);
      },
      onSwipeUp: (event) => swipe(event, -1),
      onSwipeDown: (event) => swipe(event, 1),
    });
    this.experience.start(query);
  },
  refreshLayout() {
    if (!this.experience) return;
    const hostViewport = getHostViewport(), key = hostViewport.width + ':' + hostViewport.height;
    if (key !== this.hostKey) { this.hostKey = key; this.experience.setHostViewport(hostViewport); }
  },
  onReady() { this.refreshLayout(); console.log('[RDS] RDS-AGENT-20261212-K'); },
  onShow() { this.pageVisible = true; this.refreshLayout(); if (this.experience) this.experience.show(); this.syncSensors(this.lastViewState); },
  onTargetChanged() { this.refreshLayout(); },
  onStatusBarChange() { this.refreshLayout(); },
  onHide() {
    this.pageVisible = false;
    if (this.headTrigger) this.headTrigger.setEnabled(false);
    if (this.gridPointer) this.gridPointer.stop();
    if (this.experience) this.experience.hide();
  },
  onUnload() {
    this.pageVisible = false;
    this.temple?.destroy();
    this.temple = null;
    if (this.headTrigger) { this.headTrigger.destroy(); this.headTrigger = null; }
    if (this.gridPointer) { this.gridPointer.destroy(); this.gridPointer = null; }
    if (this.experience) this.experience.destroy();
    this.experience = null;
  },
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
    if (this.temple.onKeyUp(event)) return;
    // Preview keys also drive citation and clip selection. Only cancel handled actions.
    const code = event.code;
    if (code !== 'ArrowLeft' && code !== 'ArrowRight') return;
    if (this.gridPointer?.isActive() && this.gridPointer.getScene()?.screen === 'books') {
      event.preventDefault();
      this.gridPointer.setTestament(code === 'ArrowLeft' ? 'he' : 'gr');
    } else if (this.experience.handleKey(code)) {
      event.preventDefault();
    }
  },
  onReaderActivate() { if (this.experience) this.experience.activate(); },
  onChooseCitation() { if (this.experience) this.experience.chooseCitation(); },
  onChooseRecent() { if (this.experience) this.experience.chooseRecent(); },
  onChooseEdition() { if (this.experience) this.experience.chooseEdition(); },
  onChooseNotionClip() { if (this.experience) this.experience.chooseNotionClip(); },
  onChooseNotionBinding() { if (this.experience) this.experience.chooseNotionBinding(); },
  onConfirmClipSave() { if (this.experience) this.experience.confirmClipSave(); },
  onContinueClipSelect() { if (this.experience) this.experience.continueClipSelect(); },
  onCancelClipSelect() { if (this.experience) this.experience.cancelClipSelect(); },
  onChooseLanguage() { if (this.experience) this.experience.chooseLanguage(); },
  onChooseViewport() { if (this.experience) this.experience.chooseViewport(); },
  onReturnDaily() { if (this.experience) this.experience.returnDaily(); },
  onOpenHistory() { if (this.experience) this.experience.openHistory(); },
  onBookSearch() { if (this.experience) this.experience.startBookSearch(); },
  onExitAgent() { if (this.experience) this.experience.chooseExit(); },
  onGridTabHe() { if (this.gridPointer) this.gridPointer.setTestament('he'); },
  onGridTabGr() { if (this.gridPointer) this.gridPointer.setTestament('gr'); },
  onGridBackBooks() { if (this.experience) this.experience.handleBack(); },
};
</script>

<page>
  <view class="reader-page">
    <view class="card-host" style="margin-top: {{viewportTop}}px; height: {{viewportHeight}}px;">
      <view ink:if="{{gridMode}}" class="grid-root">
        <view ink:if="{{gridScreen === 'books'}}" class="hdr-btn hdr-he {{gridTestament === 'he' ? 'tab-current' : ''}} {{gridActiveId === 'tab:he' ? 'is-active' : ''}}" catchtap="onGridTabHe">
          <text class="hdr-text {{gridActiveId === 'tab:he' ? 'is-active-text' : ''}}">{{gridHeLabel}}</text>
        </view>
        <view ink:if="{{gridScreen === 'books'}}" class="hdr-btn hdr-gr {{gridTestament === 'gr' ? 'tab-current' : ''}} {{gridActiveId === 'tab:gr' ? 'is-active' : ''}}" catchtap="onGridTabGr">
          <text class="hdr-text {{gridActiveId === 'tab:gr' ? 'is-active-text' : ''}}">{{gridGrLabel}}</text>
        </view>
        <view ink:if="{{gridScreen === 'books'}}" class="hdr-btn hdr-history {{gridActiveId === 'util:history' ? 'is-active' : ''}}" catchtap="onOpenHistory">
          <text class="hdr-text {{gridActiveId === 'util:history' ? 'is-active-text' : ''}}">{{gridHistoryLabel}}</text>
        </view>
        <view ink:if="{{gridScreen === 'books'}}" class="hdr-btn hdr-search {{gridActiveId === 'util:search' ? 'is-active' : ''}}" catchtap="onBookSearch">
          <text class="hdr-text {{gridActiveId === 'util:search' ? 'is-active-text' : ''}}">{{gridSearchLabel}}</text>
        </view>

        <view ink:if="{{gridScreen === 'chapters'}}" class="hdr-btn hdr-back {{gridActiveId === 'ch:back' ? 'is-active' : ''}}" catchtap="onGridBackBooks">
          <text class="hdr-text {{gridActiveId === 'ch:back' ? 'is-active-text' : ''}}">{{gridBackLabel}}</text>
        </view>
        <text ink:if="{{gridScreen === 'chapters'}}" class="hdr-chapter-title">{{gridChapterTitle}}</text>

        <view class="grid-clip" style="top: {{gridClipTop}}px; height: {{gridClipHeight}}px;">
          <view class="grid-content" style="top: {{gridContentTop}}px; height: {{gridContentHeight}}px;">
            <view
              ink:for="{{gridCells}}"
              ink:key="id"
              class="grid-cell {{item.groupAlt ? 'group-alt' : ''}}"
              style="{{item.style}}"
            >
              <text class="grid-cell-text" style="{{item.textStyle}}">{{item.label}}</text>
            </view>
            <view
              ink:if="{{gridOverlayVisible}}"
              class="grid-cell grid-cell-active"
              style="left: {{gridOverlayX}}px; top: {{gridOverlayY}}px; width: {{gridOverlayW}}px; height: {{gridOverlayH}}px;"
            >
              <text class="grid-cell-text grid-cell-active-text" style="font-size: {{gridOverlayFontSize}}px;">{{gridOverlayLabel}}</text>
            </view>
          </view>
        </view>

        <view ink:if="{{gridEdgeTopVisible}}" class="edge-bar edge-top {{gridEdgeTopEngaged ? 'edge-engaged' : ''}}" style="top: {{gridClipTop}}px;">
          <text class="edge-label {{gridEdgeTopEngaged ? 'edge-label-engaged' : ''}}">{{gridEdgeTopText}}</text>
        </view>
        <view ink:if="{{gridEdgeBottomVisible}}" class="edge-bar edge-bottom {{gridEdgeBottomEngaged ? 'edge-engaged' : ''}}">
          <text class="edge-label {{gridEdgeBottomEngaged ? 'edge-label-engaged' : ''}}">{{gridEdgeBottomText}}</text>
        </view>

        <view ink:if="{{gridShowScrollbar}}" class="scrollbar-track" style="top: {{gridClipTop}}px; height: {{gridClipHeight}}px;">
          <view class="scrollbar-thumb" style="top: {{gridThumbTop}}px; height: {{gridThumbHeight}}px;"></view>
        </view>

        <view ink:if="{{gridDwellWidth > 0}}" class="dwell-bar" style="width: {{gridDwellWidth}}px;"></view>

        <view class="grid-footer">
          <text class="footer-left">{{gridFooterLeft}}</text>
          <text class="footer-right">{{gridFooterRight}}</text>
        </view>

        <view ink:if="{{pointerVisible}}" class="cursor-ring" style="left: {{pointerX}}px; top: {{pointerY}}px;">
          <view class="cursor-inner">
            <view class="cursor-dot"></view>
          </view>
        </view>
      </view>
      <scripture-card ink:else rowCount="{{rowCount}}" mode="{{mode}}" module="{{module}}" listRow="{{listRow}}" dateLabel="{{dateLabel}}" sectionLabel="{{sectionLabel}}" languagePersistence="{{languagePersistence}}"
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
        canChooseEdition="{{canChooseEdition}}" editionTitle="{{editionTitle}}"
        canClipNotion="{{canClipNotion}}" clipIndex="{{clipIndex}}" dailyIndex="{{dailyIndex}}" viewportIndex="{{viewportIndex}}" notionBindIndex="{{notionBindIndex}}" exitIndex="{{exitIndex}}"
        notionBound="{{notionBound}}" notionTargetTitle="{{notionTargetTitle}}" notionPersistence="{{notionPersistence}}"
        pairingCode="{{pairingCode}}" pairingStatus="{{pairingStatus}}" pairingError="{{pairingError}}"
        clipSummary="{{clipSummary}}" clipConfirmIndex="{{clipConfirmIndex}}"
        choiceIndex="{{choiceIndex}}" hasCitation="{{hasCitation}}" citationLabel="{{citationLabel}}" canAdjustViewport="{{canAdjustViewport}}" viewportEditing="{{viewportEditing}}" menuStart="{{menuStart}}" menuEnd="{{menuEnd}}" canExit="{{canExit}}" hasRecent="{{hasRecent}}" languageLabel="{{languageLabel}}" notice="{{notice}}"
        bookSearchVisible="{{bookSearchVisible}}" historyVisible="{{historyVisible}}" searchFocused="{{searchFocused}}" historyFocused="{{historyFocused}}" searchText="{{searchText}}"
        bindreaderactivate="onReaderActivate" bindchoosecitation="onChooseCitation" bindchooserecent="onChooseRecent" bindchooseedition="onChooseEdition" bindchoosenotionclip="onChooseNotionClip" bindchoosenotionbinding="onChooseNotionBinding" bindconfirmclipsave="onConfirmClipSave" bindcontinueclipselect="onContinueClipSelect" bindcancelclipselect="onCancelClipSelect" bindchooselanguage="onChooseLanguage" bindchooseviewport="onChooseViewport" bindreturndaily="onReturnDaily" bindopenhistory="onOpenHistory" bindsearchbooks="onBookSearch" bindexitagent="onExitAgent" />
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
.grid-root {
  position: relative;
  width: 100%;
  height: 100%;
  background-color: #000000;
  color: #40ff5e;
  overflow: hidden;
}
.hdr-btn {
  position: absolute;
  top: 6px;
  height: 26px;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  border: 1px solid #268a38;
  border-radius: 4px;
  background-color: #000000;
}
.hdr-he { left: 12px; width: 128px; }
.hdr-gr { left: 146px; width: 128px; }
.hdr-history { right: 94px; width: 52px; }
.hdr-search { right: 12px; width: 76px; }
.hdr-back { left: 12px; width: 100px; }
.hdr-chapter-title {
  position: absolute;
  left: 120px;
  top: 10px;
  right: 12px;
  height: 20px;
  font-size: 14px;
  line-height: 20px;
  color: #40ff5e;
  white-space: nowrap;
  overflow: hidden;
}
.tab-current { border: 2px solid #40ff5e; }
.hdr-text { font-size: 13px; line-height: 18px; color: #40ff5e; white-space: nowrap; }
.is-active { background-color: #40ff5e; border-color: #40ff5e; }
.is-active-text { color: #000000; }
.grid-clip { position: absolute; left: 0; width: 100%; overflow: hidden; }
.grid-content { position: absolute; left: 0; width: 100%; }
.grid-cell {
  position: absolute;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  border: 1px solid #1f7a30;
  border-radius: 4px;
  background-color: #000000;
  overflow: hidden;
}
.grid-cell.group-alt { border-color: #32ad48; }
.grid-cell-text { color: #40ff5e; white-space: nowrap; line-height: 22px; }
.grid-cell-active { background-color: #40ff5e; border: 2px solid #afffc7; }
.grid-cell-active-text { color: #000000; }
.edge-bar {
  position: absolute;
  left: 148px;
  width: 172px;
  height: 16px;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  background-color: #08240e;
  border: 1px solid #28963c;
  border-radius: 3px;
}
.edge-bottom { bottom: 30px; }
.edge-engaged { background-color: #40ff5e; border-color: #afffc7; }
.edge-label { font-size: 11px; line-height: 14px; color: #40ff5e; white-space: nowrap; }
.edge-label-engaged { color: #000000; }
.scrollbar-track { position: absolute; right: 4px; width: 4px; background-color: #0c2e13; border-radius: 2px; }
.scrollbar-thumb { position: absolute; left: 0; width: 4px; background-color: #40ff5e; border-radius: 2px; }
.dwell-bar { position: absolute; left: 12px; bottom: 26px; height: 3px; background-color: #afffc7; }
.grid-footer {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 4px;
  height: 22px;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid #1f7a30;
  padding-top: 2px;
  background-color: #000000;
}
.footer-left { font-size: 12px; line-height: 18px; color: #40ff5e; flex-shrink: 1; overflow: hidden; white-space: nowrap; }
.footer-right { font-size: 12px; line-height: 18px; color: #32ad48; flex-shrink: 0; margin-left: 8px; white-space: nowrap; }
.cursor-ring {
  position: absolute;
  width: 18px;
  height: 18px;
  margin-left: -9px;
  margin-top: -9px;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  border: 2px solid #afffc7;
  border-radius: 9px;
  background-color: #000000;
}
.cursor-inner {
  width: 10px;
  height: 10px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  background-color: #000000;
}
.cursor-dot { width: 4px; height: 4px; border-radius: 2px; background-color: #afffc7; }
</style>
