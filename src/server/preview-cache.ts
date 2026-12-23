/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import type { MediaPreviewResponse } from '../shared/protocol.ts';

interface CacheEntry {
  value: MediaPreviewResponse;
  byteWeight: number;
}

/**
 * Simple in-memory LRU cache for base64 media previews to avoid repeated disk reads.
 */
export class PreviewCache {
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly map = new Map<string, CacheEntry>();
  private currentBytes = 0;

  constructor(maxEntries = 80, maxBytes = 48 * 1024 * 1024) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  get(key: string): MediaPreviewResponse | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: MediaPreviewResponse): void {
    const byteWeight = value.dataUri ? value.dataUri.length : 128;
    if (byteWeight > this.maxBytes) return;

    const existing = this.map.get(key);
    if (existing) {
      this.currentBytes -= existing.byteWeight;
      this.map.delete(key);
    }

    while (this.map.size >= this.maxEntries || this.currentBytes + byteWeight > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) this.currentBytes -= oldest.byteWeight;
      this.map.delete(oldestKey);
    }

    this.map.set(key, { value, byteWeight });
    this.currentBytes += byteWeight;
  }

  clear(): void {
    this.map.clear();
    this.currentBytes = 0;
  }
}
