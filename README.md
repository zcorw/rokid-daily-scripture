# Rokid Daily Scripture

English | [简体中文](README.zh-CN.md)

## Purpose

A bilingual (Simplified Chinese `zh-CN` / Japanese `ja`) daily scripture and full Bible reading Agent for Rokid smart glasses, backed by a lightweight Cloudflare Worker service (KV + R2 + D1).

Publication text is converted locally from user-supplied sources and hosted on Cloudflare so the glasses `.aix` package stays small and clean.

## Features

- **Daily Scripture & Commentary**: Opens today's entry by default (configurable fixed timezone, default JST / `UTC+09:00`), with Chinese and Japanese language switching. You can pass an optional date at launch. The daily menu has no date controls.
- **Recent Reading (最近阅读)** lets you resume the most recently viewed Bible chapter directly from the daily menu. It restores your page or matches your position when the layout or language changes. With no history, **暂无记录** appears and selecting the row keeps the menu open. Back returns to the daily page.
- **Inline Citation Highlight & Jump-to-Verse**: Automatically highlights the first Bible citation on each daily page; supports head gestures (`shake` / `nod`) to cycle citations on the page, a top-of-menu **跳转原文** action to jump directly to the cited chapter/verse with inline verse highlighting, and double-tap return back to the daily page.
- **Full 66-Book Bible Library & Reading History**: Double-tap from daily reading to browse all 66 books in canonical order → chapters → full-chapter reading with inline verse numbers (`[1]`, `[2]`, …), same-book cross-chapter paging, and verse-aligned language switching. A dedicated **历史** entry in the book-list header tracks the last 10 `(book, chapter)` reads (merging duplicates) and automatically resumes at the last viewed page.
- **Voice Fuzzy Book Search**: Explicit **语音搜书** trigger in the book-list header supporting Chinese/Japanese book names, common abbreviations, numbered volumes, and conservative fuzzy matching.
- **Bilingual Prefetch & Caching**: Fetches both `zh-CN` and `ja` in parallel and caches recent dates, catalogs, and chapters in memory so switching languages avoids redundant network requests.
- **Customizable Viewport & Action Menus**: Both action menus include **视窗设置** (interactively adjust reading height and vertical position with a live green preview frame, automatic repagination, and persistence) plus a bottom **退出 Agent** button (`wx.exitMiniProgram` with `window.close` fallback).

## Data Generation (Agent Protocol)

Source publications, generated datasets (`data/`), local configs (`wrangler.local.*`, `agent.config.local.json`), and build artifacts (`agent/generated/`, `dist/`) are excluded from this repository via `.gitignore`.

Because users may hold daily-scripture or Bible documents in different formats (EPUB, SQLite, JSON, HTML, Markdown, TXT, etc.), data conversion is specified as an **AI Agent Protocol** in **[DATA_AGENT.md](DATA_AGENT.md)**:

1. Prepare your own Japanese (`ja`) and/or Simplified Chinese (`zh-CN`) daily-scripture and Bible source files locally.
2. Hand **[DATA_AGENT.md](DATA_AGENT.md)** and your source file paths to an AI coding agent with a prompt such as:
   > Read `DATA_AGENT.md` and generate `data/kv-bulk.bilingual.json` and `data/bible/` from my source files at `<your-source-path>`, then run all required validation checks.
3. The agent will inspect your source format, generate the exact target structures (`data/kv-bulk.bilingual.json`, `data/bible/r2/`, `data/bible/upload-manifest.json`, `data/bible/import.sql`), and validate them against this repository's real Worker/Agent validators.

> Reference scripts for the original daily-scripture EPUB format (`scripts/convert_epub.py`, `scripts/merge-locales.mjs`) are also kept in `scripts/` if your inputs already match that format.

## Deployment

### Prerequisites

- **Node.js** 22.12+ and npm (`wrangler`, `@yodaos-pkg/aix-cli`, and `@yodaos-pkg/ink` are pinned in `package.json`)
- **Python** 3.11+ (optional, if running Python conversion scripts)

```powershell
npm ci
```

### 1. Deploy Cloudflare Worker (KV + R2 + D1)

Copy `wrangler.production.example.jsonc` to `wrangler.local.production.jsonc` and fill in your Cloudflare KV (`SCRIPTURE_KV`), R2 (`BIBLE_BUCKET`), and D1 (`BIBLE_DB`) bindings, then upload the generated data and deploy:

```powershell
# Import daily scripture KV data
npm run kv:import:remote

# Upload Bible shards to R2 and import index into D1
npm run bible:upload
npm run bible:import:remote

# Deploy Worker
npm run cloud:deploy
```

Worker endpoints:
- `GET /?date=YYYY-MM-DD&lang=ja|zh-CN` — Daily scripture record
- `GET /bible/books?lang=zh-CN|ja[&book=<id|name>]` — Book catalog / chapter counts
- `GET /bible/chapter?book=<id|name>&chapter=<n>[&lang=zh-CN|ja][&verse=<v>]` — Full chapter JSON
- `GET /bible/read?book=<id|name>&chapter=<n>[&lang=zh-CN|ja][&verse=<v>]` — Full chapter HTML reader

### 2. Build & Import Rokid Agent (`.aix`)

Copy `agent.config.example.json` to `agent.config.local.json` and set `apiUrl` to your deployed Worker HTTPS URL:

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

Run tests and package the Agent (automatically generates `agent/generated/` and `dist/rokid-daily-scripture-agent.aix`):

```powershell
npm test
npm run agent:build
```

Import `dist/rokid-daily-scripture-agent.aix` into Rokid AIUI Studio and sync to your glasses via Hi Rokid.

### Local Development & Preview

```powershell
# Local Worker (copy wrangler.example.jsonc -> wrangler.local.jsonc first)
npm run kv:import:local
npm run dev

# Local native Ink Web preview (http://127.0.0.1:4174)
npm run agent:preview
```
