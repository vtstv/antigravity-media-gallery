/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ANNOTATION_MAX_FILES,
  ANNOTATION_TTL_MS,
  MAX_ANNOTATION_IMAGE_BYTES,
  MAX_ANNOTATION_REGIONS,
  type AnnotationRegionInput,
  type AnnotationStorageStats,
  type ClearAnnotationsResponse,
  type SaveAnnotationsResponse,
  type SavedAnnotationRegion,
} from '../shared/protocol.ts';

const PNG_DATA_URI_PREFIX = 'data:image/png;base64,';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ANNOTATION_FILE_RE = /^(\d{13})-([a-f0-9]{8})-(annotated|region-\d{2})\.png$/;
const MAX_DATA_URI_LENGTH = Math.ceil((MAX_ANNOTATION_IMAGE_BYTES * 4) / 3) + 64;

export interface AnnotationStoreOptions {
  ttlMs?: number;
  maxFiles?: number;
  now?: () => number;
}

interface ManagedFileEntry {
  name: string;
  fullPath: string;
  sessionId: string;
  mtimeMs: number;
  sizeBytes: number;
}

export function resolveAnnotationsDir(cacheDir: string | null): string {
  if (cacheDir) {
    return path.join(path.resolve(cacheDir), 'annotations');
  }
  return path.join(os.tmpdir(), 'media-gallery-annotations');
}

export function decodeValidatedPngDataUri(dataUri: string, maxBytes: number = MAX_ANNOTATION_IMAGE_BYTES): Buffer {
  if (typeof dataUri !== 'string' || !dataUri.startsWith(PNG_DATA_URI_PREFIX)) {
    throw new Error('Only PNG base64 data URIs are accepted for annotations.');
  }
  if (dataUri.length > MAX_DATA_URI_LENGTH) {
    throw new Error(`Annotation image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }

  const base64 = dataUri.slice(PNG_DATA_URI_PREFIX.length);
  if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
    throw new Error('Invalid base64 image payload.');
  }

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length < PNG_MAGIC.length || buffer.subarray(0, 8).compare(PNG_MAGIC) !== 0) {
    throw new Error('Invalid PNG header in annotation image payload.');
  }
  if (buffer.length > maxBytes) {
    throw new Error(`Annotation image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }

  return buffer;
}

function listManagedFiles(dir: string): ManagedFileEntry[] {
  if (!fs.existsSync(dir)) return [];

  const entries: ManagedFileEntry[] = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!dirent.isFile()) continue;
    const match = ANNOTATION_FILE_RE.exec(dirent.name);
    if (!match) continue;
    const fullPath = path.join(dir, dirent.name);
    try {
      const stat = fs.lstatSync(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      entries.push({
        name: dirent.name,
        fullPath,
        sessionId: `${match[1]}-${match[2]}`,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
      });
    } catch {
      // Skip files that disappeared mid-scan.
    }
  }
  return entries;
}

function ensureSafeAnnotationsDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('Annotations storage path is not a regular directory.');
  }
}

export class AnnotationStore {
  private readonly dir: string;
  private readonly ttlMs: number;
  private readonly maxFiles: number;
  private readonly now: () => number;

  constructor(dir: string, options: AnnotationStoreOptions = {}) {
    this.dir = path.resolve(dir);
    this.ttlMs = options.ttlMs ?? ANNOTATION_TTL_MS;
    this.maxFiles = options.maxFiles ?? ANNOTATION_MAX_FILES;
    this.now = options.now ?? (() => Date.now());
  }

  getDirectory(): string {
    return this.dir;
  }

  readManagedFile(fileName: string): { fileName: string; buffer: Buffer; mimeType: 'image/png' } | null {
    if (typeof fileName !== 'string' || !ANNOTATION_FILE_RE.test(fileName)) {
      return null;
    }
    const fullPath = path.join(this.dir, fileName);
    if (path.dirname(path.resolve(fullPath)) !== this.dir) {
      return null;
    }
    try {
      const stat = fs.lstatSync(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ANNOTATION_IMAGE_BYTES) {
        return null;
      }
      const buffer = fs.readFileSync(fullPath);
      if (buffer.length < PNG_MAGIC.length || buffer.subarray(0, 8).compare(PNG_MAGIC) !== 0) {
        return null;
      }
      return { fileName, buffer, mimeType: 'image/png' };
    } catch {
      return null;
    }
  }

  private buildStats(entries: ManagedFileEntry[]): AnnotationStorageStats {
    let totalBytes = 0;
    for (const entry of entries) {
      totalBytes += entry.sizeBytes;
    }
    return {
      fileCount: entries.length,
      totalBytes,
      maxFiles: this.maxFiles,
      ttlDays: Math.max(1, Math.round(this.ttlMs / (24 * 60 * 60 * 1000))),
    };
  }

  cleanup(protectedSessionId?: string): { prunedCount: number; storage: AnnotationStorageStats } {
    if (!fs.existsSync(this.dir)) {
      return { prunedCount: 0, storage: this.buildStats([]) };
    }

    const cutoff = this.now() - this.ttlMs;
    const all = listManagedFiles(this.dir);
    let prunedCount = 0;
    const remaining: ManagedFileEntry[] = [];

    for (const entry of all) {
      if (entry.sessionId !== protectedSessionId && entry.mtimeMs < cutoff) {
        try {
          fs.unlinkSync(entry.fullPath);
          prunedCount += 1;
          continue;
        } catch {
          // Keep in remaining if unlink failed.
        }
      }
      remaining.push(entry);
    }

    if (remaining.length > this.maxFiles) {
      // Oldest first; keep protected session entries at the back so newly saved crops survive.
      remaining.sort((a, b) => {
        const aProtected = a.sessionId === protectedSessionId ? 1 : 0;
        const bProtected = b.sessionId === protectedSessionId ? 1 : 0;
        if (aProtected !== bProtected) return aProtected - bProtected;
        if (a.mtimeMs !== b.mtimeMs) return a.mtimeMs - b.mtimeMs;
        return a.name.localeCompare(b.name);
      });

      const toDelete = remaining.length - this.maxFiles;
      for (let i = 0; i < toDelete; i++) {
        const target = remaining[i];
        try {
          fs.unlinkSync(target.fullPath);
          prunedCount += 1;
          remaining[i] = { ...target, sizeBytes: -1 };
        } catch {
          // Leave entry if unlink failed.
        }
      }
    }

    const survivors = remaining.filter((entry) => entry.sizeBytes >= 0);
    return {
      prunedCount,
      storage: this.buildStats(survivors),
    };
  }

  getStats(): AnnotationStorageStats {
    return this.cleanup().storage;
  }

  clearAll(): ClearAnnotationsResponse {
    if (!fs.existsSync(this.dir)) {
      return { deletedCount: 0, storage: this.buildStats([]) };
    }

    const entries = listManagedFiles(this.dir);
    let deletedCount = 0;
    for (const entry of entries) {
      try {
        fs.unlinkSync(entry.fullPath);
        deletedCount += 1;
      } catch {
        // Ignore files already deleted or locked.
      }
    }

    const remaining = listManagedFiles(this.dir);
    return {
      deletedCount,
      storage: this.buildStats(remaining),
    };
  }

  saveSession(annotatedDataUri: string, regions: AnnotationRegionInput[]): SaveAnnotationsResponse {
    if (regions.length === 0 || regions.length > MAX_ANNOTATION_REGIONS) {
      throw new Error(`Expected between 1 and ${MAX_ANNOTATION_REGIONS} annotation regions.`);
    }

    // Validate all image payloads before touching disk.
    const annotatedBuffer = decodeValidatedPngDataUri(annotatedDataUri);
    const decodedRegions = regions.map((region, idx) => ({
      index: idx + 1,
      x: Math.max(0, Math.round(region.x)),
      y: Math.max(0, Math.round(region.y)),
      width: Math.max(1, Math.round(region.width)),
      height: Math.max(1, Math.round(region.height)),
      note: region.note.trim(),
      buffer: decodeValidatedPngDataUri(region.cropDataUri),
    }));

    ensureSafeAnnotationsDir(this.dir);

    const timestamp = String(this.now()).padStart(13, '0').slice(-13);
    const rand = crypto.randomBytes(4).toString('hex');
    const sessionId = `${timestamp}-${rand}`;

    const annotatedFileName = `${sessionId}-annotated.png`;
    const annotatedPath = path.join(this.dir, annotatedFileName);
    const writtenPaths: string[] = [];

    try {
      fs.writeFileSync(annotatedPath, annotatedBuffer, { flag: 'wx' });
      writtenPaths.push(annotatedPath);

      const savedRegions: SavedAnnotationRegion[] = [];
      for (const region of decodedRegions) {
        const paddedIndex = String(region.index).padStart(2, '0');
        const cropFileName = `${sessionId}-region-${paddedIndex}.png`;
        const cropPath = path.join(this.dir, cropFileName);
        fs.writeFileSync(cropPath, region.buffer, { flag: 'wx' });
        writtenPaths.push(cropPath);
        savedRegions.push({
          index: region.index,
          fileName: cropFileName,
          filePath: cropPath,
          x: region.x,
          y: region.y,
          width: region.width,
          height: region.height,
          note: region.note,
        });
      }

      const { prunedCount, storage } = this.cleanup(sessionId);
      return {
        sessionId,
        annotatedFileName,
        annotatedPath,
        regions: savedRegions,
        prunedCount,
        storage,
      };
    } catch (err) {
      // Best-effort rollback on partial write failure.
      for (const filePath of writtenPaths) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // Ignore rollback error.
        }
      }
      throw err;
    }
  }
}
