# Rokid Daily Scripture

English | [简体中文](README.zh-CN.md)

## Purpose

A bilingual (Simplified Chinese `zh-CN` / Japanese `ja`) daily scripture and full Bible reading Agent for Rokid smart glasses, backed by a lightweight Cloudflare Worker service (KV + R2 + D1).

Publication text is converted locally from user-supplied sources and hosted on Cloudflare so the glasses `.aix` package stays small and clean.

## Features

- **Daily Scripture & Commentary**: Opens today's entry by default (configurable fixed timezone, default JST / `UTC+09:00`), with Chinese/Japanese switching both in action menus and via **temple long-press** (`onVoiceWakeup`) directly on daily reading and Bible chapter reading screens (preserving date/scripture/commentary on daily pages, and book/chapter/verse position on Bible pages). You can pass an optional date at launch; the daily menu has no date controls.
- **Recent Reading (最近阅读)** lets you resume the most recently viewed Bible chapter directly from the daily menu. It restores your page or matches your position when the layout or language changes. With no history, **暂无记录** appears and selecting the row keeps the menu open. Back returns to the daily page.
- **Inline Citation Highlight & Jump-to-Verse**: Automatically highlights the first Bible citation on each daily page; powered by `rokid-head-control` (`lr` left-right gyroscope mode) so turning left/right steps to the previous/next citation on the page while ignoring vertical nodding and pausing outside daily reading, with a top-of-menu **跳转原文** action to jump directly to the cited chapter/verse with inline verse highlighting and double-tap return back to the daily page.
- **Full 66-Book Bible Library & Reading History**: Double-tap from daily reading to browse all 66 books in canonical order → chapters → full-chapter reading with inline verse numbers (`[1]`, `[2]`, …), same-book cross-chapter paging, and verse-aligned language switching. A dedicated **历史** entry in the book-list header tracks the last 10 `(edition, book, chapter)` reads (merging duplicates) and automatically resumes at the last viewed page.
- **Bible editions**. Open **译本** in the Bible reading menu to refresh the available editions. Swipe to select, tap to confirm or go back to cancel. Switching keeps the book, chapter and verse. An absent verse opens the chapter start with a notice. Each language remembers its last successful edition for citation jumps. Recent reading and history restore the saved edition and position. Legacy entries follow the current language preference. Memory is session-only if device storage fails.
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

Copy `wrangler.production.example.jsonc` to `wrangler.local.production.jsonc` and configure KV, R2 and D1. For the first daily scripture deployment, run `npm run kv:import:remote`.

**Upgrade a single-edition database**. Back up D1 and test on a copy. Skip the initial import for a populated database. To bootstrap an empty database from legacy files, first run `npm run bible:upload` and `npm run bible:import:remote`. Next run the following commands in order. The new tables preserve the original edition IDs and language defaults. The old tables and R2 shards stay intact.

```powershell
npm run bible:schema:remote
npm run bible:upgrade:remote
```

**Add one edition**. Prepare a separate directory using the [data protocol](DATA_AGENT.md#adding-an-edition) and replace example below with its name. A new database using only the new format needs just `npm run bible:schema:remote` once before the first import. Set `is_default` to true for the first edition of each language and false for additional editions. Validate locally and upload all shards successfully before executing the SQL.

```powershell
npm run bible:prepare-edition -- data/editions/example
npm run bible:upload -- --manifest data/editions/example/upload-manifest.json
npx wrangler d1 execute rokid-bible-library --remote --config wrangler.local.production.jsonc --file data/editions/example/import-v2.sql
```

**Release and rollback**. Check each edition's book, chapter and verse counts and verify that `PRAGMA foreign_key_check` returns no rows. Run `npm run cloud:check` and `npm run cloud:deploy`. Verify old and new URLs before installing the new Agent. Later additions need only a data import and reopening the picker. To roll back the upgrade, restore the previous Worker and AIX with the original tables and shards intact. Older clients omitting `edition` continue to receive the language default.

Worker endpoints:
- `GET /?date=YYYY-MM-DD&lang=ja|zh-CN` — Daily scripture record
- `GET /bible/editions[?lang=zh-CN|ja]` — Published editions and language defaults
- `GET /bible/books?lang=zh-CN|ja[&edition=<id>][&book=<id|name>]` — Book catalog / chapter counts
- `GET /bible/chapter?book=<id|name>&chapter=<n>[&lang=zh-CN|ja][&edition=<id>][&verse=<v>]` — Full chapter JSON
- `GET /bible/read?book=<id|name>&chapter=<n>[&lang=zh-CN|ja][&edition=<id>][&verse=<v>]` — Full chapter HTML reader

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
npm run build
```

Import `dist/rokid-daily-scripture-agent.aix` into Rokid AIUI Studio and sync to your glasses via Hi Rokid.

### Temple input

The Page uses [rokid-temple-control](https://www.npmjs.com/package/rokid-temple-control) for tap, double tap, swipes and long press. The reader keeps its own menu and grid rules. At the catalog root, Backspace goes to the host. A wakeup with no keyword retains the original long-press behavior. Other wake words pass through. Verify physical gesture mappings on glasses.

Run `npm ci` to install the locked development dependencies. Both `npm run build` and its alias `npm run agent:build` run `prebuild`, which syncs the installed temple and head controls before packaging. No sibling checkout is needed. The generated `agent/lib/temple-control.js` stays in Git so tests can run directly.

To upgrade, run `npm install -D rokid-temple-control@latest`, then `npm run temple:sync` and `npm run temple:check`. Review the dependency and runtime changes before committing. The check is read-only and fails if the copy is missing or stale.

### Local Development & Preview

```powershell
# Local Worker (copy wrangler.example.jsonc -> wrangler.local.jsonc first)
npm run kv:import:local
npm run dev

# Local native Ink Web preview (http://127.0.0.1:4174)
npm run agent:preview
```
