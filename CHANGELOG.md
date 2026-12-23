# Changelog

All notable changes to **Media Gallery** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-23

### Added
- Inline screenshot region annotation editor inside the Lightbox (press `A` or click **Annotate**): drag multiple numbered rectangular regions (up to 20 per screenshot), edit notes directly in a floating popover anchored to each box, and view saved note labels on the screenshot.
- Canvas rendering of an annotated overview PNG (with numbered color-coded boxes) plus individual 1:1 cropped region PNGs and exact pixel coordinates.
- Grouped `updateModelContext` pill attachment in conversation/`aux_pane` views (overview + region notes + `media-gallery://annotations/{fileName}` PNG `resource_link`s, with automatic text-only fallback).
- Global sidebar fallback (**Save & copy prompt** + clipboard PNG copy button when `updateModelContext` is unavailable).
- App-only MCP tools `save_annotations`, `get_annotation_stats`, and `clear_annotations` with PNG magic-header validation, server-generated filenames, automatic cleanup (7-day TTL / max 50 files in `${PLUGIN_DATA}/annotations/`), and manual **Clear saved** controls in both the annotation bar and toolbar.
- Dynamic MCP `ResourceTemplate` (`media-gallery://annotations/{fileName}`) serving saved PNGs with strict filename and symlink validation.
- Unit tests covering PNG validation, annotation storage, TTL/count cleanup, and safe resource reads (`tests/annotations.test.ts`).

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
