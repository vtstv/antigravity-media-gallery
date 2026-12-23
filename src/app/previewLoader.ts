/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import type { App as McpApp } from '@modelcontextprotocol/ext-apps';
import type { MediaPreviewResponse } from '../shared/protocol';

type PendingTask = {
  id: string;
  priority: boolean;
  resolve: (value: MediaPreviewResponse) => void;
  reject: (err: unknown) => void;
};

/**
 * Concurrency-limited preview loader with an in-memory LRU cache.
 * Keeps in-flight MCP calls well under the host's concurrent request cap.
 */
export class PreviewLoader {
  private readonly maxConcurrent: number;
  private readonly maxCacheEntries: number;
  private readonly cache = new Map<string, MediaPreviewResponse>();
  private readonly inflight = new Map<string, Promise<MediaPreviewResponse>>();
  private readonly queue: PendingTask[] = [];
  private active = 0;
  private app: McpApp | null = null;

  constructor(maxConcurrent = 4, maxCacheEntries = 140) {
    this.maxConcurrent = maxConcurrent;
    this.maxCacheEntries = maxCacheEntries;
  }

  setApp(app: McpApp | null): void {
    this.app = app;
  }

  getCached(id: string): MediaPreviewResponse | undefined {
    const hit = this.cache.get(id);
    if (!hit) return undefined;
    this.cache.delete(id);
    this.cache.set(id, hit);
    return hit;
  }

  clear(): void {
    this.cache.clear();
  }

  load(id: string, priority = false): Promise<MediaPreviewResponse> {
    const cached = this.getCached(id);
    if (cached) return Promise.resolve(cached);

    const existing = this.inflight.get(id);
    if (existing) return existing;

    if (!this.app) {
      return Promise.reject(new Error('Host app is not connected yet.'));
    }

    const promise = new Promise<MediaPreviewResponse>((resolve, reject) => {
      const task: PendingTask = { id, priority, resolve, reject };
      if (priority) {
        this.queue.unshift(task);
      } else {
        this.queue.push(task);
      }
      this.pump();
    }).finally(() => {
      this.inflight.delete(id);
    });

    this.inflight.set(id, promise);
    return promise;
  }

  private pump(): void {
    while (this.active < this.maxConcurrent && this.queue.length > 0 && this.app) {
      const task = this.queue.shift()!;
      this.active += 1;
      const appRef = this.app;

      appRef
        .callServerTool({ name: 'get_media_preview', arguments: { id: task.id } })
        .then((result) => {
          const data = result.structuredContent as unknown as MediaPreviewResponse | undefined;
          if (!data || typeof data.id !== 'string') {
            throw new Error('Malformed preview response');
          }
          if (!data.error) {
            this.putCache(task.id, data);
          }
          task.resolve(data);
        })
        .catch((err) => {
          task.reject(err);
        })
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }

  private putCache(id: string, value: MediaPreviewResponse): void {
    if (this.cache.has(id)) this.cache.delete(id);
    while (this.cache.size >= this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(id, value);
  }
}

export const sharedPreviewLoader = new PreviewLoader(4, 140);
