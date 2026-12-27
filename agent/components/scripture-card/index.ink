<script def>
{
  "component": true
}
</script>

<script setup>
export default {
  properties: {
    dateLabel: { type: String, value: '每日经文' },
    sectionLabel: { type: String, value: '' },
    line1: { type: String, value: '' },
    line2: { type: String, value: '' },
    line3: { type: String, value: '' },
    line4: { type: String, value: '' },
    line5: { type: String, value: '' },
    line6: { type: String, value: '' },
    line7: { type: String, value: '' },
    line8: { type: String, value: '' },
    line9: { type: String, value: '' },
    line10: { type: String, value: '' },
    line11: { type: String, value: '' },
    line12: { type: String, value: '' },
    line13: { type: String, value: '' },
    line14: { type: String, value: '' },
    line15: { type: String, value: '' },
    line16: { type: String, value: '' },
    line1Pre: { type: String, value: '' }, line1Hl: { type: String, value: '' }, line1Post: { type: String, value: '' },
    line2Pre: { type: String, value: '' }, line2Hl: { type: String, value: '' }, line2Post: { type: String, value: '' },
    line3Pre: { type: String, value: '' }, line3Hl: { type: String, value: '' }, line3Post: { type: String, value: '' },
    line4Pre: { type: String, value: '' }, line4Hl: { type: String, value: '' }, line4Post: { type: String, value: '' },
    line5Pre: { type: String, value: '' }, line5Hl: { type: String, value: '' }, line5Post: { type: String, value: '' },
    line6Pre: { type: String, value: '' }, line6Hl: { type: String, value: '' }, line6Post: { type: String, value: '' },
    line7Pre: { type: String, value: '' }, line7Hl: { type: String, value: '' }, line7Post: { type: String, value: '' },
    line8Pre: { type: String, value: '' }, line8Hl: { type: String, value: '' }, line8Post: { type: String, value: '' },
    line9Pre: { type: String, value: '' }, line9Hl: { type: String, value: '' }, line9Post: { type: String, value: '' },
    line10Pre: { type: String, value: '' }, line10Hl: { type: String, value: '' }, line10Post: { type: String, value: '' },
    line11Pre: { type: String, value: '' }, line11Hl: { type: String, value: '' }, line11Post: { type: String, value: '' },
    line12Pre: { type: String, value: '' }, line12Hl: { type: String, value: '' }, line12Post: { type: String, value: '' },
    line13Pre: { type: String, value: '' }, line13Hl: { type: String, value: '' }, line13Post: { type: String, value: '' },
    line14Pre: { type: String, value: '' }, line14Hl: { type: String, value: '' }, line14Post: { type: String, value: '' },
    line15Pre: { type: String, value: '' }, line15Hl: { type: String, value: '' }, line15Post: { type: String, value: '' },
    line16Pre: { type: String, value: '' }, line16Hl: { type: String, value: '' }, line16Post: { type: String, value: '' },
    rowCount: { type: Number, value: 10 },
    statusLabel: { type: String, value: '正在读取…' },
    mode: { type: String, value: 'reading' },
    module: { type: String, value: 'daily' },
    listRow: { type: Number, value: -1 },
    canChooseEdition: { type: Boolean, value: false },
    editionTitle: { type: String, value: '' },
    canClipNotion: { type: Boolean, value: false },
    clipIndex: { type: Number, value: -1 },
    dailyIndex: { type: Number, value: 1 },
    viewportIndex: { type: Number, value: 2 },
    notionBindIndex: { type: Number, value: -1 },
    exitIndex: { type: Number, value: 3 },
    notionBound: { type: Boolean, value: false },
    notionTargetTitle: { type: String, value: '' },
    notionPersistence: { type: String, value: 'session' },
    pairingCode: { type: String, value: '' },
    pairingStatus: { type: String, value: '' },
    pairingError: { type: String, value: '' },
    clipSummary: { type: String, value: '' },
    clipConfirmIndex: { type: Number, value: 0 },
    choiceIndex: { type: Number, value: 0 },
    languageLabel: { type: String, value: '' },
    languagePersistence: { type: String, value: 'session' },
    notice: { type: String, value: '' },
    hasRecent: { type: Boolean, value: false },
    hasCitation: { type: Boolean, value: false },
    citationLabel: { type: String, value: '' },
    canAdjustViewport: { type: Boolean, value: false },
    viewportEditing: { type: Boolean, value: false },
    menuStart: { type: Number, value: 0 },
    menuEnd: { type: Number, value: 8 },
    canExit: { type: Boolean, value: false },
    bookSearchVisible: { type: Boolean, value: false },
    historyVisible: { type: Boolean, value: false },
    searchFocused: { type: Boolean, value: false },
    historyFocused: { type: Boolean, value: false },
    searchText: { type: String, value: '' },
  },
  methods: {
    activateReader() {
      if (!['daily-menu', 'language-loading', 'bible-menu', 'bible-loading', 'book-search-loading', 'clip-confirm', 'clip-saving'].includes(this.data.mode)) this.triggerEvent('readeractivate');
    },
    confirmClipSave() { this.triggerEvent('confirmclipsave'); },
    continueClipSelect() { this.triggerEvent('continueclipselect'); },
    cancelClipSelect() { this.triggerEvent('cancelclipselect'); },
    chooseCitation() { this.triggerEvent('choosecitation'); },
    chooseRecent() { this.triggerEvent('chooserecent'); },
    chooseEdition() { this.triggerEvent('chooseedition'); },
    chooseNotionClip() { this.triggerEvent('choosenotionclip'); },
    chooseNotionBinding() { this.triggerEvent('choosenotionbinding'); },
    chooseLanguage() { this.triggerEvent('chooselanguage'); },
    chooseViewport() { this.triggerEvent('chooseviewport'); },
    returnDaily() { this.triggerEvent('returndaily'); },
    openHistory() { this.triggerEvent('openhistory'); },
    searchBooks() { this.triggerEvent('searchbooks'); },
    exitAgent() { this.triggerEvent('exitagent'); },
  },
};
</script>

<template>
  <view class="card {{viewportEditing ? 'viewport-editing' : ''}}" bindtap="activateReader">
    <view class="header {{module === 'bible' ? 'bible-header' : ''}}">
      <text class="date">{{dateLabel}}</text>
      <text class="section">{{sectionLabel}}</text>
      <view ink:if="{{historyVisible}}" class="history-btn {{historyFocused ? 'focused' : ''}}" catchtap="openHistory"><text class="book-search-label">历史</text></view>
      <view ink:if="{{bookSearchVisible}}" class="book-search {{searchFocused ? 'focused' : ''}}" catchtap="searchBooks"><text class="book-search-label">语音搜书</text></view>
    </view>
    <view class="body" ink:if="{{mode === 'reading' || mode === 'clip-select-start' || mode === 'clip-select-end' || mode === 'clip-confirm' || mode === 'clip-saving' || mode === 'clip-error'}}">
      <view ink:if="{{!statusLabel}}" class="lines">
        <view ink:if="{{rowCount > 0 && line1Hl}}" class="body-line-row"><text ink:if="{{line1Pre}}" class="body-seg">{{line1Pre}}</text><text class="body-seg highlighted-text">{{line1Hl}}</text><text ink:if="{{line1Post}}" class="body-seg">{{line1Post}}</text></view>
        <text ink:elif="{{rowCount > 0}}" class="body-line">{{line1}}</text>
        <view ink:if="{{rowCount > 1 && line2Hl}}" class="body-line-row"><text ink:if="{{line2Pre}}" class="body-seg">{{line2Pre}}</text><text class="body-seg highlighted-text">{{line2Hl}}</text><text ink:if="{{line2Post}}" class="body-seg">{{line2Post}}</text></view>
        <text ink:elif="{{rowCount > 1}}" class="body-line">{{line2}}</text>
        <view ink:if="{{rowCount > 2 && line3Hl}}" class="body-line-row"><text ink:if="{{line3Pre}}" class="body-seg">{{line3Pre}}</text><text class="body-seg highlighted-text">{{line3Hl}}</text><text ink:if="{{line3Post}}" class="body-seg">{{line3Post}}</text></view>
        <text ink:elif="{{rowCount > 2}}" class="body-line">{{line3}}</text>
        <view ink:if="{{rowCount > 3 && line4Hl}}" class="body-line-row"><text ink:if="{{line4Pre}}" class="body-seg">{{line4Pre}}</text><text class="body-seg highlighted-text">{{line4Hl}}</text><text ink:if="{{line4Post}}" class="body-seg">{{line4Post}}</text></view>
        <text ink:elif="{{rowCount > 3}}" class="body-line">{{line4}}</text>
        <view ink:if="{{rowCount > 4 && line5Hl}}" class="body-line-row"><text ink:if="{{line5Pre}}" class="body-seg">{{line5Pre}}</text><text class="body-seg highlighted-text">{{line5Hl}}</text><text ink:if="{{line5Post}}" class="body-seg">{{line5Post}}</text></view>
        <text ink:elif="{{rowCount > 4}}" class="body-line">{{line5}}</text>
        <view ink:if="{{rowCount > 5 && line6Hl}}" class="body-line-row"><text ink:if="{{line6Pre}}" class="body-seg">{{line6Pre}}</text><text class="body-seg highlighted-text">{{line6Hl}}</text><text ink:if="{{line6Post}}" class="body-seg">{{line6Post}}</text></view>
        <text ink:elif="{{rowCount > 5}}" class="body-line">{{line6}}</text>
        <view ink:if="{{rowCount > 6 && line7Hl}}" class="body-line-row"><text ink:if="{{line7Pre}}" class="body-seg">{{line7Pre}}</text><text class="body-seg highlighted-text">{{line7Hl}}</text><text ink:if="{{line7Post}}" class="body-seg">{{line7Post}}</text></view>
        <text ink:elif="{{rowCount > 6}}" class="body-line">{{line7}}</text>
        <view ink:if="{{rowCount > 7 && line8Hl}}" class="body-line-row"><text ink:if="{{line8Pre}}" class="body-seg">{{line8Pre}}</text><text class="body-seg highlighted-text">{{line8Hl}}</text><text ink:if="{{line8Post}}" class="body-seg">{{line8Post}}</text></view>
        <text ink:elif="{{rowCount > 7}}" class="body-line">{{line8}}</text>
        <view ink:if="{{rowCount > 8 && line9Hl}}" class="body-line-row"><text ink:if="{{line9Pre}}" class="body-seg">{{line9Pre}}</text><text class="body-seg highlighted-text">{{line9Hl}}</text><text ink:if="{{line9Post}}" class="body-seg">{{line9Post}}</text></view>
        <text ink:elif="{{rowCount > 8}}" class="body-line">{{line9}}</text>
        <view ink:if="{{rowCount > 9 && line10Hl}}" class="body-line-row"><text ink:if="{{line10Pre}}" class="body-seg">{{line10Pre}}</text><text class="body-seg highlighted-text">{{line10Hl}}</text><text ink:if="{{line10Post}}" class="body-seg">{{line10Post}}</text></view>
        <text ink:elif="{{rowCount > 9}}" class="body-line">{{line10}}</text>
        <view ink:if="{{rowCount > 10 && line11Hl}}" class="body-line-row"><text ink:if="{{line11Pre}}" class="body-seg">{{line11Pre}}</text><text class="body-seg highlighted-text">{{line11Hl}}</text><text ink:if="{{line11Post}}" class="body-seg">{{line11Post}}</text></view>
        <text ink:elif="{{rowCount > 10}}" class="body-line">{{line11}}</text>
        <view ink:if="{{rowCount > 11 && line12Hl}}" class="body-line-row"><text ink:if="{{line12Pre}}" class="body-seg">{{line12Pre}}</text><text class="body-seg highlighted-text">{{line12Hl}}</text><text ink:if="{{line12Post}}" class="body-seg">{{line12Post}}</text></view>
        <text ink:elif="{{rowCount > 11}}" class="body-line">{{line12}}</text>
        <view ink:if="{{rowCount > 12 && line13Hl}}" class="body-line-row"><text ink:if="{{line13Pre}}" class="body-seg">{{line13Pre}}</text><text class="body-seg highlighted-text">{{line13Hl}}</text><text ink:if="{{line13Post}}" class="body-seg">{{line13Post}}</text></view>
        <text ink:elif="{{rowCount > 12}}" class="body-line">{{line13}}</text>
        <view ink:if="{{rowCount > 13 && line14Hl}}" class="body-line-row"><text ink:if="{{line14Pre}}" class="body-seg">{{line14Pre}}</text><text class="body-seg highlighted-text">{{line14Hl}}</text><text ink:if="{{line14Post}}" class="body-seg">{{line14Post}}</text></view>
        <text ink:elif="{{rowCount > 13}}" class="body-line">{{line14}}</text>
        <view ink:if="{{rowCount > 14 && line15Hl}}" class="body-line-row"><text ink:if="{{line15Pre}}" class="body-seg">{{line15Pre}}</text><text class="body-seg highlighted-text">{{line15Hl}}</text><text ink:if="{{line15Post}}" class="body-seg">{{line15Post}}</text></view>
        <text ink:elif="{{rowCount > 14}}" class="body-line">{{line15}}</text>
        <view ink:if="{{rowCount > 15 && line16Hl}}" class="body-line-row"><text ink:if="{{line16Pre}}" class="body-seg">{{line16Pre}}</text><text class="body-seg highlighted-text">{{line16Hl}}</text><text ink:if="{{line16Post}}" class="body-seg">{{line16Post}}</text></view>
        <text ink:elif="{{rowCount > 15}}" class="body-line">{{line16}}</text>
      </view>
      <text ink:else class="status">{{statusLabel}}</text>
    </view>
    <view class="lines" ink:if="{{mode === 'library-list' || mode === 'edition-list'}}">
      <text ink:if="{{rowCount > 0}}" class="body-line {{listRow === 0 ? 'selected-line' : ''}}">{{line1}}</text>
      <text ink:if="{{rowCount > 1}}" class="body-line {{listRow === 1 ? 'selected-line' : ''}}">{{line2}}</text>
      <text ink:if="{{rowCount > 2}}" class="body-line {{listRow === 2 ? 'selected-line' : ''}}">{{line3}}</text>
      <text ink:if="{{rowCount > 3}}" class="body-line {{listRow === 3 ? 'selected-line' : ''}}">{{line4}}</text>
      <text ink:if="{{rowCount > 4}}" class="body-line {{listRow === 4 ? 'selected-line' : ''}}">{{line5}}</text>
      <text ink:if="{{rowCount > 5}}" class="body-line {{listRow === 5 ? 'selected-line' : ''}}">{{line6}}</text>
      <text ink:if="{{rowCount > 6}}" class="body-line {{listRow === 6 ? 'selected-line' : ''}}">{{line7}}</text>
      <text ink:if="{{rowCount > 7}}" class="body-line {{listRow === 7 ? 'selected-line' : ''}}">{{line8}}</text>
      <text ink:if="{{rowCount > 8}}" class="body-line {{listRow === 8 ? 'selected-line' : ''}}">{{line9}}</text>
      <text ink:if="{{rowCount > 9}}" class="body-line {{listRow === 9 ? 'selected-line' : ''}}">{{line10}}</text>
      <text ink:if="{{rowCount > 10}}" class="body-line {{listRow === 10 ? 'selected-line' : ''}}">{{line11}}</text>
      <text ink:if="{{rowCount > 11}}" class="body-line {{listRow === 11 ? 'selected-line' : ''}}">{{line12}}</text>
      <text ink:if="{{rowCount > 12}}" class="body-line {{listRow === 12 ? 'selected-line' : ''}}">{{line13}}</text>
      <text ink:if="{{rowCount > 13}}" class="body-line {{listRow === 13 ? 'selected-line' : ''}}">{{line14}}</text>
      <text ink:if="{{rowCount > 14}}" class="body-line {{listRow === 14 ? 'selected-line' : ''}}">{{line15}}</text>
      <text ink:if="{{rowCount > 15}}" class="body-line {{listRow === 15 ? 'selected-line' : ''}}">{{line16}}</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'book-search-listening'}}">
      <text class="candidate">请说圣经书名</text>
      <text class="voice-text">{{searchText}}</text>
      <text class="mode-line">{{notice}}</text>
      <text class="mode-line">双击取消并返回完整目录</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'book-search-loading'}}">
      <text class="voice-text">{{searchText}}</text>
      <text class="mode-line">{{notice}}</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'book-search-error' || mode === 'book-search-empty'}}">
      <text class="voice-text">{{searchText}}</text>
      <text class="message">{{notice}}</text>
      <text class="mode-line">单击重新搜书 · 双击返回目录</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'history-empty'}}">
      <text class="mode-line">暂无观看历史</text>
      <text class="mode-line">双击返回书卷列表</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'viewport-height' || mode === 'viewport-position'}}">
      <text class="mode-line">{{line1}}</text>
      <text class="mode-line">{{line2}}</text>
      <text class="mode-line">{{line3}}</text>
    </view>
    <view class="bible-menu" ink:if="{{mode === 'bible-menu'}}">
      <view ink:if="{{menuStart <= 0 && 0 < menuEnd}}" class="language-choice {{choiceIndex === 0 ? 'focused' : ''}}" catchtap="chooseLanguage">
        <text class="choice-label">语言</text>
        <text class="choice-language">{{languageLabel}}{{languagePersistence === 'session' ? '（本次）' : ''}} → 切换</text>
      </view>
      <view ink:if="{{canChooseEdition && menuStart <= 1 && 1 < menuEnd}}" class="language-choice {{choiceIndex === 1 ? 'focused' : ''}}" catchtap="chooseEdition">
        <text class="choice-label">译本</text>
        <text class="choice-language">{{editionTitle}}</text>
      </view>
      <view ink:if="{{canClipNotion && clipIndex >= 0 && menuStart <= clipIndex && clipIndex < menuEnd}}" class="language-choice {{choiceIndex === clipIndex ? 'focused' : ''}}" catchtap="chooseNotionClip">
        <text class="choice-label">摘录到 Notion</text>
        <text class="choice-language">{{notionBound ? (notionTargetTitle || '已绑定') : '去绑定'}}</text>
      </view>
      <view ink:if="{{menuStart <= dailyIndex && dailyIndex < menuEnd}}" class="language-choice {{choiceIndex === dailyIndex ? 'focused' : ''}}" catchtap="returnDaily"><text class="choice-label">返回每日经文</text></view>
      <view ink:if="{{canAdjustViewport && viewportIndex >= 0 && menuStart <= viewportIndex && viewportIndex < menuEnd}}" class="viewport-choice {{choiceIndex === viewportIndex ? 'focused' : ''}}" catchtap="chooseViewport"><text class="choice-label">视窗设置</text></view>
      <view ink:if="{{canClipNotion && notionBindIndex >= 0 && menuStart <= notionBindIndex && notionBindIndex < menuEnd}}" class="language-choice {{choiceIndex === notionBindIndex ? 'focused' : ''}}" catchtap="chooseNotionBinding">
        <text class="choice-label">Notion 绑定</text>
        <text class="choice-language">{{notionBound ? '已绑定' : '未绑定'}}</text>
      </view>
      <view ink:if="{{canExit && exitIndex >= 0 && menuStart <= exitIndex && exitIndex < menuEnd}}" class="exit-choice {{choiceIndex === exitIndex ? 'focused' : ''}}" catchtap="exitAgent"><text class="choice-label">退出 Agent</text></view>
    </view>
    <view class="clip-overlay" ink:if="{{mode === 'clip-confirm' || mode === 'clip-saving' || mode === 'clip-error'}}">
      <view class="clip-dialog" ink:if="{{mode === 'clip-confirm'}}">
        <text class="clip-dialog-title">确认摘录到 Notion</text>
        <text class="clip-dialog-meta">{{clipSummary}}{{notionTargetTitle ? (' → ' + notionTargetTitle) : ''}}</text>
        <view class="clip-actions">
          <view class="clip-btn {{clipConfirmIndex === 0 ? 'focused' : ''}}" catchtap="confirmClipSave"><text class="clip-btn-label {{clipConfirmIndex === 0 ? 'clip-btn-label-focused' : ''}}">确认提交</text></view>
          <view class="clip-btn {{clipConfirmIndex === 1 ? 'focused' : ''}}" catchtap="continueClipSelect"><text class="clip-btn-label {{clipConfirmIndex === 1 ? 'clip-btn-label-focused' : ''}}">继续选节</text></view>
          <view class="clip-btn {{clipConfirmIndex === 2 ? 'focused' : ''}}" catchtap="cancelClipSelect"><text class="clip-btn-label {{clipConfirmIndex === 2 ? 'clip-btn-label-focused' : ''}}">取消</text></view>
        </view>
      </view>
      <view class="clip-dialog" ink:if="{{mode === 'clip-saving'}}">
        <text class="clip-dialog-title">正在保存到 Notion…</text>
        <text class="clip-dialog-meta">{{clipSummary}}</text>
        <text class="clip-dialog-hint">双击：取消返回</text>
      </view>
      <view class="clip-dialog" ink:if="{{mode === 'clip-error'}}">
        <text class="clip-dialog-title">摘录未完成</text>
        <text class="clip-dialog-err">{{notice}}</text>
        <text class="clip-dialog-hint">单击重试 · 双击返回选节</text>
      </view>
    </view>
    <view class="mode-body pairing-body" ink:if="{{mode === 'notion-pairing'}}">
      <text ink:if="{{pairingCode}}" class="pairing-code">{{pairingCode}}</text>
      <text ink:if="{{pairingCode}}" class="mode-line">请在 PC/手机 DocHub 输入短码并选定页面</text>
      <text ink:if="{{pairingStatus}}" class="mode-line">{{pairingStatus}}</text>
      <text ink:if="{{pairingError}}" class="message">{{pairingError}}</text>
      <text class="mode-line">{{pairingError ? '单击重新获取短码 · 双击返回' : '双击取消返回阅读'}}</text>
    </view>
    <view class="bible-menu" ink:if="{{mode === 'notion-binding'}}">
      <text class="mode-line">{{notionBound ? ('当前目标：' + (notionTargetTitle || '已绑定') + (notionPersistence === 'session' ? '（本次）' : '')) : '当前尚未绑定 Notion'}}</text>
      <view ink:if="{{menuStart <= 0 && 0 < menuEnd}}" class="viewport-choice {{choiceIndex === 0 ? 'focused' : ''}}" catchtap="activateReader"><text class="choice-label">{{notionBound ? '重新短码绑定' : '开始短码绑定'}}</text></view>
      <view ink:if="{{notionBound && menuStart <= 1 && 1 < menuEnd}}" class="viewport-choice {{choiceIndex === 1 ? 'focused' : ''}}" catchtap="activateReader"><text class="choice-label">清除本机绑定</text></view>
      <view ink:if="{{menuStart <= (notionBound ? 2 : 1) && (notionBound ? 2 : 1) < menuEnd}}" class="exit-choice {{choiceIndex === (notionBound ? 2 : 1) ? 'focused' : ''}}" catchtap="activateReader"><text class="choice-label">返回</text></view>
    </view>
    <view class="mode-body" ink:if="{{mode === 'bible-loading'}}">
      <text class="mode-line">正在读取圣经…</text>
      <text class="mode-line">双击：返回</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'bible-error'}}">
      <text class="message">{{notice}}</text>
      <text class="mode-line">单击重试 · 滑动或双击返回</text>
    </view>
    <view class="daily-menu" ink:if="{{mode === 'daily-menu'}}">
      <view ink:if="{{hasCitation && menuStart <= 0 && 0 < menuEnd}}" class="citation-choice {{choiceIndex === 0 ? 'focused' : ''}}" catchtap="chooseCitation">
        <text class="choice-label">跳转原文</text>
        <text class="choice-citation">{{citationLabel}}</text>
      </view>
      <view ink:if="{{menuStart <= (hasCitation ? 1 : 0) && (hasCitation ? 1 : 0) < menuEnd}}" class="recent-choice {{choiceIndex === (hasCitation ? 1 : 0) ? 'focused' : ''}}" catchtap="chooseRecent">
        <text class="choice-label">最近阅读</text>
        <text class="choice-recent">{{hasRecent ? '' : '暂无记录'}}</text>
      </view>
      <view ink:if="{{menuStart <= (hasCitation ? 2 : 1) && (hasCitation ? 2 : 1) < menuEnd}}" class="language-choice {{choiceIndex === (hasCitation ? 2 : 1) ? 'focused' : ''}}" catchtap="chooseLanguage">
        <text class="choice-label">语言</text>
        <text class="choice-language">{{languageLabel}}{{languagePersistence === 'session' ? '（本次）' : ''}}</text>
      </view>
      <view ink:if="{{canAdjustViewport && menuStart <= (hasCitation ? 3 : 2) && (hasCitation ? 3 : 2) < menuEnd}}" class="viewport-choice {{choiceIndex === (hasCitation ? 3 : 2) ? 'focused' : ''}}" catchtap="chooseViewport"><text class="choice-label">视窗设置</text></view>
      <view ink:if="{{canExit && menuStart <= ((hasCitation ? 3 : 2) + (canAdjustViewport ? 1 : 0)) && ((hasCitation ? 3 : 2) + (canAdjustViewport ? 1 : 0)) < menuEnd}}" class="exit-choice {{choiceIndex === ((hasCitation ? 3 : 2) + (canAdjustViewport ? 1 : 0)) ? 'focused' : ''}}" catchtap="exitAgent"><text class="choice-label">退出 Agent</text></view>
    </view>
    <view class="mode-body" ink:if="{{mode === 'language-loading'}}">
      <text class="mode-line">正在切换语言…</text>
      <text class="mode-line">{{notice}}</text>
    </view>
    <view class="mode-body" ink:if="{{mode === 'language-error'}}">
      <text class="mode-line">语言未切换 · 单击重试</text>
      <text class="message">{{notice}}</text>
    </view>
  </view>
</template>

<style>
.card {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 20px;
  color: #40ff5e;
  background-color: #000000;
}
.card.viewport-editing {
  border: 1px solid #40ff5e;
}
.header {
  width: 100%;
  height: 24px;
  flex-shrink: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.date, .section {
  font-size: 16px;
  line-height: 20px;
  white-space: nowrap;
}
.date { flex-shrink: 1; overflow: hidden; }
.section { text-align: right; flex-shrink: 0; }
.bible-header .date, .bible-header .section { font-size: 14px; }
.history-btn, .book-search {
  height: 24px; flex-shrink: 0; box-sizing: border-box;
  display: flex; flex-direction: row; align-items: center; justify-content: center;
  border: 1px solid #40ff5e; border-radius: 4px; padding: 0 6px;
  color: #40ff5e; background-color: #000000;
}
.history-btn { width: 48px; }
.book-search { width: 76px; }
.book-search-label { font-size: 14px; line-height: 20px; white-space: nowrap; }
.selected-line { color: #000000; background-color: #40ff5e; }
.bible-menu { display: flex; flex-direction: column; gap: 6px; justify-content: center; flex: 1; width: 100%; }
.body, .lines, .mode-body {
  width: 100%;
  flex: 1;
  min-height: 0;
}
.body, .lines, .mode-body { display: flex; flex-direction: column; }
.body-line {
  display: block;
  height: 28px;
  flex-shrink: 0;
  font-size: 20px;
  line-height: 28px;
  white-space: pre;
  overflow: hidden;
}
.body-line-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 28px;
  flex-shrink: 0;
  width: 100%;
  overflow: hidden;
}
.body-seg {
  font-size: 20px;
  line-height: 28px;
  height: 28px;
  white-space: pre;
  flex-shrink: 0;
}
.highlighted-text {
  color: #000000;
  background-color: #40ff5e;
}
.status, .mode-line, .candidate {
  display: block;
  height: 24px;
  flex-shrink: 0;
  font-size: 18px;
  line-height: 24px;
}
.candidate { font-size: 20px; }
.pairing-body { justify-content: center; gap: 6px; }
.pairing-code {
  display: block;
  height: 44px;
  flex-shrink: 0;
  font-size: 32px;
  line-height: 44px;
  text-align: center;
  letter-spacing: 4px;
  color: #000000;
  background-color: #40ff5e;
  border-radius: 6px;
}
.voice-text, .message {
  display: block;
  height: 48px;
  flex-shrink: 0;
  font-size: 18px;
  line-height: 24px;
  overflow: hidden;
}
.daily-menu {
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
}
.citation-choice, .recent-choice, .language-choice, .viewport-choice, .exit-choice {
  width: 100%;
  height: 34px;
  box-sizing: border-box;
  flex-shrink: 0;
  border: 1px solid #40ff5e;
  border-radius: 4px;
  padding: 5px 10px;
  color: #40ff5e;
  background-color: #000000;
  font-size: 16px;
  line-height: 22px;
}
.citation-choice, .recent-choice, .language-choice { display: flex; flex-direction: row; justify-content: space-between; }
.viewport-choice, .exit-choice { display: flex; flex-direction: row; justify-content: center; }
.choice-label, .choice-citation, .choice-recent, .choice-language { font-size: 16px; line-height: 22px; white-space: nowrap; }
.choice-citation { overflow: hidden; }
.clip-overlay {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: 12px 24px;
  box-sizing: border-box;
}
.clip-dialog {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 14px;
  background-color: #000000;
  border: 2px solid #40ff5e;
  border-radius: 8px;
}
.clip-dialog-title {
  display: block;
  height: 22px;
  font-size: 16px;
  line-height: 22px;
  white-space: nowrap;
  overflow: hidden;
}
.clip-dialog-meta, .clip-dialog-hint {
  display: block;
  height: 20px;
  font-size: 14px;
  line-height: 20px;
  white-space: nowrap;
  overflow: hidden;
}
.clip-dialog-err {
  display: block;
  height: 40px;
  font-size: 14px;
  line-height: 20px;
  overflow: hidden;
}
.clip-actions {
  width: 100%;
  height: 34px;
  display: flex;
  flex-direction: row;
  gap: 8px;
}
.clip-btn {
  flex: 1;
  height: 34px;
  box-sizing: border-box;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  border: 1px solid #40ff5e;
  border-radius: 4px;
  color: #40ff5e;
  background-color: #000000;
}
.clip-btn-label {
  font-size: 15px;
  line-height: 20px;
  white-space: nowrap;
  color: #40ff5e;
}
.clip-btn-label-focused {
  color: #000000;
}
.focused { color: #000000; background-color: #40ff5e; }
</style>
