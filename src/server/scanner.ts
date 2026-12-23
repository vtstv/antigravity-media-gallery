/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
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
import { isLexicallyAllowedMediaPath, toFileUri } from './paths.ts';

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
const DEFAULT_CACHE_TTL_MS = 5 * 60_000; // 5 minutes
const DISK_CACHE_VERSION = 2;
const DISK_CACHE_FILE_NAME = 'index-cache.json';

/**
 * High-fanout subtrees (e.g. `.system_generated/steps/<N>/`) can contain 90,000+ empty
 * folders. We track the parent directory's mtime (which updates whenever a new step
 * folder is added) plus every directory that actually contains media files.
 */
function shouldAlwaysTrackDirMtime(relDir: string): boolean {
  if (relDir === '') return true;
  const parts = relDir.split('/');
  if (parts[0] === '.system_generated') {
    return parts.length <= 2 || (parts[1] === 'logs' && parts[2] === 'media');
  }
  return true;
}

type ScanBucket = 'brain' | 'browser_recordings';

interface CachedMediaRecord {
  fileName: string;
  relToConv: string;
  ext: string;
  mimeType: string;
  kind: MediaKind;
  category: MediaCategory;
  sizeBytes: number;
  mtimeMs: number;
}

interface CachedFolderEntry {
  /** Map of subdirectory path relative to the conversation folder ("" for root) to its mtimeMs. */
  dirMtimes: Record<string, number>;
  records: CachedMediaRecord[];
}

interface DiskCachePayload {
  version: number;
  dataRoot: string;
  savedAt: number;
  folders: Record<string, CachedFolderEntry>;
}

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
  dirMtimes: Record<string, number>,
  out: CachedMediaRecord[],
  bucket: ScanBucket,
): void {
  if (depth > MAX_SCAN_DEPTH) return;

  let dirStat: fs.Stats;
  try {
    dirStat = fs.statSync(dir);
  } catch {
    return;
  }
  const relDir = path.relative(convDir, dir).replace(/\\/g, '/');
  const alwaysTrack = shouldAlwaysTrackDirMtime(relDir);
  const startCount = out.length;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  let hasDirectMedia = false;
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkConversationDir(fullPath, convDir, depth + 1, dirMtimes, out, bucket);
    } else if (entry.isFile()) {
      const info = getMediaInfo(entry.name);
      if (!info) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (!stat.isFile() || stat.size === 0) continue;

      hasDirectMedia = true;
      const relToConv = path.relative(convDir, fullPath).replace(/\\/g, '/');
      const category: MediaCategory =
        bucket === 'browser_recordings'
          ? info.kind === 'video'
            ? 'recording'
            : 'browser_screenshot'
          : classifyBrainMedia(relToConv, info.kind);

      out.push({
        fileName: entry.name,
        relToConv,
        ext: info.ext,
        mimeType: info.mimeType,
        kind: info.kind,
        category,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
  }

  if (alwaysTrack || hasDirectMedia || out.length > startCount) {
    dirMtimes[relDir] = dirStat.mtimeMs;
  }
}

function isFolderCacheFresh(convDir: string, entry: CachedFolderEntry): boolean {
  const relDirs = Object.keys(entry.dirMtimes);
  if (relDirs.length === 0) return false;

  for (const relDir of relDirs) {
    const targetDir = relDir ? path.join(convDir, relDir) : convDir;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(targetDir);
    } catch {
      return false;
    }
    if (!stat.isDirectory()) return false;
    if (Math.abs(stat.mtimeMs - entry.dirMtimes[relDir]) > 1) {
      return false;
    }
  }
  return true;
}

function buildConversationLabel(convId: string, meta?: ConversationMeta): string {
  if (meta?.title) return meta.title;
  return `Conversation ${convId.slice(0, 8)}`;
}

function normalizeRootKey(root: string): string {
  const resolved = path.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isValidCachedRecord(record: unknown): record is CachedMediaRecord {
  if (!record || typeof record !== 'object') return false;
  const r = record as Partial<CachedMediaRecord>;
  return (
    typeof r.fileName === 'string' &&
    typeof r.relToConv === 'string' &&
    !r.relToConv.includes('..') &&
    !path.isAbsolute(r.relToConv) &&
    typeof r.ext === 'string' &&
    typeof r.mimeType === 'string' &&
    (r.kind === 'image' || r.kind === 'video') &&
    typeof r.category === 'string' &&
    ALL_CATEGORIES.includes(r.category as MediaCategory) &&
    typeof r.sizeBytes === 'number' &&
    r.sizeBytes > 0 &&
    typeof r.mtimeMs === 'number'
  );
}

export interface ScanStatsExtras {
  cacheHits: number;
  cacheMisses: number;
  usedDiskCache: boolean;
}

export interface ScanSnapshot {
  items: MediaItem[];
  byId: Map<string, MediaItem>;
  stats: MediaStats;
  cacheInfo: ScanStatsExtras;
}

export interface MediaScannerOptions {
  cacheTtlMs?: number;
  cacheDir?: string | null;
}

export class MediaScanner {
  private readonly dataRoot: string;
  private readonly cacheTtlMs: number;
  private readonly cacheDir: string | null;
  private readonly cacheFilePath: string | null;
  private snapshot: ScanSnapshot | null = null;
  private folderCache = new Map<string, CachedFolderEntry>();
  private diskCacheLoaded = false;
  private scanningPromise: Promise<ScanSnapshot> | null = null;

  constructor(dataRoot: string, options: number | MediaScannerOptions = DEFAULT_CACHE_TTL_MS) {
    this.dataRoot = path.resolve(dataRoot);
    if (typeof options === 'number') {
      this.cacheTtlMs = options;
      this.cacheDir = null;
    } else {
      this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
      this.cacheDir = options.cacheDir ? path.resolve(options.cacheDir) : null;
    }
    this.cacheFilePath = this.cacheDir ? path.join(this.cacheDir, DISK_CACHE_FILE_NAME) : null;
  }

  getDataRoot(): string {
    return this.dataRoot;
  }

  getCacheFilePath(): string | null {
    return this.cacheFilePath;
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

  private loadDiskCacheOnce(): boolean {
    if (this.diskCacheLoaded) return false;
    this.diskCacheLoaded = true;
    if (!this.cacheFilePath || !fs.existsSync(this.cacheFilePath)) return false;

    try {
      const raw = fs.readFileSync(this.cacheFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DiskCachePayload>;
      if (parsed.version !== DISK_CACHE_VERSION) return false;
      if (typeof parsed.dataRoot !== 'string') return false;
      if (normalizeRootKey(parsed.dataRoot) !== normalizeRootKey(this.dataRoot)) return false;
      if (!parsed.folders || typeof parsed.folders !== 'object') return false;

      let loadedCount = 0;
      for (const [key, entry] of Object.entries(parsed.folders)) {
        if (!entry || typeof entry !== 'object') continue;
        const rawEntry = entry as Partial<CachedFolderEntry>;
        if (!rawEntry.dirMtimes || typeof rawEntry.dirMtimes !== 'object' || !Array.isArray(rawEntry.records)) {
          continue;
        }
        const dirMtimes: Record<string, number> = {};
        let validDirs = true;
        for (const [relDir, mtime] of Object.entries(rawEntry.dirMtimes)) {
          if (typeof mtime !== 'number' || relDir.includes('..') || path.isAbsolute(relDir)) {
            validDirs = false;
            break;
          }
          dirMtimes[relDir] = mtime;
        }
        if (!validDirs || Object.keys(dirMtimes).length === 0) continue;

        const records = rawEntry.records.filter(isValidCachedRecord);
        this.folderCache.set(key, { dirMtimes, records });
        loadedCount += 1;
      }
      return loadedCount > 0;
    } catch {
      // Corrupt or unreadable cache file — safely ignore and rebuild.
      this.folderCache.clear();
      return false;
    }
  }

  private saveDiskCache(): void {
    if (!this.cacheDir || !this.cacheFilePath) return;
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const payload: DiskCachePayload = {
        version: DISK_CACHE_VERSION,
        dataRoot: this.dataRoot,
        savedAt: Date.now(),
        folders: Object.fromEntries(this.folderCache.entries()),
      };
      const tmpPath = path.join(this.cacheDir, `${DISK_CACHE_FILE_NAME}.tmp.${process.pid}`);
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpPath, this.cacheFilePath);
    } catch {
      // Best-effort persistence: never fail a media scan if cache dir is unwritable.
    }
  }

  private scanBucket(
    bucket: ScanBucket,
    metadata: Map<string, ConversationMeta>,
    seenKeys: Set<string>,
    items: MediaItem[],
    byId: Map<string, MediaItem>,
    byCategory: Record<MediaCategory, number>,
    conversationsSeen: Set<string>,
    projectsSeen: Set<string>,
    counters: { totalBytes: number; cacheHits: number; cacheMisses: number; dirty: boolean },
  ): void {
    const bucketRoot = path.join(this.dataRoot, bucket);
    if (!fs.existsSync(bucketRoot)) return;

    let convEntries: fs.Dirent[];
    try {
      convEntries = fs.readdirSync(bucketRoot, { withFileTypes: true });
    } catch {
      return;
    }

    for (const convEntry of convEntries) {
      if (!convEntry.isDirectory()) continue;
      const convId = convEntry.name;
      const convDir = path.join(bucketRoot, convId);
      const cacheKey = `${bucket}:${convId}`;
      seenKeys.add(cacheKey);

      let entry = this.folderCache.get(cacheKey);
      if (entry && isFolderCacheFresh(convDir, entry)) {
        counters.cacheHits += 1;
      } else {
        counters.cacheMisses += 1;
        counters.dirty = true;
        const dirMtimes: Record<string, number> = {};
        const records: CachedMediaRecord[] = [];
        walkConversationDir(convDir, convDir, 0, dirMtimes, records, bucket);
        entry = { dirMtimes, records };
        this.folderCache.set(cacheKey, entry);
      }

      if (entry.records.length === 0) continue;

      const meta = metadata.get(convId);
      const conversationTitle = buildConversationLabel(convId, meta);
      const projectName = meta?.projectName || 'Unassigned';
      const projectId = meta?.projectId || '';
      const isSubagent = meta?.isSubagent ?? false;

      for (const rec of entry.records) {
        const fullPath = path.join(convDir, rec.relToConv);
        // Fast lexical guard during index hydration; preview/reveal/open enforce realpathSync containment.
        if (!isLexicallyAllowedMediaPath(fullPath, this.dataRoot)) continue;

        const relativePath = `${bucket}/${convId}/${rec.relToConv}`.replace(/\\/g, '/');
        const id = makeItemId(relativePath);

        const item: MediaItem = {
          id,
          fileName: rec.fileName,
          filePath: fullPath,
          relativePath,
          fileUri: toFileUri(fullPath),
          ext: rec.ext,
          mimeType: rec.mimeType,
          kind: rec.kind,
          category: rec.category,
          sizeBytes: rec.sizeBytes,
          mtimeMs: rec.mtimeMs,
          conversationId: convId,
          conversationTitle,
          projectName,
          projectId,
          isSubagent,
        };

        items.push(item);
        byId.set(id, item);
        byCategory[rec.category] += 1;
        counters.totalBytes += rec.sizeBytes;
        conversationsSeen.add(convId);
        projectsSeen.add(projectName);
      }
    }
  }

  private async scan(): Promise<ScanSnapshot> {
    const startedAt = Date.now();
    const usedDiskCache = this.loadDiskCacheOnce();
    const metadata = await loadConversationMetadata(this.dataRoot);

    const items: MediaItem[] = [];
    const byId = new Map<string, MediaItem>();
    const byCategory = createEmptyCategoryCounts();
    const conversationsSeen = new Set<string>();
    const projectsSeen = new Set<string>();
    const seenKeys = new Set<string>();
    const counters = { totalBytes: 0, cacheHits: 0, cacheMisses: 0, dirty: false };

    this.scanBucket('brain', metadata, seenKeys, items, byId, byCategory, conversationsSeen, projectsSeen, counters);
    this.scanBucket(
      'browser_recordings',
      metadata,
      seenKeys,
      items,
      byId,
      byCategory,
      conversationsSeen,
      projectsSeen,
      counters,
    );

    // Prune deleted conversation directories from the cache.
    for (const existingKey of [...this.folderCache.keys()]) {
      if (!seenKeys.has(existingKey)) {
        this.folderCache.delete(existingKey);
        counters.dirty = true;
      }
    }

    if (counters.dirty) {
      this.saveDiskCache();
    }

    // Default sort: newest first
    items.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const scannedAt = Date.now();
    const stats: MediaStats = {
      totalItems: items.length,
      totalBytes: counters.totalBytes,
      totalConversations: conversationsSeen.size,
      totalProjects: projectsSeen.size,
      scannedAt,
      scanDurationMs: scannedAt - startedAt,
      dataRoot: this.dataRoot,
      byCategory,
    };

    return {
      items,
      byId,
      stats,
      cacheInfo: {
        cacheHits: counters.cacheHits,
        cacheMisses: counters.cacheMisses,
        usedDiskCache,
      },
    };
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
