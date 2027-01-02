# Rokid 每日经文

[English](README.md) | 简体中文

## 项目目的

面向 Rokid 智能眼镜的中日双语（`zh-CN` / `ja`）每日经文与圣经全文阅读 Agent，后端由轻量的 Cloudflare Worker（KV + R2 + D1）提供数据服务。

出版物原文由用户提供的本地源文件转换并托管在 Cloudflare 上，眼镜端 `.aix` 安装包仅包含阅读逻辑与界面，保持轻量。

## 功能说明

- **每日经文与解说**：启动默认展示当天经文（支持配置固定时区，默认 JST / `UTC+09:00`），支持菜单切换中日文，也支持在每日阅读页及圣经章节正文页直接**长按眼镜腿**（`onVoiceWakeup`）一键切换中文/日文（每日页保持日期并同步正文与解说，圣经页保持当前书卷/章/节定位）。可在启动时指定日期，阅读菜单中不提供日期操作。
- **最近阅读** 可从每日经文菜单直接打开最后读过的圣经章节，恢复上次页码。视窗或语言变化时，按原文位置或节号定位。没有历史时显示「暂无记录」，点击后仍停留在菜单。续读时按返回键可回到原来的每日经文页。
- **引用高亮与原文跳转**：每日经文每进入新页自动高亮首处圣经引用；由 `rokid-head-control`（`lr` 仅左右陀螺仪模式）驱动左转头切上一处引用、右转头切下一处引用（自动忽略上下点头，离开每日阅读页或隐藏时释放陀螺仪）；单击打开菜单后，顶部新增 **跳转原文** 按钮，再次点击直达对应章节与目标节并高亮经文，双击返回原每日经文页。
- **66 卷圣经全文阅读与观看历史**：每日经文页双击进入按标准顺序排列的 66 卷书卷列表 → 选章 → 全章阅读，正文行内标注节号（`[1]`、`[2]`…），支持同卷跨章翻页、按真实节号切换中日文；书卷列表顶部提供 **历史** 入口，记录最近 10 条（译本 + 书卷 + 章）阅读历史（同一译本的同书同章自动合并），再次打开自动续跳到上次阅读页码。
- **切换译本** 在圣经阅读菜单中选择「译本」，上下滑动、单击确认，返回键取消。列表每次打开时刷新。按书卷、章和节重新定位，目标节不存在时提示并回到章首。中日文分别记住最近成功打开的译本，引用跳转使用该语言的偏好。「最近阅读」和历史恢复记录中的译本及位置，旧记录使用当前语言的偏好。存储不可用时仅在本次会话记忆。
- **书卷语音模糊搜索**：书卷列表顶部提供显式 **语音搜书** 入口，支持中日文书名、常见简称、卷次编号及保守错字模糊匹配。
- **中日双语并行预取与缓存**：请求每日经文、书卷目录或章节时并行预取另一语言并缓存在内存中，切换语言直接命中缓存，避免重复请求网络。
- **自定义视窗范围与操作菜单**：每日经文与圣经阅读的操作菜单均提供 **视窗设置**（交互式调整显示高度与上下位置，带实时绿色框预览，保存后自动重排分页并持久化）以及底部的 **退出 Agent** 按钮（优先调用 `wx.exitMiniProgram`，失败时回退 `window.close`）。

## 数据生成（Agent 协议）

原始出版物、生成数据（`data/`）、本地配置（`wrangler.local.*`、`agent.config.local.json`）及构建产物（`agent/generated/`、`dist/`）均通过 `.gitignore` 排除在仓库外。

由于不同使用者手头的每日经文或圣经文档格式可能不同（EPUB、SQLite、JSON、HTML、Markdown、TXT 等），本项目将数据生成规范沉淀为一份 **AI Agent 协议文档：[DATA_AGENT.md](DATA_AGENT.md)**：

1. 在本地准备好你自己的日文（`ja`）和/或简体中文（`zh-CN`）每日经文及圣经源文件。
2. 将 **[DATA_AGENT.md](DATA_AGENT.md)** 与你的源文件路径交给任意 AI 编程 Agent，例如直接发送：
   > 请阅读 `DATA_AGENT.md`，根据我位于 `<你的源文件路径>` 的文档生成 `data/kv-bulk.bilingual.json` 和 `data/bible/`，并完成协议中要求的全部校验。
3. AI 会根据你当时的实际文档结构编写转换逻辑，产出完全符合本仓库 Worker 与 Agent 校验标准的目标数据文件（`data/kv-bulk.bilingual.json`、`data/bible/r2/`、`data/bible/upload-manifest.json`、`data/bible/import.sql`），并自动运行本仓库的真实校验器核验通过。

> 如果你的每日经文源文件本身已符合原版 EPUB 结构，也可直接参考或使用 `scripts/` 中保留的参考脚本（`convert_epub.py`、`merge-locales.mjs`）。

## 部署方式

### 环境要求

- **Node.js** 22.12+ 及 npm（`wrangler`、`@yodaos-pkg/aix-cli`、`@yodaos-pkg/ink` 已在 `package.json` 中锁定）
- **Python** 3.11+（可选，仅运行 Python 转换脚本时需要）

```powershell
npm ci
```

### 1. 部署 Cloudflare Worker（KV + R2 + D1）

复制 `wrangler.production.example.jsonc` 为 `wrangler.local.production.jsonc`，配置 KV、R2 和 D1。首次部署每日经文时执行 `npm run kv:import:remote`。

**升级现有单译本库**。先备份 D1，用副本验证迁移。已有数据跳过原始导入。若从空库使用旧格式数据启动，先执行 `npm run bible:upload` 和 `npm run bible:import:remote`。然后依次执行以下命令，新表保留原译本 ID 和默认语言映射，原表和 R2 分片不变。

```powershell
npm run bible:schema:remote
npm run bible:upgrade:remote
```

**单独添加译本**。按 [数据协议](DATA_AGENT.md#adding-an-edition) 准备独立目录，将下方 example 替换为实际目录名。全新多译本库仅需先执行一次 `npm run bible:schema:remote`，每种语言第一套译本设置 `is_default` 为 true。后续译本设为 false。先校验数据，再上传分片，上传全部成功后才执行 SQL。

```powershell
npm run bible:prepare-edition -- data/editions/example
npm run bible:upload -- --manifest data/editions/example/upload-manifest.json
npx wrangler d1 execute rokid-bible-library --remote --config wrangler.local.production.jsonc --file data/editions/example/import-v2.sql
```

**发布与回滚**。核对每个译本的书卷、章节和经节数，并确认 `PRAGMA foreign_key_check` 结果为空。执行 `npm run cloud:check`、`npm run cloud:deploy`，验证新旧链接后再安装新版 Agent。后续添加译本只需导入数据并重开译本列表。升级异常时可回退到原 Worker 和旧版 AIX，保留旧表与旧分片。旧客户端不传 `edition` 时继续读取该语言的默认译本。

Worker 提供的主要接口：
- `GET /?date=YYYY-MM-DD&lang=ja|zh-CN`：获取指定日期的每日经文
- `GET /bible/editions[?lang=zh-CN|ja]`：查询已发布的译本和各语言的默认译本
- `GET /bible/books?lang=zh-CN|ja[&edition=<id>][&book=<编号|书名>]`：获取书卷目录或章数
- `GET /bible/chapter?book=<编号|书名>&chapter=<章>[&lang=zh-CN|ja][&edition=<id>][&verse=<节>]`：获取整章 JSON
- `GET /bible/read?book=<编号|书名>&chapter=<章>[&lang=zh-CN|ja][&edition=<id>][&verse=<节>]`：整章 HTML 阅读页

### 2. 构建并导入 Rokid Agent（`.aix`）

复制 `agent.config.example.json` 为 `agent.config.local.json`，将 `apiUrl` 改为已部署的 Worker HTTPS 地址：

```json
{
  "mode": "api",
  "apiUrl": "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev",
  "dateOverride": "",
  "defaultLanguage": "ja",
  "utcOffsetMinutes": 540,
  "timeZoneLabel": "JST",
  "requestTimeoutMs": 10000
}
```

运行测试并打包 Agent（自动生成 `agent/generated/` 与 `dist/rokid-daily-scripture-agent.aix`）：

```powershell
npm test
npm run build
```

将生成的 `dist/rokid-daily-scripture-agent.aix` 导入 Rokid AIUI Studio，并通过 Hi Rokid 同步至眼镜。

### 镜腿输入

Page 使用 [rokid-temple-control](https://www.npmjs.com/package/rokid-temple-control) 处理单击、双击、滑动和长按。菜单和网格操作仍由阅读器决定。书卷根目录的 Backspace 交给宿主。无关键词的唤醒事件沿用原来的长按行为，其他唤醒词放行。物理手势映射需在眼镜上确认。

运行 `npm ci` 安装锁文件指定的开发依赖。`npm run build` 和它的别名 `npm run agent:build` 都会通过 `prebuild` 在打包前自动同步已安装的镜腿和头控工具包，无需同级源码仓库。生成的 `agent/lib/temple-control.js` 仍随项目提交，方便直接运行测试。

升级时执行 `npm install -D rokid-temple-control@latest`，再依次执行 `npm run temple:sync` 和 `npm run temple:check`。提交前核对依赖和运行时文件的差异。检查命令只读，文件缺失或版本不一致时会报错。

### 本地调试与预览

```powershell
# 启动本地 Worker（需先复制 wrangler.example.jsonc 为 wrangler.local.jsonc）
npm run kv:import:local
npm run dev

# 启动本地原生 Ink 网页预览（http://127.0.0.1:4174）
npm run agent:preview
```
