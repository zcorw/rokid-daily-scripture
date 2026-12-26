import { createHeadPointer } from './head-pointer.js';

// Canonical 66-book metadata: Hebrew Scriptures (1-39) and Greek Scriptures (40-66).
// Each entry provides compact readable labels for grid tiles (zh-CN / ja) plus group info.
const BOOK_META = new Map([
  // Hebrew Scriptures: Pentateuch (1-5)
  [1,  { t: 'he', g: 0, zh: '创世', ja: '創世', gnZh: '摩西五经', gnJa: '五書' }],
  [2,  { t: 'he', g: 0, zh: '出埃', ja: '出エ', gnZh: '摩西五经', gnJa: '五書' }],
  [3,  { t: 'he', g: 0, zh: '利未', ja: 'レビ', gnZh: '摩西五经', gnJa: '五書' }],
  [4,  { t: 'he', g: 0, zh: '民数', ja: '民数', gnZh: '摩西五经', gnJa: '五書' }],
  [5,  { t: 'he', g: 0, zh: '申命', ja: '申命', gnZh: '摩西五经', gnJa: '五書' }],
  // Historical (6-17)
  [6,  { t: 'he', g: 1, zh: '约书亚', ja: 'ヨシュ', gnZh: '历史书', gnJa: '歴史書' }],
  [7,  { t: 'he', g: 1, zh: '士师', ja: '裁き', gnZh: '历史书', gnJa: '歴史書' }],
  [8,  { t: 'he', g: 1, zh: '路得', ja: 'ルツ', gnZh: '历史书', gnJa: '歴史書' }],
  [9,  { t: 'he', g: 1, zh: '撒上', ja: 'サム一', gnZh: '历史书', gnJa: '歴史書' }],
  [10, { t: 'he', g: 1, zh: '撒下', ja: 'サム二', gnZh: '历史书', gnJa: '歴史書' }],
  [11, { t: 'he', g: 1, zh: '王上', ja: '列王一', gnZh: '历史书', gnJa: '歴史書' }],
  [12, { t: 'he', g: 1, zh: '王下', ja: '列王二', gnZh: '历史书', gnJa: '歴史書' }],
  [13, { t: 'he', g: 1, zh: '代上', ja: '歴代一', gnZh: '历史书', gnJa: '歴史書' }],
  [14, { t: 'he', g: 1, zh: '代下', ja: '歴代二', gnZh: '历史书', gnJa: '歴史書' }],
  [15, { t: 'he', g: 1, zh: '以斯拉', ja: 'エズラ', gnZh: '历史书', gnJa: '歴史書' }],
  [16, { t: 'he', g: 1, zh: '尼希米', ja: 'ネヘミ', gnZh: '历史书', gnJa: '歴史書' }],
  [17, { t: 'he', g: 1, zh: '以斯帖', ja: 'エステ', gnZh: '历史书', gnJa: '歴史書' }],
  // Poetry & Wisdom (18-22)
  [18, { t: 'he', g: 2, zh: '约伯', ja: 'ヨブ', gnZh: '诗歌智慧', gnJa: '詩歌知恵' }],
  [19, { t: 'he', g: 2, zh: '诗篇', ja: '詩編', gnZh: '诗歌智慧', gnJa: '詩歌知恵' }],
  [20, { t: 'he', g: 2, zh: '箴言', ja: '格言', gnZh: '诗歌智慧', gnJa: '詩歌知恵' }],
  [21, { t: 'he', g: 2, zh: '传道', ja: '伝道', gnZh: '诗歌智慧', gnJa: '詩歌知恵' }],
  [22, { t: 'he', g: 2, zh: '雅歌', ja: 'ソロ', gnZh: '诗歌智慧', gnJa: '詩歌知恵' }],
  // Major Prophets (23-27)
  [23, { t: 'he', g: 3, zh: '以赛亚', ja: 'イザヤ', gnZh: '大先知书', gnJa: '大預言書' }],
  [24, { t: 'he', g: 3, zh: '耶利米', ja: 'エレミ', gnZh: '大先知书', gnJa: '大預言書' }],
  [25, { t: 'he', g: 3, zh: '哀歌', ja: '哀歌', gnZh: '大先知书', gnJa: '大預言書' }],
  [26, { t: 'he', g: 3, zh: '以西结', ja: 'エゼキ', gnZh: '大先知书', gnJa: '大預言書' }],
  [27, { t: 'he', g: 3, zh: '但以理', ja: 'ダニエ', gnZh: '大先知书', gnJa: '大預言書' }],
  // Minor Prophets (28-39)
  [28, { t: 'he', g: 4, zh: '何西阿', ja: 'ホセア', gnZh: '小先知书', gnJa: '小預言書' }],
  [29, { t: 'he', g: 4, zh: '约珥', ja: 'ヨエル', gnZh: '小先知书', gnJa: '小預言書' }],
  [30, { t: 'he', g: 4, zh: '阿摩司', ja: 'アモス', gnZh: '小先知书', gnJa: '小預言書' }],
  [31, { t: 'he', g: 4, zh: '俄巴', ja: 'オバデ', gnZh: '小先知书', gnJa: '小預言書' }],
  [32, { t: 'he', g: 4, zh: '约拿', ja: 'ヨナ', gnZh: '小先知书', gnJa: '小預言書' }],
  [33, { t: 'he', g: 4, zh: '弥迦', ja: 'ミカ', gnZh: '小先知书', gnJa: '小預言書' }],
  [34, { t: 'he', g: 4, zh: '那鸿', ja: 'ナホム', gnZh: '小先知书', gnJa: '小預言書' }],
  [35, { t: 'he', g: 4, zh: '哈巴谷', ja: 'ハバク', gnZh: '小先知书', gnJa: '小預言書' }],
  [36, { t: 'he', g: 4, zh: '西番雅', ja: 'ゼパニ', gnZh: '小先知书', gnJa: '小預言書' }],
  [37, { t: 'he', g: 4, zh: '哈该', ja: 'ハガイ', gnZh: '小先知书', gnJa: '小預言書' }],
  [38, { t: 'he', g: 4, zh: '撒迦', ja: 'ゼカリ', gnZh: '小先知书', gnJa: '小預言書' }],
  [39, { t: 'he', g: 4, zh: '玛拉基', ja: 'マラキ', gnZh: '小先知书', gnJa: '小預言書' }],
  // Greek Scriptures: Gospels (40-43)
  [40, { t: 'gr', g: 0, zh: '马太', ja: 'マタイ', gnZh: '福音书', gnJa: '福音書' }],
  [41, { t: 'gr', g: 0, zh: '马可', ja: 'マルコ', gnZh: '福音书', gnJa: '福音書' }],
  [42, { t: 'gr', g: 0, zh: '路加', ja: 'ルカ', gnZh: '福音书', gnJa: '福音書' }],
  [43, { t: 'gr', g: 0, zh: '约翰', ja: 'ヨハネ', gnZh: '福音书', gnJa: '福音書' }],
  // Acts (44)
  [44, { t: 'gr', g: 1, zh: '使徒', ja: '使徒', gnZh: '历史', gnJa: '歴史' }],
  // Paul's Letters (45-58)
  [45, { t: 'gr', g: 2, zh: '罗马', ja: 'ローマ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [46, { t: 'gr', g: 2, zh: '林前', ja: 'コリ一', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [47, { t: 'gr', g: 2, zh: '林后', ja: 'コリ二', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [48, { t: 'gr', g: 2, zh: '加拉太', ja: 'ガラテ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [49, { t: 'gr', g: 2, zh: '以弗所', ja: 'エフェ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [50, { t: 'gr', g: 2, zh: '腓立比', ja: 'フィリ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [51, { t: 'gr', g: 2, zh: '歌罗西', ja: 'コロサ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [52, { t: 'gr', g: 2, zh: '帖前', ja: 'テサ一', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [53, { t: 'gr', g: 2, zh: '帖后', ja: 'テサ二', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [54, { t: 'gr', g: 2, zh: '提前', ja: 'テモ一', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [55, { t: 'gr', g: 2, zh: '提后', ja: 'テモ二', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [56, { t: 'gr', g: 2, zh: '提多', ja: 'テトス', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [57, { t: 'gr', g: 2, zh: '腓利门', ja: 'フィレ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  [58, { t: 'gr', g: 2, zh: '希伯来', ja: 'ヘブラ', gnZh: '保罗书信', gnJa: 'パウロの手紙' }],
  // General Letters (59-65)
  [59, { t: 'gr', g: 3, zh: '雅各', ja: 'ヤコブ', gnZh: '其他书信', gnJa: '一般の手紙' }],
  [60, { t: 'gr', g: 3, zh: '彼前', ja: 'ペテ一', gnZh: '其他书信', gnJa: '一般の手紙' }],
  [61, { t: 'gr', g: 3, zh: '彼后', ja: 'ペテ二', gnZh: '其他书信', gnJa: '一般の手紙' }],
  [62, { t: 'gr', g: 3, zh: '约一', ja: 'ヨハ一', gnZh: '其他书信', gnJa: '一般の手紙' }],
  [63, { t: 'gr', g: 3, zh: '约二', ja: 'ヨハ二', gnZh: '其他书信', gnJa: '一般の手紙' }],
  [64, { t: 'gr', g: 3, zh: '约三', ja: 'ヨハ三', gnZh: '其他书信', gnJa: '一般の手紙' }],
  [65, { t: 'gr', g: 3, zh: '犹大', ja: 'ユダ', gnZh: '其他书信', gnJa: '一般の手紙' }],
  // Revelation (66)
  [66, { t: 'gr', g: 4, zh: '启示录', ja: '啓示', gnZh: '启示', gnJa: '啓示' }],
]);

export const GRID_DEFAULTS = Object.freeze({
  headerTop: 6,
  headerHeight: 26,
  clipTop: 38,
  footerHeight: 22,
  footerBottom: 4,
  edgeZonePx: 28,
  maxScrollSpeed: 190,
  edgeLeadInMs: 120,
  frameThrottleMs: 32,
  hebrew: Object.freeze({ cols: 7, cellW: 60, cellH: 39, gapX: 5, gapY: 6, zhFont: 16, jaFont: 14 }),
  greek: Object.freeze({ cols: 6, cellW: 69, cellH: 46, gapX: 7, gapY: 8, zhFont: 17, jaFont: 15 }),
  chapters: Object.freeze({ cols: 7, cellW: 58, cellH: 38, gapX: 6, gapY: 6, font: 17 }),
});

export function testamentOfBook(bookId) {
  return Number(bookId) >= 40 ? 'gr' : 'he';
}

export function bookTileLabel(book, lang) {
  const meta = BOOK_META.get(Number(book?.book_id));
  if (meta) return lang === 'ja' ? meta.ja : meta.zh;
  const chars = Array.from(String(book?.name || book?.book_id || ''));
  return chars.slice(0, 3).join('');
}

export function bookGroupLabel(bookId, lang) {
  const meta = BOOK_META.get(Number(bookId));
  if (!meta) return '';
  return lang === 'ja' ? meta.gnJa : meta.gnZh;
}

export function computeClipMetrics(viewportWidth, viewportHeight, edgeZonePx = GRID_DEFAULTS.edgeZonePx) {
  const width = Math.max(320, Math.floor(Number(viewportWidth) || 480));
  const height = Math.max(148, Math.floor(Number(viewportHeight) || 352));
  const clipTop = GRID_DEFAULTS.clipTop;
  const clipHeight = Math.max(60, height - clipTop - GRID_DEFAULTS.footerHeight - GRID_DEFAULTS.footerBottom - 4);
  const edgeZoneHeight = Math.min(edgeZonePx, Math.floor(clipHeight * 0.34));
  return {
    viewportWidth: width,
    viewportHeight: height,
    clipTop,
    clipHeight,
    clipBottom: clipTop + clipHeight,
    edgeZoneHeight,
    edgeBottomTop: clipTop + clipHeight - edgeZoneHeight,
  };
}

export function buildGridScene({
  screen,
  testament = 'he',
  lang = 'ja',
  books = [],
  currentBook = null,
  viewportWidth = 480,
  viewportHeight = 352,
  edgeZonePx = GRID_DEFAULTS.edgeZonePx,
}) {
  const metrics = computeClipMetrics(viewportWidth, viewportHeight, edgeZonePx);
  const headerTop = GRID_DEFAULTS.headerTop;
  const headerH = GRID_DEFAULTS.headerHeight;
  const isJa = lang === 'ja';
  const headerTargets = [];
  const cells = [];
  let contentHeight = 0;
  let chapterTitle = '';

  if (screen === 'chapters' && currentBook) {
    headerTargets.push({
      id: 'ch:back',
      kind: 'util',
      label: isJa ? '← 目録へ' : '← 返回目录',
      x: 12, y: headerTop, w: 100, h: headerH,
    });
    const totalChapters = Math.max(1, Number(currentBook.chapter_count) || 1);
    chapterTitle = `${currentBook.name || ''}（${totalChapters}章）`;

    const cfg = GRID_DEFAULTS.chapters;
    const totalW = cfg.cols * cfg.cellW + (cfg.cols - 1) * cfg.gapX;
    const offsetX = Math.max(6, Math.floor((metrics.viewportWidth - 12 - totalW) / 2));

    for (let ch = 1; ch <= totalChapters; ch++) {
      const idx = ch - 1;
      const col = idx % cfg.cols;
      const row = Math.floor(idx / cfg.cols);
      cells.push({
        id: `chapter:${currentBook.book_id}:${ch}`,
        kind: 'chapter',
        bookId: currentBook.book_id,
        bookName: currentBook.name || '',
        chapter: ch,
        label: String(ch),
        fontSize: cfg.font,
        groupAlt: false,
        x: offsetX + col * (cfg.cellW + cfg.gapX),
        y: row * (cfg.cellH + cfg.gapY),
        w: cfg.cellW,
        h: cfg.cellH,
      });
    }
    const totalRows = Math.ceil(totalChapters / cfg.cols);
    contentHeight = totalRows * cfg.cellH + Math.max(0, totalRows - 1) * cfg.gapY;
  } else {
    const activeTestament = testament === 'gr' ? 'gr' : 'he';
    const heCount = books.filter((b) => testamentOfBook(b.book_id) === 'he').length || 39;
    const grCount = books.filter((b) => testamentOfBook(b.book_id) === 'gr').length || 27;

    headerTargets.push({
      id: 'tab:he', kind: 'tab', current: activeTestament === 'he',
      label: isJa ? `ヘブライ語 ${heCount}` : `希伯来语 ${heCount}`,
      x: 12, y: headerTop, w: 128, h: headerH,
    });
    headerTargets.push({
      id: 'tab:gr', kind: 'tab', current: activeTestament === 'gr',
      label: isJa ? `ギリシャ語 ${grCount}` : `希腊语 ${grCount}`,
      x: 146, y: headerTop, w: 128, h: headerH,
    });
    const rightX = metrics.viewportWidth - 12;
    headerTargets.push({
      id: 'util:search', kind: 'util',
      label: isJa ? '音声検索' : '语音搜书',
      x: rightX - 76, y: headerTop, w: 76, h: headerH,
    });
    headerTargets.push({
      id: 'util:history', kind: 'util',
      label: isJa ? '履歴' : '历史',
      x: rightX - 76 - 6 - 52, y: headerTop, w: 52, h: headerH,
    });

    const filtered = books.filter((b) => testamentOfBook(b.book_id) === activeTestament);
    const cfg = activeTestament === 'gr' ? GRID_DEFAULTS.greek : GRID_DEFAULTS.hebrew;
    const totalW = cfg.cols * cfg.cellW + (cfg.cols - 1) * cfg.gapX;
    const offsetX = Math.max(6, Math.floor((metrics.viewportWidth - 12 - totalW) / 2));

    filtered.forEach((book, idx) => {
      const col = idx % cfg.cols;
      const row = Math.floor(idx / cfg.cols);
      const meta = BOOK_META.get(Number(book.book_id));
      cells.push({
        id: `book:${book.book_id}`,
        kind: 'book',
        bookId: book.book_id,
        bookName: book.name || '',
        chapterCount: Number(book.chapter_count) || 1,
        groupLabel: bookGroupLabel(book.book_id, lang),
        groupAlt: meta ? (meta.g % 2 === 1) : false,
        label: bookTileLabel(book, lang),
        fontSize: isJa ? cfg.jaFont : cfg.zhFont,
        x: offsetX + col * (cfg.cellW + cfg.gapX),
        y: row * (cfg.cellH + cfg.gapY),
        w: cfg.cellW,
        h: cfg.cellH,
      });
    });

    const totalRows = Math.ceil(filtered.length / cfg.cols);
    contentHeight = totalRows * cfg.cellH + Math.max(0, totalRows - 1) * cfg.gapY;
  }

  const maxScrollY = Math.max(0, contentHeight - metrics.clipHeight);
  const ratio = contentHeight > 0 ? metrics.clipHeight / contentHeight : 1;
  const thumbHeight = maxScrollY > 0 ? Math.max(18, Math.round(metrics.clipHeight * ratio)) : 0;

  return {
    screen: screen === 'chapters' ? 'chapters' : 'books',
    testament: testament === 'gr' ? 'gr' : 'he',
    lang,
    chapterTitle,
    ...metrics,
    headerTargets,
    cells,
    contentHeight,
    maxScrollY,
    thumbHeight,
  };
}

export function hitTestGridScene(scene, x, y, scrollY = 0) {
  if (!scene) return null;
  if (y < 0 || y >= scene.viewportHeight || x < 0 || x >= scene.viewportWidth) return null;

  for (const target of scene.headerTargets) {
    if (x >= target.x && x < target.x + target.w && y >= target.y && y < target.y + target.h) {
      return target;
    }
  }

  if (y >= scene.clipTop && y < scene.clipBottom) {
    const contentY = (y - scene.clipTop) + scrollY;
    for (const cell of scene.cells) {
      if (x >= cell.x && x < cell.x + cell.w && contentY >= cell.y && contentY < cell.y + cell.h) {
        return cell;
      }
    }
  }
  return null;
}

export function formatGridFooter(scene, target, paused = false) {
  const isJa = scene?.lang === 'ja';
  const right = paused
    ? (isJa ? 'タップMenu' : '单击菜单')
    : (scene && scene.maxScrollY > 0
      ? (isJa ? '端スクロール · Menu' : '边缘滚动 · 单击菜单')
      : (isJa ? '0.8秒選択 · Menu' : '0.8秒选定 · 单击菜单'));

  if (!target) {
    if (paused) {
      return { left: isJa ? 'ポインタ一時停止中' : '指针已暂停，单击菜单', right };
    }
    if (scene && scene.maxScrollY > 0) {
      return {
        left: isJa ? '上下端でスクロール · 0.8秒で選択' : '指针移到上/下绿带可滚动',
        right,
      };
    }
    return {
      left: scene?.screen === 'chapters'
        ? (isJa ? '0.8秒注視で章を選択 · 戻るで一覧' : '注视0.8秒选章 · 单击打开功能页')
        : (isJa ? '0.8秒注視で選択 · 長押しで言語切替' : '注视0.8秒选中 · 单击打开功能页'),
      right,
    };
  }

  if (target.kind === 'book') {
    const groupPart = target.groupLabel ? ` · ${target.groupLabel}` : '';
    return {
      left: `▶ ${target.bookId}. ${target.bookName}${groupPart}（${target.chapterCount}章）`,
      right,
    };
  }
  if (target.kind === 'chapter') {
    return { left: `▶ ${target.bookName} 第 ${target.chapter} 章`, right };
  }
  if (target.id === 'tab:he') {
    return { left: isJa ? '▶ ヘブライ語聖書（全39書）' : '▶ 希伯来语圣经（创世记–玛拉基书）', right };
  }
  if (target.id === 'tab:gr') {
    return { left: isJa ? '▶ ギリシャ語聖書（全27書）' : '▶ 希腊语圣经（马太福音–启示录）', right };
  }
  if (target.id === 'util:history') {
    return { left: isJa ? '▶ 最近の閲覧履歴（最大10件）' : '▶ 打开最近 10 条观看历史', right };
  }
  if (target.id === 'util:search') {
    return { left: isJa ? '▶ 音声で書名を検索' : '▶ 启动语音搜书（中文识别）', right };
  }
  if (target.id === 'ch:back') {
    return { left: isJa ? '▶ 書一覧へ戻る' : '▶ 返回圣经书卷目录', right };
  }
  return { left: `▶ ${target.label || ''}`, right };
}

export function initialGridData() {
  return {
    gridMode: false,
    gridScreen: 'books',
    gridTestament: 'he',
    gridHeLabel: '希伯来语 39',
    gridGrLabel: '希腊语 27',
    gridHistoryLabel: '历史',
    gridSearchLabel: '语音搜书',
    gridBackLabel: '← 返回目录',
    gridChapterTitle: '',
    gridClipTop: GRID_DEFAULTS.clipTop,
    gridClipHeight: 284,
    gridContentTop: 0,
    gridContentHeight: 264,
    gridCells: [],
    gridActiveId: '',
    gridOverlayVisible: false,
    gridOverlayX: 0,
    gridOverlayY: 0,
    gridOverlayW: 60,
    gridOverlayH: 39,
    gridOverlayLabel: '',
    gridOverlayFontSize: 16,
    gridEdgeZoneHeight: GRID_DEFAULTS.edgeZonePx,
    gridEdgeBottomTop: 294,
    gridEdgeTopVisible: false,
    gridEdgeBottomVisible: false,
    gridEdgeTopEngaged: false,
    gridEdgeBottomEngaged: false,
    gridEdgeTopText: '▲ 上缘滚动',
    gridEdgeBottomText: '▼ 下缘滚动',
    gridShowScrollbar: false,
    gridThumbHeight: 0,
    gridThumbTop: 0,
    gridDwellWidth: 0,
    gridFooterLeft: '注视0.8秒选中 · 单击打开功能页',
    gridFooterRight: '0.8秒选定 · 单击菜单',
    pointerX: 240,
    pointerY: 176,
    pointerVisible: false,
  };
}

/**
 * Coordinates rokid-head-pointer with the two-page Bible book grid and chapter grid.
 * Preserves the glasses' custom viewport height, keeps button dimensions fixed,
 * and smoothly scrolls when the pointer dwells in the top or bottom edge strip.
 */
export function createBibleGridController({
  onPatch,
  onSelectBook,
  onSelectChapter,
  onOpenHistory,
  onStartSearch,
  onBackToBooks,
  sensorFactory,
  edgeZonePx = GRID_DEFAULTS.edgeZonePx,
  maxScrollSpeed = GRID_DEFAULTS.maxScrollSpeed,
  edgeLeadInMs = GRID_DEFAULTS.edgeLeadInMs,
  frameThrottleMs = GRID_DEFAULTS.frameThrottleMs,
  armMovePx = 10,
} = {}) {
  let disposed = false;
  let active = false;
  let paused = false;
  let testament = 'he';
  let scene = null;
  let pointer = null;
  let pointerBoundsKey = '';

  let scrollY = 0;
  let edgeDir = 0;
  let edgeEnteredAt = 0;
  let lastReadingMs = null;
  let edgeEngaging = false;
  let awaitingMoveToArm = false;
  let armOriginX = 0;
  let armOriginY = 0;
  let armOriginId = '';
  let dwellSuspended = false;

  let activeId = '';
  let lastEmitMs = -Infinity;
  let lastEmittedX = -1;
  let lastEmittedY = -1;
  let lastEmittedScroll = -1;
  let lastEmittedDwell = -1;
  let lastEmittedEdgeKey = '';
  let lastSceneKey = '';

  let savedBookScroll = { he: 0, gr: 0 };

  function emit(patch) {
    if (!disposed && typeof onPatch === 'function') onPatch(patch);
  }

  function findTarget(id) {
    if (!scene || !id) return null;
    for (const t of scene.headerTargets) if (t.id === id) return t;
    for (const c of scene.cells) if (c.id === id) return c;
    return null;
  }

  function buildFramePatch(force = false, nowMs = null) {
    if (!scene) return null;
    const snap = pointer ? pointer.snapshot() : { x: Math.round(scene.viewportWidth / 2), y: Math.round(scene.viewportHeight / 2), progress: 0 };
    const px = Math.round(snap.x);
    const py = Math.round(snap.y);
    const sy = Math.round(scrollY);
    const maxBarW = Math.max(100, scene.viewportWidth - 24);
    const dwellWidth = (!dwellSuspended && active && !paused && snap.progress > 0)
      ? Math.min(maxBarW, Math.round(maxBarW * snap.progress))
      : 0;
    const canUp = scrollY > 1;
    const canDown = scrollY < scene.maxScrollY - 1;
    const topEngaged = canUp && edgeDir === -1;
    const bottomEngaged = canDown && edgeDir === 1;
    const edgeKey = `${Number(canUp)}${Number(canDown)}${Number(topEngaged)}${Number(bottomEngaged)}`;

    if (!force && nowMs !== null && nowMs - lastEmitMs < frameThrottleMs
      && Math.abs(px - lastEmittedX) < 2 && Math.abs(py - lastEmittedY) < 2
      && sy === lastEmittedScroll && Math.abs(dwellWidth - lastEmittedDwell) < 8
      && edgeKey === lastEmittedEdgeKey) {
      return null;
    }

    lastEmitMs = nowMs !== null ? nowMs : lastEmitMs;
    lastEmittedX = px;
    lastEmittedY = py;
    lastEmittedScroll = sy;
    lastEmittedDwell = dwellWidth;
    lastEmittedEdgeKey = edgeKey;

    const target = findTarget(activeId);
    const isCell = Boolean(target && (target.kind === 'book' || target.kind === 'chapter'));
    const footer = formatGridFooter(scene, target, paused);
    const trackH = Math.max(1, scene.clipHeight - scene.thumbHeight);
    const thumbTop = scene.maxScrollY > 0 ? Math.round((scrollY / scene.maxScrollY) * trackH) : 0;

    return {
      pointerX: px,
      pointerY: py,
      pointerVisible: active && !paused,
      gridActiveId: activeId,
      gridOverlayVisible: isCell,
      gridOverlayX: isCell ? target.x : 0,
      gridOverlayY: isCell ? target.y : 0,
      gridOverlayW: isCell ? target.w : 60,
      gridOverlayH: isCell ? target.h : 39,
      gridOverlayLabel: isCell ? target.label : '',
      gridOverlayFontSize: isCell ? target.fontSize : 16,
      gridContentTop: -sy,
      gridEdgeTopVisible: canUp,
      gridEdgeBottomVisible: canDown,
      gridEdgeTopEngaged: topEngaged,
      gridEdgeBottomEngaged: bottomEngaged,
      gridThumbTop: thumbTop,
      gridDwellWidth: dwellWidth,
      gridFooterLeft: footer.left,
      gridFooterRight: footer.right,
    };
  }

  function buildScenePatch() {
    if (!scene) return {};
    const tabHe = scene.headerTargets.find((t) => t.id === 'tab:he');
    const tabGr = scene.headerTargets.find((t) => t.id === 'tab:gr');
    const hist = scene.headerTargets.find((t) => t.id === 'util:history');
    const search = scene.headerTargets.find((t) => t.id === 'util:search');
    const back = scene.headerTargets.find((t) => t.id === 'ch:back');

    return {
      gridMode: true,
      gridScreen: scene.screen,
      gridTestament: scene.testament,
      gridHeLabel: tabHe ? tabHe.label : '',
      gridGrLabel: tabGr ? tabGr.label : '',
      gridHistoryLabel: hist ? hist.label : '',
      gridSearchLabel: search ? search.label : '',
      gridBackLabel: back ? back.label : '',
      gridChapterTitle: scene.chapterTitle,
      gridClipTop: scene.clipTop,
      gridClipHeight: scene.clipHeight,
      gridContentHeight: scene.contentHeight,
      gridEdgeZoneHeight: scene.edgeZoneHeight,
      gridEdgeBottomTop: scene.edgeBottomTop,
      gridEdgeTopText: scene.lang === 'ja' ? '▲ 上端スクロール' : '▲ 上缘滚动',
      gridEdgeBottomText: scene.lang === 'ja' ? '▼ 下端スクロール' : '▼ 下缘滚动',
      gridShowScrollbar: scene.maxScrollY > 0,
      gridThumbHeight: scene.thumbHeight,
      gridCells: scene.cells.map((c) => ({
        id: c.id,
        label: c.label,
        x: c.x,
        y: c.y,
        w: c.w,
        h: c.h,
        fontSize: c.fontSize,
        groupAlt: c.groupAlt,
        style: `left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;`,
        textStyle: `font-size:${c.fontSize}px;`,
      })),
    };
  }

  function syncDwellPolicy() {
    const next = Boolean(awaitingMoveToArm || edgeEngaging);
    if (next === dwellSuspended) return;
    dwellSuspended = next;
    if (pointer) pointer.configure({ autoClick: !dwellSuspended });
  }

  function disarmUntilMove() {
    const snap = pointer ? pointer.snapshot() : { x: Math.round((scene?.viewportWidth || 480) / 2), y: Math.round((scene?.viewportHeight || 352) / 2) };
    armOriginX = snap.x;
    armOriginY = snap.y;
    const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
    armOriginId = hit ? hit.id : '';
    awaitingMoveToArm = true;
    syncDwellPolicy();
  }

  function checkArmOnMove() {
    if (!awaitingMoveToArm || !pointer) return;
    const snap = pointer.snapshot();
    const dx = Math.abs(snap.x - armOriginX);
    const dy = Math.abs(snap.y - armOriginY);
    const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
    const hitId = hit ? hit.id : '';
    if (dx + dy >= armMovePx || hitId !== armOriginId) {
      awaitingMoveToArm = false;
      syncDwellPolicy();
    }
  }

  function updateEdgeScroll(nowMs) {
    if (!scene || !pointer || scene.maxScrollY <= 0) {
      edgeDir = 0;
      edgeEngaging = false;
      lastReadingMs = nowMs;
      syncDwellPolicy();
      return false;
    }
    const dtSec = lastReadingMs !== null && nowMs > lastReadingMs
      ? Math.min(0.05, (nowMs - lastReadingMs) / 1000)
      : 0;
    lastReadingMs = nowMs;

    const { y } = pointer.snapshot();
    const ez = scene.edgeZoneHeight;
    let dir = 0;
    let depth = 0;

    if (y >= scene.clipTop && y < scene.clipTop + ez && scrollY > 0.5) {
      dir = -1;
      depth = 1 - (y - scene.clipTop) / Math.max(1, ez);
    } else if (y > scene.clipBottom - ez && y <= scene.viewportHeight && scrollY < scene.maxScrollY - 0.5) {
      dir = 1;
      depth = Math.min(1, (y - (scene.clipBottom - ez)) / Math.max(1, ez));
    }

    if (dir !== edgeDir) {
      edgeDir = dir;
      edgeEnteredAt = nowMs;
    }

    edgeEngaging = dir !== 0 && nowMs - edgeEnteredAt >= edgeLeadInMs;
    syncDwellPolicy();

    if (edgeEngaging && dtSec > 0) {
      const minSpeed = maxScrollSpeed * 0.28;
      const speed = minSpeed + (maxScrollSpeed - minSpeed) * (depth * depth);
      const next = Math.max(0, Math.min(scene.maxScrollY, scrollY + dir * speed * dtSec));
      if (next !== scrollY) {
        scrollY = next;
        if (scene.screen === 'books') savedBookScroll[scene.testament] = scrollY;
        return true;
      }
    }
    return false;
  }

  function handlePointerClick(id) {
    if (!active || !scene) return;
    if (id === 'tab:he' || id === 'tab:gr') {
      setTestament(id === 'tab:gr' ? 'gr' : 'he');
      return;
    }
    if (id === 'util:history') {
      if (typeof onOpenHistory === 'function') onOpenHistory();
      return;
    }
    if (id === 'util:search') {
      if (typeof onStartSearch === 'function') onStartSearch();
      return;
    }
    if (id === 'ch:back') {
      if (typeof onBackToBooks === 'function') onBackToBooks();
      return;
    }
    if (typeof id === 'string' && id.startsWith('book:')) {
      const bookId = Number(id.slice(5));
      if (Number.isSafeInteger(bookId) && typeof onSelectBook === 'function') {
        testament = testamentOfBook(bookId);
        onSelectBook(bookId);
      }
      return;
    }
    if (typeof id === 'string' && id.startsWith('chapter:')) {
      const parts = id.split(':');
      const chapterNumber = Number(parts[2]);
      if (Number.isSafeInteger(chapterNumber) && typeof onSelectChapter === 'function') {
        onSelectChapter(chapterNumber);
      }
    }
  }

  function ensurePointer(width, height) {
    const key = `${width}:${height}`;
    if (pointer && pointerBoundsKey === key) return false;
    if (pointer) {
      try { pointer.destroy(); } catch { /* ignore */ }
      pointer = null;
    }
    pointerBoundsKey = key;
    dwellSuspended = false;
    const pad = 5;
    pointer = createHeadPointer({
      bounds: {
        left: pad,
        top: pad,
        width: Math.max(10, width - pad * 2),
        height: Math.max(10, height - pad * 2),
      },
      autoClick: true,
      activationDelayMs: 0,
      dwellMs: 800,
      sensorFactory,
      hitTest(x, y) {
        const hit = hitTestGridScene(scene, x, y, scrollY);
        return hit ? hit.id : null;
      },
      onActivate(id) {
        activeId = String(id);
        const patch = buildFramePatch(true);
        if (patch) emit(patch);
      },
      onDeactivate() {
        activeId = '';
        const patch = buildFramePatch(true);
        if (patch) emit(patch);
      },
      onClick(id) {
        handlePointerClick(String(id));
      },
      onFrame() {
        // Defer emission to onReading when driven by sensor so scroll+cursor emit atomically;
        // for manual center()/tick(), emit immediately if not inside reading.
      },
      onReading(ms) {
        if (!active || disposed) return;
        checkArmOnMove();
        const scrolled = updateEdgeScroll(ms);
        if (scrolled && pointer) {
          // Re-evaluate hover/active under the newly scrolled grid position.
          const snap = pointer.snapshot();
          const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
          const nextId = hit ? hit.id : '';
          if (nextId !== activeId) activeId = nextId;
        }
        const patch = buildFramePatch(scrolled, ms);
        if (patch) emit(patch);
      },
      onError() {
        paused = true;
        const patch = buildFramePatch(true);
        if (patch) emit(patch);
      },
    });
    return true;
  }

  function stopPointer() {
    edgeDir = 0;
    edgeEngaging = false;
    awaitingMoveToArm = false;
    lastReadingMs = null;
    activeId = '';
    syncDwellPolicy();
    if (pointer) {
      try { pointer.stop(); } catch { /* ignore */ }
    }
  }

  function sync(viewState, pageVisible = true) {
    if (disposed) return false;
    const shouldBeActive = Boolean(
      pageVisible
      && viewState
      && viewState.module === 'bible'
      && viewState.mode === 'library-list'
      && !viewState.viewportEditing
      && !viewState.searchActive
      && (viewState.screen === 'books' || viewState.screen === 'chapters'),
    );

    if (!shouldBeActive) {
      const wasActive = active;
      active = false;
      paused = false;
      stopPointer();
      lastSceneKey = '';
      if (wasActive) emit({ gridMode: false, pointerVisible: false, gridActiveId: '', gridOverlayVisible: false });
      return false;
    }

    const screen = viewState.screen === 'chapters' ? 'chapters' : 'books';
    const lang = viewState.selectedLanguage || 'ja';
    const viewportWidth = Number(viewState.hostWidth) || 480;
    const viewportHeight = Number(viewState.viewportHeight) || 352;
    const books = Array.isArray(viewState.catalogBooks) ? viewState.catalogBooks : [];
    const currentBook = viewState.currentBookMeta || null;

    const enteringGrid = !active;
    active = true;

    const firstBookName = books[0]?.name || '';
    const sceneKey = [
      screen,
      screen === 'books' ? testament : (currentBook?.book_id || 0),
      currentBook?.chapter_count || 0,
      lang,
      books.length,
      firstBookName,
      viewportWidth,
      viewportHeight,
    ].join('|');

    const sceneChanged = sceneKey !== lastSceneKey;
    if (sceneChanged) {
      const prevScreen = scene?.screen;
      scene = buildGridScene({
        screen,
        testament,
        lang,
        books,
        currentBook,
        viewportWidth,
        viewportHeight,
        edgeZonePx,
      });
      lastSceneKey = sceneKey;
      scrollY = screen === 'books'
        ? Math.max(0, Math.min(scene.maxScrollY, savedBookScroll[scene.testament] || 0))
        : (prevScreen === 'chapters' ? Math.max(0, Math.min(scene.maxScrollY, scrollY)) : 0);
      edgeDir = 0;
      lastReadingMs = null;
      activeId = '';
    }

    const recreated = ensurePointer(scene.viewportWidth, scene.viewportHeight);
    if (enteringGrid || paused || recreated) {
      paused = false;
      pointer.center();
      disarmUntilMove();
      const started = pointer.start();
      if (!started) paused = true;
    } else if (sceneChanged) {
      disarmUntilMove();
      const snap = pointer.snapshot();
      const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
      activeId = hit ? hit.id : '';
    }

    const patch = {
      ...(sceneChanged ? buildScenePatch() : { gridMode: true }),
      ...buildFramePatch(true),
    };
    emit(patch);
    return true;
  }

  function setTestament(next) {
    const normalized = next === 'gr' ? 'gr' : 'he';
    if (!active || !scene || scene.screen !== 'books' || normalized === testament) return false;
    testament = normalized;
    scrollY = 0;
    savedBookScroll[testament] = 0;
    edgeDir = 0;
    lastReadingMs = null;
    lastSceneKey = '';
    // Re-build scene from cached books inside previous scene? We need current viewState; keep last books!
    if (lastBooksRef) {
      scene = buildGridScene({
        screen: 'books',
        testament,
        lang: scene.lang,
        books: lastBooksRef,
        viewportWidth: scene.viewportWidth,
        viewportHeight: scene.viewportHeight,
        edgeZonePx,
      });
      lastSceneKey = [
        'books', testament, 0, scene.lang, lastBooksRef.length, lastBooksRef[0]?.name || '',
        scene.viewportWidth, scene.viewportHeight,
      ].join('|');
      const snap = pointer ? pointer.snapshot() : { x: 240, y: 176 };
      disarmUntilMove();
      const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
      activeId = hit ? hit.id : '';
      emit({ ...buildScenePatch(), ...buildFramePatch(true) });
    }
    return true;
  }

  let lastBooksRef = null;
  const origSync = sync;
  function syncWithBooks(viewState, pageVisible = true) {
    if (Array.isArray(viewState?.catalogBooks) && viewState.catalogBooks.length) {
      lastBooksRef = viewState.catalogBooks;
    }
    return origSync(viewState, pageVisible);
  }

  function toggleTestament() {
    return setTestament(testament === 'he' ? 'gr' : 'he');
  }

  function scrollBy(deltaPx) {
    if (!active || !scene || scene.maxScrollY <= 0) return false;
    const next = Math.max(0, Math.min(scene.maxScrollY, scrollY + deltaPx));
    if (next === scrollY) return false;
    scrollY = next;
    if (scene.screen === 'books') savedBookScroll[scene.testament] = scrollY;
    const snap = pointer ? pointer.snapshot() : { x: 240, y: 176 };
    const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
    activeId = hit ? hit.id : '';
    const patch = buildFramePatch(true);
    if (patch) emit(patch);
    return true;
  }

  function confirm() {
    if (!active || !scene || !pointer) return null;
    if (paused) {
      paused = !pointer.start();
      const patch = buildFramePatch(true);
      if (patch) emit(patch);
      return null;
    }
    // Re-sync hit target right before manual confirm in case scrolling shifted the cell under the cursor.
    const snap = pointer.snapshot();
    const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
    if (!hit) return null;
    activeId = hit.id;
    handlePointerClick(hit.id);
    return hit.id;
  }

  function center() {
    if (!pointer || !scene) return;
    pointer.center();
    const snap = pointer.snapshot();
    const hit = hitTestGridScene(scene, snap.x, snap.y, scrollY);
    activeId = hit ? hit.id : '';
    const patch = buildFramePatch(true);
    if (patch) emit(patch);
  }

  function sample(ms, pitch, yaw) {
    if (!active || !pointer || disposed) return false;
    return pointer.sample(ms, pitch, yaw);
  }

  function stop() {
    active = false;
    paused = false;
    stopPointer();
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    active = false;
    paused = false;
    edgeDir = 0;
    lastReadingMs = null;
    if (pointer) {
      try { pointer.destroy(); } catch { /* ignore */ }
      pointer = null;
    }
  }

  return {
    sync: syncWithBooks,
    setTestament,
    toggleTestament,
    scrollBy,
    confirm,
    center,
    sample,
    stop,
    destroy,
    isActive: () => active,
    isPaused: () => paused,
    getTestament: () => testament,
    getScrollY: () => scrollY,
    getScene: () => scene,
    getActiveId: () => activeId,
  };
}
