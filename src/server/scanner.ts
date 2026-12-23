/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/antigravity-media-gallery
 * SPDX-License-Identifier: MIT
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_CATEGORIES,
  ALLOWED_IMAGE_MIME,
  ALLOWED_VIDEO_MIME,
  DEFAULT_CATEGORIES,
  type ConversationFacet,
  type MediaCategory,
  type MediaFacets,
  type MediaItem,
  type MediaKind,
  type MediaStats,
  type ProjectFacet,
  type SearchMediaRequest,
  type SearchMediaResponse,
  type SortMode,
} from '../shared/protocol.ts';
import { loadConversationMetadata, type ConversationMeta } from './metadata.ts';
import { toFileUri } from './paths.ts';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  'dist',
  'build',
  'target',
  '.cache',
]);

const MAX_SCAN_DEPTH = 5;
const DEFAULT_CACHE_TTL_MS = 30_000;

function getMediaInfo(fileName: string): { ext: string; mimeType: string; kind: MediaKind } | null {
  const ext = path.extname(fileName).toLowerCase();
  if (ext in ALLOWED_IMAGE_MIME) {
    return { ext, mimeType: ALLOWED_IMAGE_MIME[ext], kind: 'image' };
  }
  if (ext in ALLOWED_VIDEO_MIME) {
    return { ext, mimeType: ALLOWED_VIDEO_MIME[ext], kind: 'video' };
  }
  return null;
}

export function classifyBrainMedia(relativeToConversation: string, kind: MediaKind): MediaCategory {
  if (kind === 'video') {
    return 'recording';
  }
  const normalized = relativeToConversation.replace(/\\/g, '/');
  const firstSlash = normalized.indexOf('/');
  if (firstSlash === -1) {
    return 'artifact';
  }
  const topDir = normalized.slice(0, firstSlash);
  switch (topDir) {
    case 'browser_sandbox':
    case 'browser_evidence':
      return 'browser_screenshot';
    case '.system_generated':
      return 'step_media';
    case '.tempmediaStorage':
      return 'temp_media';
    case 'scratch':
      return 'scratch';
    case '.user_uploaded':
      return 'user_uploaded';
    default:
      return 'artifact';
  }
}

function makeItemId(relativePath: string): string {
  return crypto.createHash('sha1').update(relativePath.replace(/\\/g, '/')).digest('hex').slice(0, 16);
}

function createEmptyCategoryCounts(): Record<MediaCategory, number> {
  return {
    artifact: 0,
    browser_screenshot: 0,
    step_media: 0,
    temp_media: 0,
    scratch: 0,
    user_uploaded: 0,
    recording: 0,
  };
}

function walkConversationDir(
  dir: string,
  convDir: string,
  depth: number,
  out: Array<{ fullPath: string; relToConv: string; fileName: string }>,
): void {
  if (depth > MAX_SCAN_DEPTH) return;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkConversationDir(fullPath, convDir, depth + 1, out);
    } else if (entry.isFile()) {
      if (!getMediaInfo(entry.name)) continue;
      out.push({
        fullPath,
        relToConv: path.relative(convDir, fullPath),
        fileName: entry.name,
      });
    }
  }
}

function buildConversationLabel(convId: string, meta?: ConversationMeta): string {
  if (meta?.title) return meta.title;
  return `Conversation ${convId.slice(0, 8)}`;
}

export interface ScanSnapshot {
  items: MediaItem[];
  byId: Map<string, MediaItem>;
  stats: MediaStats;
}

export class MediaScanner {
  private readonly dataRoot: string;
  private readonly cacheTtlMs: number;
  private snapshot: ScanSnapshot | null = null;
  private scanningPromise: Promise<ScanSnapshot> | null = null;

  constructor(dataRoot: string, cacheTtlMs: number = DEFAULT_CACHE_TTL_MS) {
    this.dataRoot = path.resolve(dataRoot);
    this.cacheTtlMs = cacheTtlMs;
  }

  getDataRoot(): string {
    return this.dataRoot;
  }

  async ensureSnapshot(forceRefresh = false): Promise<ScanSnapshot> {
    const now = Date.now();
    if (!forceRefresh && this.snapshot && now - this.snapshot.stats.scannedAt < this.cacheTtlMs) {
      return this.snapshot;
    }

    if (this.scanningPromise) {
      return this.scanningPromise;
    }

    this.scanningPromise = this.scan().finally(() => {
      this.scanningPromise = null;
    });

    this.snapshot = await this.scanningPromise;
    return this.snapshot;
  }

  async getItemById(id: string): Promise<MediaItem | undefined> {
    const snap = await this.ensureSnapshot(false);
    return snap.byId.get(id);
  }

  private async scan(): Promise<ScanSnapshot> {
    const startedAt = Date.now();
    const metadata = await loadConversationMetadata(this.dataRoot);
    const items: MediaItem[] = [];
    const byId = new Map<string, MediaItem>();
    const byCategory = createEmptyCategoryCounts();
    const conversationsSeen = new Set<string>();
    const projectsSeen = new Set<string>();
    let totalBytes = 0;

    // 1. Scan brain/<conversationId>/
    const brainRoot = path.join(this.dataRoot, 'brain');
    if (fs.existsSync(brainRoot)) {
      let convEntries: fs.Dirent[] = [];
      try {
        convEntries = fs.readdirSync(brainRoot, { withFileTypes: true });
      } catch {
        convEntries = [];
      }

      for (const convEntry of convEntries) {
        if (!convEntry.isDirectory()) continue;
        const convId = convEntry.name;
        const convDir = path.join(brainRoot, convId);
        const found: Array<{ fullPath: string; relToConv: string; fileName: string }> = [];
        walkConversationDir(convDir, convDir, 0, found);

        const meta = metadata.get(convId);
        const conversationTitle = buildConversationLabel(convId, meta);
        const projectName = meta?.projectName || 'Unassigned';
        const projectId = meta?.projectId || '';
        const isSubagent = meta?.isSubagent ?? false;

        for (const f of found) {
          const info = getMediaInfo(f.fileName);
          if (!info) continue;

          let stat: fs.Stats;
          try {
            stat = fs.statSync(f.fullPath);
          } catch {
            continue;
          }
          if (!stat.isFile() || stat.size === 0) continue;

          const relativePath = path.relative(this.dataRoot, f.fullPath).replace(/\\/g, '/');
          const id = makeItemId(relativePath);
          const category = classifyBrainMedia(f.relToConv, info.kind);

          const item: MediaItem = {
            id,
            fileName: f.fileName,
            filePath: f.fullPath,
            relativePath,
            fileUri: toFileUri(f.fullPath),
            ext: info.ext,
            mimeType: info.mimeType,
            kind: info.kind,
            category,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
            conversationId: convId,
            conversationTitle,
            projectName,
            projectId,
            isSubagent,
          };

          items.push(item);
          byId.set(id, item);
          byCategory[category] += 1;
          totalBytes += stat.size;
          conversationsSeen.add(convId);
          projectsSeen.add(projectName);
        }
      }
    }

    // 2. Scan browser_recordings/<conversationId>/
    const recRoot = path.join(this.dataRoot, 'browser_recordings');
    if (fs.existsSync(recRoot)) {
      let recEntries: fs.Dirent[] = [];
      try {
        recEntries = fs.readdirSync(recRoot, { withFileTypes: true });
      } catch {
        recEntries = [];
      }

      for (const recEntry of recEntries) {
        if (!recEntry.isDirectory()) continue;
        const convId = recEntry.name;
        const convDir = path.join(recRoot, convId);
        const found: Array<{ fullPath: string; relToConv: string; fileName: string }> = [];
        walkConversationDir(convDir, convDir, 0, found);

        const meta = metadata.get(convId);
        const conversationTitle = buildConversationLabel(convId, meta);
        const projectName = meta?.projectName || 'Unassigned';
        const projectId = meta?.projectId || '';
        const isSubagent = meta?.isSubagent ?? false;

        for (const f of found) {
          const info = getMediaInfo(f.fileName);
          if (!info) continue;

          let stat: fs.Stats;
          try {
            stat = fs.statSync(f.fullPath);
          } catch {
            continue;
          }
          if (!stat.isFile() || stat.size === 0) continue;

          const relativePath = path.relative(this.dataRoot, f.fullPath).replace(/\\/g, '/');
          const id = makeItemId(relativePath);
          const category: MediaCategory = info.kind === 'video' ? 'recording' : 'browser_screenshot';

          const item: MediaItem = {
            id,
            fileName: f.fileName,
            filePath: f.fullPath,
            relativePath,
            fileUri: toFileUri(f.fullPath),
            ext: info.ext,
            mimeType: info.mimeType,
            kind: info.kind,
            category,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
            conversationId: convId,
            conversationTitle,
            projectName,
            projectId,
            isSubagent,
          };

          items.push(item);
          byId.set(id, item);
          byCategory[category] += 1;
          totalBytes += stat.size;
          conversationsSeen.add(convId);
          projectsSeen.add(projectName);
        }
      }
    }

    // Default sort: newest first
    items.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const scannedAt = Date.now();
    const stats: MediaStats = {
      totalItems: items.length,
      totalBytes,
      totalConversations: conversationsSeen.size,
      totalProjects: projectsSeen.size,
      scannedAt,
      scanDurationMs: scannedAt - startedAt,
      dataRoot: this.dataRoot,
      byCategory,
    };

    return { items, byId, stats };
  }

  async search(req: SearchMediaRequest = {}): Promise<SearchMediaResponse> {
    const snap = await this.ensureSnapshot(Boolean(req.refresh));

    const query = (req.query ?? '').trim().toLowerCase();
    const activeCategories = new Set<MediaCategory>(
      req.categories && req.categories.length > 0
        ? req.categories.filter((c): c is MediaCategory => ALL_CATEGORIES.includes(c))
        : DEFAULT_CATEGORIES,
    );
    const projectFilter = req.project && req.project !== 'all' ? req.project : '';
    const conversationFilter = req.conversationId && req.conversationId !== 'all' ? req.conversationId : '';
    const kindFilter = req.kind && req.kind !== 'all' ? req.kind : '';
    const sort: SortMode = req.sort ?? 'newest';
    const offset = Math.max(0, Math.floor(req.offset ?? 0));
    const limit = Math.min(200, Math.max(1, Math.floor(req.limit ?? 60)));

    // Compute facets across the current search query / project / kind scope.
    const categoryCounts = createEmptyCategoryCounts();
    const projectCounts = new Map<string, number>();
    const conversationMap = new Map<string, ConversationFacet>();
    const matched: MediaItem[] = [];

    for (const item of snap.items) {
      if (kindFilter && item.kind !== kindFilter) continue;

      if (query) {
        const haystack = `${item.fileName} ${item.conversationTitle} ${item.projectName} ${item.conversationId} ${item.relativePath}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }

      // Project & conversation facets reflect active category selection.
      if (activeCategories.has(item.category)) {
        projectCounts.set(item.projectName, (projectCounts.get(item.projectName) ?? 0) + 1);
      }

      if (projectFilter && item.projectName !== projectFilter) continue;

      if (activeCategories.has(item.category)) {
        const existing = conversationMap.get(item.conversationId);
        if (existing) {
          existing.count += 1;
          if (item.mtimeMs > existing.latestMtimeMs) existing.latestMtimeMs = item.mtimeMs;
        } else {
          conversationMap.set(item.conversationId, {
            id: item.conversationId,
            title: item.conversationTitle,
            projectName: item.projectName,
            count: 1,
            latestMtimeMs: item.mtimeMs,
          });
        }
      }

      if (conversationFilter && item.conversationId !== conversationFilter) continue;

      // Category counts ignore the active category toggle so users can see counts before enabling a pill.
      categoryCounts[item.category] += 1;

      if (!activeCategories.has(item.category)) continue;

      matched.push(item);
    }

    if (sort === 'oldest') {
      matched.sort((a, b) => a.mtimeMs - b.mtimeMs);
    } else if (sort === 'largest') {
      matched.sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else if (sort === 'name') {
      matched.sort((a, b) => a.fileName.localeCompare(b.fileName));
    }
    // 'newest' is already the base snapshot order.

    const page = matched.slice(offset, offset + limit);

    const projects: ProjectFacet[] = [...projectCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => {
        if (a.name === 'Unassigned') return 1;
        if (b.name === 'Unassigned') return -1;
        return b.count - a.count || a.name.localeCompare(b.name);
      });

    const conversations: ConversationFacet[] = [...conversationMap.values()]
      .sort((a, b) => b.latestMtimeMs - a.latestMtimeMs)
      .slice(0, 150);

    const facets: MediaFacets = {
      categories: categoryCounts,
      projects,
      conversations,
    };

    return {
      items: page,
      total: matched.length,
      offset,
      limit,
      hasMore: offset + page.length < matched.length,
      facets,
      stats: snap.stats,
    };
  }
}
