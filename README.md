# Media Gallery for Google Antigravity

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node.js >= 22.5](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen.svg)
![MCP App](https://img.shields.io/badge/MCP%20App-SEP--1865-6366f1.svg)

A native **Google Antigravity** plugin powered by an **MCP App** UI (`@modelcontextprotocol/ext-apps`) that lets you browse, filter, preview, compare, and attach screenshots and browser recordings captured by Antigravity agents across **all conversations and projects**.

### Quick Install with One Prompt

Paste this prompt into Google Antigravity to install the latest pre-built release automatically (requires **Node.js `>= 22.5`**, no `git` or `npm` needed):

```text
Install the latest Media Gallery plugin release zip from https://github.com/vtstv/media-gallery-for-antigravity/releases/latest into my Google Antigravity plugins directory (~/.gemini/config/plugins/media-gallery) without editing config.json. Verify the SHA-256 checksum listed in the release notes, confirm Node.js >= 22.5 is available, and tell me how to open it.
```

![Media Gallery screenshot](assets/screenshot.jpg)

- **Zero background ports** — runs cleanly over stdio MCP inside the Antigravity App.
- **Native side pane & full-page sidebar** — opens from the side pane **`+`** menu (`aux_pane`) or as a full-page view from the left sidebar (`global`).
- **Theme-synchronized** — automatically follows Antigravity's light and dark themes via host CSS variables.
- **Zero runtime `node_modules`** — installs as two self-contained bundles (`dist/index.html` and `dist/server.mjs`).
- **Read-only on your media** — indexes your local screenshots without modifying or deleting them; optional user-created annotation crops are stored separately in `${PLUGIN_DATA}/annotations/` with automatic cleanup.

## Features

- **Unified Local Indexing** across Antigravity's storage directories:
  - **Artifacts** (`brain/<conversation>/*.png|jpg|jpeg|webp|gif`)
  - **Browser** (`browser_sandbox/` and `browser_evidence/`)
  - **Step Media** (`.system_generated/logs/media/`)
  - **Temp Media** (`.tempmediaStorage/`)
  - **Scratch** (`brain/<conversation>/scratch/`, skipping `node_modules`, `.git`, `.venv`, `venv`, `__pycache__`, `.next`, `dist`, `build`, `target`, `.cache`)
  - **Recordings** (`.webm` / `.mp4` in `brain/` and `browser_recordings/`)
  - **User Uploads** (`.user_uploaded/`) — available as a one-click toggle chip (off by default)
- **Project & Conversation Enrichment** — reads titles and workspace names from `conversation_summaries.db` in read-only mode using Node's built-in `node:sqlite` (gracefully degrades to conversation IDs if unavailable).
- **Search, Facets & Grouping** — debounced text search, project/conversation dropdowns, category chips with live counts, sorting (`newest`, `oldest`, `largest`, `name`), flat vs. conversation-grouped view, and compact/comfortable grid density.
- **Persistent Incremental Caching** — stores a per-conversation folder index (with subdirectory `mtime` fingerprints) in `${PLUGIN_DATA}/index-cache.json` and keeps results warm in memory (5-minute TTL) so restarts and refreshes only rescan new or changed folders.
- **Lazy Preview Loader** — `IntersectionObserver` + concurrency-limited queue (max 4 in-flight requests) + LRU caching on both server and client.
- **Lightbox Viewer** — zoom (`+`/`-`/`0`/scroll wheel), drag-to-pan, keyboard navigation (`ArrowLeft`/`ArrowRight`/`Esc`), inline `.webm`/`.mp4` video playback, copy path, reveal in Explorer/Finder/xdg-open, open externally, open in side pane, and **Attach to Chat** (`updateModelContext`).
- **Inline Region Annotations** — click **Annotate** (or press `A`) on any image in the Lightbox to drag multiple numbered rectangles, write notes in a floating popover anchored directly to each box (`Enter` to collapse, `Esc` to dismiss), and generate an annotated overview PNG plus 1:1 region crops with pixel coordinates. In conversations / `aux_pane`, **Attach to chat** creates a grouped context pill with `media-gallery://annotations/` `resource_link`s; in the global sidebar view, **Save & copy prompt** saves the PNGs and copies the ready-to-paste prompt (plus an optional clipboard image copy button). Temporary files are auto-cleaned after 7 days or 50 files and can be cleared manually anytime.
- **Before / After Comparison** — select any two images to compare **Side by Side** or with a draggable **Split Slider**.

## Requirements

- **Google Antigravity App** (desktop client with MCP Apps support)
- **Git**
- **Node.js `>= 22.5.0`** and **npm** (check with `node -v`; `node:sqlite` is built in on Node 22.5+, and falls back gracefully if unavailable)

## Quick Install

### Windows (PowerShell)

```powershell
git clone https://github.com/vtstv/media-gallery-for-antigravity.git
cd media-gallery-for-antigravity
npm ci
npm run install-plugin
```

### macOS / Linux

```bash
git clone https://github.com/vtstv/media-gallery-for-antigravity.git
cd media-gallery-for-antigravity
npm ci
npm run install-plugin
```

`npm run install-plugin` builds the self-contained UI (`dist/index.html`) and server (`dist/server.mjs`), then copies only the runtime plugin files (no `node_modules`) into Antigravity's plugin directory:

| OS | Install Path |
| --- | --- |
| Windows | `%USERPROFILE%\.gemini\config\plugins\media-gallery` |
| macOS / Linux | `~/.gemini/config/plugins/media-gallery` |

> **No manual `mcp_config.json` editing required.** Antigravity discovers plugins placed under `~/.gemini/config/plugins/` automatically.

### Verify & Open in Antigravity

1. Open **Plugins** (or **Customizations**) in Antigravity and confirm **Media Gallery** is listed and enabled (refresh or restart Antigravity once if the newly added folder does not appear yet).
2. Open the gallery from either:
   - Side pane **`+`** menu → **Media Gallery**
   - Left sidebar → **Media Gallery**
   - Chat prompt: *"Open the Media Gallery to browse all agent screenshots"*

### Updating

```bash
cd media-gallery-for-antigravity
git pull
npm ci
npm run install-plugin
```

The installer overwrites files in place so updates succeed on Windows even while Antigravity is running. Restart the `media-gallery_gallery` server from **MCP Servers** settings (or restart Antigravity) to load the updated server bundle.

### Uninstalling

Uninstall **Media Gallery** from its page under **Plugins** / **Customizations** in Antigravity, or remove the plugin folder directly:

- **Windows (PowerShell):** `Remove-Item -Recurse -Force "$env:USERPROFILE\.gemini\config\plugins\media-gallery"`
- **macOS / Linux:** `rm -rf ~/.gemini/config/plugins/media-gallery`

## Troubleshooting

- **Gallery does not appear after installing:** Open **Plugins** / **Customizations** in Antigravity and refresh or restart the app so the desktop UI cache picks up the new directory.
- **Older `node` version error:** Upgrade Node.js to `>= 22.5.0` (Node 22 LTS or Node 24 LTS recommended). Verify with `node -v`.
- **Slow first scan on large histories:** The initial cold scan indexes every conversation directory under `brain/` and `browser_recordings/`. Subsequent searches, filters, and pagination are served from an in-memory cache (click the refresh icon to re-scan).
- **Large video / image says it exceeds inline preview limit:** Inline previews are capped at **12 MiB** for images and **20 MiB** for videos. Use **Open** or **Reveal** in the lightbox to inspect larger files directly on disk.
- **`ExperimentalWarning: SQLite is an experimental feature` in server logs:** This is a harmless Node.js notice on `stderr` and does not affect stdio JSON-RPC communication.

## MCP Tools

| Tool | Visibility | Description |
| --- | --- | --- |
| `open_gallery` | Model + App | Opens the interactive gallery UI (with optional initial filters). |
| `search_media` | Model + App | Searches and paginates indexed media metadata with live facets. |
| `get_media_stats` | Model + App | Returns counts and total size grouped by category, project, and conversation. |
| `get_media_preview` | App only | Streams a base64 preview for a single validated media item ID. |
| `reveal_in_folder` | App only | Reveals a validated media item in the OS file manager. |
| `open_media_file` | App only | Opens a validated media item in the default OS viewer. |
| `save_annotations` | App only | Validates and saves an annotated overview PNG plus cropped region PNGs into `${PLUGIN_DATA}/annotations/` with automatic TTL/file-count cleanup. |
| `get_annotation_stats` | App only | Runs cleanup and returns the current count and disk usage of saved annotation PNGs. |
| `clear_annotations` | App only | Deletes all temporary annotation PNGs managed by the plugin. |

The server also exposes a dynamic read-only MCP resource template `media-gallery://annotations/{fileName}` (`image/png`) for saved annotations and region crops referenced by `resource_link` pills.

## Configuration

By default the server scans `~/.gemini/antigravity`. You can override this via either:

- Environment variable: `MEDIA_GALLERY_ROOT=/path/to/antigravity`
- CLI flag: `node dist/server.mjs --data-dir=/path/to/antigravity`

The persistent incremental disk cache defaults to `${PLUGIN_DATA}/index-cache.json` via `mcp_config.json` and can be overridden with:

- Environment variable: `MEDIA_GALLERY_CACHE_DIR=/path/to/cache`
- CLI flag: `node dist/server.mjs --cache-dir=/path/to/cache`

For fast UI iteration without rebuilding the server, set `MEDIA_GALLERY_APP_HTML` to your HTML bundle path.

## Security Model

- **Strict path containment & extension allowlist:** Every preview, reveal, and open operation resolves symlinks (`realpathSync`), verifies that the target is a regular file strictly inside `<dataRoot>/brain/` or `<dataRoot>/browser_recordings/`, and enforces a strict raster/video allowlist (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.webm`, `.mp4`). Active formats such as `.svg`, `.html`, and executables are never indexed or opened.
- **No command-shell injection:** External viewers and file managers are launched directly via `spawn` argument arrays without `shell: true` or `cmd.exe`. On Windows, `open_media_file` passes the validated target path through an environment variable to `Start-Process -FilePath $env:AG_MEDIA_TARGET` so shell metacharacters in filenames are never evaluated.
- **Bounded file descriptor reads:** `get_media_preview` opens the target file descriptor, checks `isFile()` and `stat.size` on the open handle, and caps reads at 12 MiB (images) / 20 MiB (videos) to prevent TOCTOU races, FIFO hangs, or memory exhaustion.
- **Input & output validation:** Tool arguments are strictly validated with bounded `zod` schemas (including fixed-format 16-hex-char item IDs). The UI verifies every preview `data:` URI against an explicit raster/video MIME prefix allowlist before rendering.
- **Validated annotation storage & auto-cleanup:** `save_annotations` verifies the `data:image/png;base64,` prefix, base64 syntax, PNG magic bytes (`89 50 4E 47 0D 0A 1A 0A`), and a 10 MiB per-image limit, writing only server-generated filenames inside `${PLUGIN_DATA}/annotations/` with automatic cleanup (7-day TTL, max 50 files). `media-gallery://annotations/{fileName}` enforces the same strict filename pattern and rejects symlinks and traversal attempts.
- **Least privilege:** App-only tools (`get_media_preview`, `reveal_in_folder`, `open_media_file`, `save_annotations`, `get_annotation_stats`, `clear_annotations`) are hidden from the model via `_meta.ui.visibility: ["app"]`. `conversation_summaries.db` is opened read-only using static SQL queries.
- **Isolated UI & zero network access:** The UI runs inside Antigravity's default sandboxed CSP (`default-src 'none'`), makes zero external requests, and stores no browser state.

## Development

```bash
npm run typecheck      # TypeScript strict check
npm test               # Unit tests (Node test runner with synthetic fixtures)
npm run build          # Build dist/index.html and dist/server.mjs
npm run install-plugin # Build and install into Antigravity
npm run package        # Validate manifest and build release/media-gallery-v*.zip
```

### Project Structure

```text
media-gallery-for-antigravity/
├── plugin.json             # Antigravity plugin manifest
├── mcp_config.json         # MCP server launch config (${PLUGIN_ROOT})
├── assets/logo.svg         # Plugin icon
├── scripts/
│   ├── install.mjs         # Cross-platform in-place installer
│   └── package.mjs         # Marketplace validator and release zip builder
├── src/
│   ├── shared/protocol.ts  # Shared types, MIME allowlists, and URI guards
│   ├── server/             # MCP stdio server, scanner, SQLite metadata reader, preview cache
│   └── app/                # Single-file React UI built with Vite + vite-plugin-singlefile
└── tests/                  # Unit tests using synthetic temp fixtures
```

## License

[MIT](LICENSE) — Copyright (c) 2026 Murr
