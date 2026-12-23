/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  ALL_CATEGORIES,
  ANNOTATION_NOTE_MAX_LENGTH,
  ANNOTATION_RESOURCE_SCHEME,
  APP_RESOURCE_URI,
  MAX_ANNOTATION_IMAGE_BYTES,
  MAX_ANNOTATION_REGIONS,
  MAX_IMAGE_PREVIEW_BYTES,
  MAX_VIDEO_PREVIEW_BYTES,
  type MediaCategory,
  type MediaPreviewResponse,
} from '../shared/protocol.ts';
import { AnnotationStore, resolveAnnotationsDir } from './annotations.ts';
import { openWithDefaultApp, revealInFileManager } from './open-folder.ts';
import { isAllowedMediaPath, resolveCacheDir, resolveDataRoot } from './paths.ts';
import { PreviewCache } from './preview-cache.ts';
import { MediaScanner } from './scanner.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = resolveDataRoot();
const cacheDir = resolveCacheDir();
const scanner = new MediaScanner(dataRoot, { cacheDir });
const previewCache = new PreviewCache();
const annotationStore = new AnnotationStore(resolveAnnotationsDir(cacheDir));
const MAX_PNG_DATA_URI_LEN = Math.ceil((MAX_ANNOTATION_IMAGE_BYTES * 4) / 3) + 64;

const categoryEnum = z.enum(ALL_CATEGORIES as [MediaCategory, ...MediaCategory[]]);
const sortEnum = z.enum(['newest', 'oldest', 'largest', 'name']);
const kindEnum = z.enum(['all', 'image', 'video']);
const itemIdSchema = z.string().regex(/^[a-f0-9]{16}$/, 'Invalid media item ID format.');

async function readBoundedRegularFile(
  filePath: string,
  maxBytes: number,
): Promise<{ status: 'ok'; buffer: Buffer } | { status: 'too_large'; sizeBytes: number } | { status: 'not_regular' }> {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      return { status: 'not_regular' };
    }
    if (stat.size > maxBytes) {
      return { status: 'too_large', sizeBytes: stat.size };
    }
    const buffer = Buffer.alloc(stat.size);
    let bytesRead = 0;
    while (bytesRead < stat.size) {
      const chunk = await handle.read(buffer, bytesRead, stat.size - bytesRead, bytesRead);
      if (chunk.bytesRead === 0) break;
      bytesRead += chunk.bytesRead;
    }
    return { status: 'ok', buffer: bytesRead === stat.size ? buffer : buffer.subarray(0, bytesRead) };
  } finally {
    await handle.close();
  }
}

async function isRegularAllowedFile(filePath: string): Promise<boolean> {
  if (!isAllowedMediaPath(filePath, dataRoot)) return false;
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function loadAppHtml(): string {
  const candidates = [
    process.env.MEDIA_GALLERY_APP_HTML,
    path.join(__dirname, 'index.html'),
    path.resolve(__dirname, '..', '..', 'dist', 'index.html'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }

  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Media Gallery</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;">
    <h2>Media Gallery UI bundle not found</h2>
    <p>Run <code>npm run build</code> to generate <code>dist/index.html</code>.</p>
  </body>
</html>`;
}

const server = new McpServer({
  name: 'media-gallery',
  version: '1.1.0',
});

// UI Resource (single self-contained HTML bundle)
server.registerResource(
  'media-gallery-app',
  APP_RESOURCE_URI,
  {
    title: 'Media Gallery UI',
    description: 'Interactive gallery UI for Antigravity screenshots and browser recordings.',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'text/html;profile=mcp-app',
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }),
);

// Dynamic PNG resources for saved screenshot annotations & region crops (referenced via resource_link pills).
server.registerResource(
  'media-gallery-annotation',
  new ResourceTemplate(`${ANNOTATION_RESOURCE_SCHEME}{fileName}`, { list: undefined }),
  {
    title: 'Saved Annotation Image',
    description: 'Annotated screenshot overview or cropped region PNG saved by Media Gallery.',
    mimeType: 'image/png',
  },
  async (uri, variables) => {
    const rawName = Array.isArray(variables.fileName) ? variables.fileName[0] : variables.fileName;
    const file = rawName ? annotationStore.readManagedFile(rawName) : null;
    if (!file) {
      throw new Error('Annotation image not found or expired.');
    }
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: file.mimeType,
          blob: file.buffer.toString('base64'),
        },
      ],
    };
  },
);

// Primary entrypoint tool (inline + aux_pane + global sidebar)
server.registerTool(
  'open_gallery',
  {
    title: 'Media Gallery',
    description:
      'Open the interactive Media Gallery to browse, filter, preview, compare, and attach screenshots and browser recordings captured by Antigravity agents across all conversations and projects.',
    inputSchema: {
      query: z.string().max(500).optional().describe('Optional search text to filter by filename, conversation title, or project.'),
      project: z.string().max(256).optional().describe('Optional project name filter.'),
      conversationId: z.string().max(256).optional().describe('Optional conversation ID filter.'),
      categories: z.array(categoryEnum).max(ALL_CATEGORIES.length).optional().describe('Optional media categories to include.'),
      sort: sortEnum.optional().describe('Sort order: newest, oldest, largest, or name.'),
      refresh: z.boolean().optional().describe('Force a fresh scan of local media directories.'),
    },
    _meta: {
      ui: { resourceUri: APP_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Media Gallery', hideFloatingComposer: true },
          { type: 'global', title: 'Media Gallery' },
        ],
      },
    },
  },
  async (args) => {
    if (args.refresh) {
      previewCache.clear();
    }
    const result = await scanner.search({
      query: args.query,
      project: args.project,
      conversationId: args.conversationId,
      categories: args.categories,
      sort: args.sort,
      offset: 0,
      limit: 60,
      refresh: args.refresh,
    });

    const summaryText =
      `Media Gallery loaded ${result.total} matching item(s) (${result.stats.totalItems} total, ` +
      `${formatBytes(result.stats.totalBytes)} across ${result.stats.totalConversations} conversation(s) ` +
      `and ${result.stats.totalProjects} project(s)).`;

    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: result as unknown as Record<string, unknown>,
    };
  },
);

// Search tool (usable by both model and UI)
server.registerTool(
  'search_media',
  {
    title: 'Search Media',
    description:
      'Search and filter local Antigravity screenshots, artifacts, and browser recordings by query, project, conversation, category, or media kind.',
    inputSchema: {
      query: z.string().max(500).optional().describe('Search text across file name, conversation title, project name, and path.'),
      categories: z.array(categoryEnum).max(ALL_CATEGORIES.length).optional().describe('Media categories to include.'),
      project: z.string().max(256).optional().describe('Filter to a specific project name (or "all").'),
      conversationId: z.string().max(256).optional().describe('Filter to a specific conversation ID (or "all").'),
      kind: kindEnum.optional().describe('Media kind: all, image, or video.'),
      sort: sortEnum.optional().describe('Sort mode: newest, oldest, largest, or name.'),
      offset: z.number().int().min(0).optional().describe('Pagination offset.'),
      limit: z.number().int().min(1).max(200).optional().describe('Page size (1–200).'),
      refresh: z.boolean().optional().describe('Force re-scanning the disk cache.'),
    },
  },
  async (args) => {
    if (args.refresh) {
      previewCache.clear();
    }
    const result = await scanner.search(args);
    const previewLines = result.items.slice(0, 10).map(
      (item) => `- [${item.category}] ${item.fileName} (${item.projectName} · ${item.conversationTitle}) — ${item.filePath}`,
    );
    const text =
      result.total === 0
        ? 'No media items matched the given filters.'
        : `Found ${result.total} matching media item(s) (showing ${result.items.length} starting at ${result.offset}):\n${previewLines.join('\n')}`;

    return {
      content: [{ type: 'text', text }],
      structuredContent: result as unknown as Record<string, unknown>,
    };
  },
);

// Stats tool (usable by both model and UI)
server.registerTool(
  'get_media_stats',
  {
    title: 'Get Media Stats',
    description:
      'Return summary statistics of all screenshots, artifacts, uploads, and browser recordings stored locally by Antigravity.',
    inputSchema: {
      refresh: z.boolean().optional().describe('Force a fresh scan.'),
    },
  },
  async (args) => {
    const snap = await scanner.ensureSnapshot(Boolean(args.refresh));
    const s = snap.stats;
    const text = [
      `Total media items: ${s.totalItems} (${formatBytes(s.totalBytes)})`,
      `Conversations with media: ${s.totalConversations}`,
      `Projects: ${s.totalProjects}`,
      `Artifacts: ${s.byCategory.artifact}`,
      `Browser screenshots: ${s.byCategory.browser_screenshot}`,
      `Step media: ${s.byCategory.step_media}`,
      `Temp media: ${s.byCategory.temp_media}`,
      `Scratch images: ${s.byCategory.scratch}`,
      `User uploads: ${s.byCategory.user_uploaded}`,
      `Recordings: ${s.byCategory.recording}`,
      `Scan time: ${s.scanDurationMs} ms (folder cache: ${snap.cacheInfo.cacheHits} hit / ${snap.cacheInfo.cacheMisses} miss, disk cache: ${snap.cacheInfo.usedDiskCache ? 'loaded' : 'cold'})`,
    ].join('\n');

    return {
      content: [{ type: 'text', text }],
      structuredContent: s as unknown as Record<string, unknown>,
    };
  },
);

// App-only preview loader (never exposed to the model)
server.registerTool(
  'get_media_preview',
  {
    title: 'Load Media Preview',
    description: 'Load a base64 data URI preview for a single media item by ID.',
    inputSchema: {
      id: itemIdSchema.describe('Media item ID.'),
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  async ({ id }) => {
    const cached = previewCache.get(id);
    if (cached) {
      return {
        content: [{ type: 'text', text: cached.tooLarge ? 'Preview too large' : 'Preview loaded (cached)' }],
        structuredContent: cached as unknown as Record<string, unknown>,
      };
    }

    const item = await scanner.getItemById(id);
    if (!item) {
      const payload: MediaPreviewResponse = {
        id,
        mimeType: 'application/octet-stream',
        kind: 'image',
        sizeBytes: 0,
        maxAllowedBytes: MAX_IMAGE_PREVIEW_BYTES,
        error: 'Media item not found. Try refreshing the gallery.',
      };
      return {
        content: [{ type: 'text', text: payload.error ?? 'Not found' }],
        structuredContent: payload as unknown as Record<string, unknown>,
        isError: true,
      };
    }

    if (!isAllowedMediaPath(item.filePath, dataRoot)) {
      const payload: MediaPreviewResponse = {
        id,
        mimeType: item.mimeType,
        kind: item.kind,
        sizeBytes: item.sizeBytes,
        maxAllowedBytes: MAX_IMAGE_PREVIEW_BYTES,
        error: 'Access denied: file is outside the allowed Antigravity media directories.',
      };
      return {
        content: [{ type: 'text', text: payload.error ?? 'Access denied' }],
        structuredContent: payload as unknown as Record<string, unknown>,
        isError: true,
      };
    }

    const maxAllowedBytes = item.kind === 'video' ? MAX_VIDEO_PREVIEW_BYTES : MAX_IMAGE_PREVIEW_BYTES;
    if (item.sizeBytes > maxAllowedBytes) {
      const payload: MediaPreviewResponse = {
        id,
        mimeType: item.mimeType,
        kind: item.kind,
        sizeBytes: item.sizeBytes,
        tooLarge: true,
        maxAllowedBytes,
      };
      return {
        content: [{ type: 'text', text: `File exceeds inline preview limit (${formatBytes(maxAllowedBytes)}).` }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }

    try {
      const result = await readBoundedRegularFile(item.filePath, maxAllowedBytes);
      if (result.status === 'not_regular') {
        const payload: MediaPreviewResponse = {
          id,
          mimeType: item.mimeType,
          kind: item.kind,
          sizeBytes: item.sizeBytes,
          maxAllowedBytes,
          error: 'Target is not a regular file.',
        };
        return {
          content: [{ type: 'text', text: payload.error ?? 'Not a regular file' }],
          structuredContent: payload as unknown as Record<string, unknown>,
          isError: true,
        };
      }
      if (result.status === 'too_large') {
        const payload: MediaPreviewResponse = {
          id,
          mimeType: item.mimeType,
          kind: item.kind,
          sizeBytes: result.sizeBytes,
          tooLarge: true,
          maxAllowedBytes,
        };
        return {
          content: [{ type: 'text', text: `File exceeds inline preview limit (${formatBytes(maxAllowedBytes)}).` }],
          structuredContent: payload as unknown as Record<string, unknown>,
        };
      }

      const buf = result.buffer;
      const payload: MediaPreviewResponse = {
        id,
        mimeType: item.mimeType,
        kind: item.kind,
        sizeBytes: buf.length,
        dataUri: `data:${item.mimeType};base64,${buf.toString('base64')}`,
        maxAllowedBytes,
      };
      previewCache.set(id, payload);
      return {
        content: [{ type: 'text', text: `Loaded preview (${formatBytes(buf.length)})` }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    } catch {
      const payload: MediaPreviewResponse = {
        id,
        mimeType: item.mimeType,
        kind: item.kind,
        sizeBytes: item.sizeBytes,
        maxAllowedBytes,
        error: 'Failed to read media file.',
      };
      return {
        content: [{ type: 'text', text: payload.error ?? 'Failed to read media file.' }],
        structuredContent: payload as unknown as Record<string, unknown>,
        isError: true,
      };
    }
  },
);

// App-only OS file manager reveal
server.registerTool(
  'reveal_in_folder',
  {
    title: 'Reveal in Folder',
    description: 'Reveal a media file in the operating system file manager.',
    inputSchema: {
      id: itemIdSchema.describe('Media item ID.'),
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  async ({ id }) => {
    const item = await scanner.getItemById(id);
    if (!item || !(await isRegularAllowedFile(item.filePath))) {
      return {
        content: [{ type: 'text', text: 'File not found or outside allowed media roots.' }],
        isError: true,
      };
    }
    await revealInFileManager(item.filePath);
    return {
      content: [{ type: 'text', text: `Revealed ${item.fileName}` }],
      structuredContent: { ok: true, filePath: item.filePath },
    };
  },
);

// App-only open with default OS viewer
server.registerTool(
  'open_media_file',
  {
    title: 'Open Media File',
    description: 'Open a media file in the default OS application.',
    inputSchema: {
      id: itemIdSchema.describe('Media item ID.'),
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  async ({ id }) => {
    const item = await scanner.getItemById(id);
    if (!item || !(await isRegularAllowedFile(item.filePath))) {
      return {
        content: [{ type: 'text', text: 'File not found or outside allowed media roots.' }],
        isError: true,
      };
    }
    await openWithDefaultApp(item.filePath);
    return {
      content: [{ type: 'text', text: `Opened ${item.fileName}` }],
      structuredContent: { ok: true, filePath: item.filePath },
    };
  },
);

// App-only: save annotated overview PNG + per-region crop PNGs with auto-cleanup
server.registerTool(
  'save_annotations',
  {
    title: 'Save Region Annotations',
    description:
      'Save an annotated screenshot overview and cropped region PNGs into the plugin annotations directory with automatic TTL and file-count cleanup.',
    inputSchema: {
      sourceId: itemIdSchema.describe('Source media item ID.'),
      annotatedImageDataUri: z
        .string()
        .max(MAX_PNG_DATA_URI_LEN)
        .describe('PNG base64 data URI of the full screenshot with numbered boxes drawn.'),
      regions: z
        .array(
          z.object({
            index: z.number().int().min(1).max(MAX_ANNOTATION_REGIONS),
            x: z.number().int().min(0).max(50000),
            y: z.number().int().min(0).max(50000),
            width: z.number().int().min(1).max(50000),
            height: z.number().int().min(1).max(50000),
            note: z.string().max(ANNOTATION_NOTE_MAX_LENGTH),
            cropDataUri: z.string().max(MAX_PNG_DATA_URI_LEN),
          }),
        )
        .min(1)
        .max(MAX_ANNOTATION_REGIONS),
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  async ({ sourceId, annotatedImageDataUri, regions }) => {
    const item = await scanner.getItemById(sourceId);
    if (!item || item.kind !== 'image' || !(await isRegularAllowedFile(item.filePath))) {
      return {
        content: [{ type: 'text', text: 'Source image not found or outside allowed media roots.' }],
        isError: true,
      };
    }

    try {
      const saved = annotationStore.saveSession(annotatedImageDataUri, regions);
      return {
        content: [
          {
            type: 'text',
            text: `Saved annotated overview and ${saved.regions.length} region crop(s).`,
          },
        ],
        structuredContent: saved as unknown as Record<string, unknown>,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save annotation images.';
      return {
        content: [{ type: 'text', text: message }],
        isError: true,
      };
    }
  },
);

// App-only: inspect saved annotation cache usage (also triggers TTL/limit cleanup)
server.registerTool(
  'get_annotation_stats',
  {
    title: 'Get Annotation Storage Stats',
    description: 'Clean up expired annotation files and return current saved file count and disk usage.',
    inputSchema: {},
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  async () => {
    const stats = annotationStore.getStats();
    return {
      content: [
        {
          type: 'text',
          text: `Saved annotation files: ${stats.fileCount}/${stats.maxFiles} (${formatBytes(stats.totalBytes)})`,
        },
      ],
      structuredContent: stats as unknown as Record<string, unknown>,
    };
  },
);

// App-only: delete all saved annotation files managed by this plugin
server.registerTool(
  'clear_annotations',
  {
    title: 'Clear Saved Annotations',
    description: 'Delete all temporary annotated screenshots and region crops saved by Media Gallery.',
    inputSchema: {},
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  async () => {
    const res = annotationStore.clearAll();
    return {
      content: [{ type: 'text', text: `Deleted ${res.deletedCount} saved annotation file(s).` }],
      structuredContent: res as unknown as Record<string, unknown>,
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
