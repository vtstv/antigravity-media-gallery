# Changelog

All notable changes to **Media Gallery** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-23

### Added
- Native MCP App plugin for Google Antigravity (`aux_pane` and `global` sidebar entrypoints).
- Local media scanner covering `brain/` (`artifact`, `browser_screenshot`, `step_media`, `temp_media`, `scratch`, `user_uploaded`, `recording`) and `browser_recordings/`.
- Persistent incremental disk cache (`${PLUGIN_DATA}/index-cache.json`) tracking per-directory `mtime` fingerprints with atomic writes and validation on hydration, plus a 5-minute in-memory TTL.
- Read-only `conversation_summaries.db` integration using built-in `node:sqlite` for project names and conversation titles.
- Responsive React UI with host theme synchronization, search, project/conversation filters, category chips, sorting, conversation grouping, and compact grid toggle.
- Concurrency-limited lazy preview loader with server- and client-side LRU caching.
- Lightbox viewer with zoom/pan, keyboard navigation, inline video playback, copy path, reveal in folder, open externally, side pane launch, and attach-to-chat context.
- Before/after comparison modal supporting side-by-side and interactive split-slider modes.
- Strict path-traversal protection and unit tests with synthetic fixtures.
- Cross-platform `npm run install-plugin` script and GitHub Actions CI workflow.
- Marketplace-compliant `plugin.json` (`media-gallery`, official `$schema`) and `npm run package` validator/bundler generating `release/media-gallery-v1.0.0.zip`.
