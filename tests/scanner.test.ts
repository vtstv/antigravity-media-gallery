/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { classifyBrainMedia, MediaScanner } from '../src/server/scanner.ts';

function writeBytes(filePath: string, size = 32): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(size, 0x42));
}

describe('classifyBrainMedia', () => {
  it('classifies Antigravity subdirectories accurately', () => {
    assert.equal(classifyBrainMedia('hero.png', 'image'), 'artifact');
    assert.equal(classifyBrainMedia('browser_sandbox/screenshots/step_1.png', 'image'), 'browser_screenshot');
    assert.equal(classifyBrainMedia('browser_evidence/abc/final.png', 'image'), 'browser_screenshot');
    assert.equal(classifyBrainMedia('.system_generated/logs/media/step_2.png', 'image'), 'step_media');
    assert.equal(classifyBrainMedia('.tempmediaStorage/media_123.png', 'image'), 'temp_media');
    assert.equal(classifyBrainMedia('scratch/debug.png', 'image'), 'scratch');
    assert.equal(classifyBrainMedia('.user_uploaded/upload.jpg', 'image'), 'user_uploaded');
    assert.equal(classifyBrainMedia('recording.webm', 'video'), 'recording');
  });
});

describe('MediaScanner', () => {
  it('scans, skips noisy dirs, filters categories, and paginates', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mg-scan-'));
    try {
      const convA = path.join(tmp, 'brain', 'aaaa1111-0000-0000-0000-000000000000');
      const convB = path.join(tmp, 'brain', 'bbbb2222-0000-0000-0000-000000000000');
      const recA = path.join(tmp, 'browser_recordings', 'aaaa1111-0000-0000-0000-000000000000');

      writeBytes(path.join(convA, 'dashboard.png'), 100);
      writeBytes(path.join(convA, 'browser_sandbox', 'screenshots', 'step_1.png'), 200);
      writeBytes(path.join(convA, '.user_uploaded', 'user_ref.png'), 300);
      writeBytes(path.join(convA, 'scratch', 'node_modules', 'pkg', 'ignored.png'), 400);
      writeBytes(path.join(convB, '.system_generated', 'logs', 'media', 'step_9.jpg'), 500);
      writeBytes(path.join(recA, 'session.webm'), 1024);

      const scanner = new MediaScanner(tmp, 0);

      // Default excludes user_uploaded and skips node_modules
      const defRes = await scanner.search({});
      assert.equal(defRes.stats.totalItems, 5);
      assert.equal(defRes.total, 4);
      assert.equal(defRes.facets.categories.user_uploaded, 1);
      assert.equal(defRes.facets.categories.recording, 1);

      // Explicit user_uploaded query
      const upRes = await scanner.search({ categories: ['user_uploaded'] });
      assert.equal(upRes.total, 1);
      assert.equal(upRes.items[0]?.fileName, 'user_ref.png');

      // Query filter + sort by largest
      const largest = await scanner.search({ sort: 'largest', categories: ['artifact', 'browser_screenshot', 'recording'] });
      assert.equal(largest.items[0]?.fileName, 'session.webm');

      // Pagination
      const page1 = await scanner.search({ limit: 2, offset: 0 });
      assert.equal(page1.items.length, 2);
      assert.equal(page1.hasMore, true);
      const page2 = await scanner.search({ limit: 2, offset: 2 });
      assert.equal(page2.items.length, 2);
      assert.equal(page2.hasMore, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('persists folder index cache on disk and incrementally rescans changed folders', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mg-cache-'));
    const cacheDir = path.join(tmp, 'cache');
    const dataRoot = path.join(tmp, 'data');
    try {
      const convA = path.join(dataRoot, 'brain', 'conv-a');
      const convB = path.join(dataRoot, 'brain', 'conv-b');
      const convEmpty = path.join(dataRoot, 'brain', 'conv-empty');
      writeBytes(path.join(convA, 'browser_sandbox', 'screenshots', 'step_1.png'), 100);
      writeBytes(path.join(convB, 'hero.png'), 200);
      fs.mkdirSync(convEmpty, { recursive: true });

      // 1. Cold scan writes disk cache
      const first = new MediaScanner(dataRoot, { cacheDir, cacheTtlMs: 0 });
      const snap1 = await first.ensureSnapshot(true);
      assert.equal(snap1.stats.totalItems, 2);
      assert.equal(snap1.cacheInfo.usedDiskCache, false);
      assert.equal(snap1.cacheInfo.cacheHits, 0);
      assert.equal(snap1.cacheInfo.cacheMisses, 3);
      assert.equal(fs.existsSync(path.join(cacheDir, 'index-cache.json')), true);

      // 2. New scanner instance loads disk cache with 100% folder cache hits
      const second = new MediaScanner(dataRoot, { cacheDir, cacheTtlMs: 0 });
      const snap2 = await second.ensureSnapshot(true);
      assert.equal(snap2.stats.totalItems, 2);
      assert.equal(snap2.cacheInfo.usedDiskCache, true);
      assert.equal(snap2.cacheInfo.cacheHits, 3);
      assert.equal(snap2.cacheInfo.cacheMisses, 0);

      // 3. Adding a file in a nested subdirectory invalidates only conv-a
      const nestedDir = path.join(convA, 'browser_sandbox', 'screenshots');
      const oldMtime = fs.statSync(nestedDir).mtimeMs;
      writeBytes(path.join(nestedDir, 'step_2.png'), 150);
      // Ensure mtime advances even on fast filesystems with coarse timestamp resolution
      const bumped = new Date(Math.max(Date.now(), oldMtime) + 2000);
      fs.utimesSync(nestedDir, bumped, bumped);

      const third = new MediaScanner(dataRoot, { cacheDir, cacheTtlMs: 0 });
      const snap3 = await third.ensureSnapshot(true);
      assert.equal(snap3.stats.totalItems, 3);
      assert.equal(snap3.cacheInfo.cacheHits, 2);
      assert.equal(snap3.cacheInfo.cacheMisses, 1);

      // 4. Removing conv-b prunes its cached records
      fs.rmSync(convB, { recursive: true, force: true });
      const fourth = new MediaScanner(dataRoot, { cacheDir, cacheTtlMs: 0 });
      const snap4 = await fourth.ensureSnapshot(true);
      assert.equal(snap4.stats.totalItems, 2);
      assert.equal(snap4.cacheInfo.cacheHits, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects tampered disk cache records outside allowed roots or extensions', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mg-tamper-'));
    const cacheDir = path.join(tmp, 'cache');
    const dataRoot = path.join(tmp, 'data');
    try {
      const conv = path.join(dataRoot, 'brain', 'conv-1');
      fs.mkdirSync(conv, { recursive: true });
      const dirMtime = fs.statSync(conv).mtimeMs;
      writeBytes(path.join(tmp, 'secret.png'), 64);

      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(
        path.join(cacheDir, 'index-cache.json'),
        JSON.stringify({
          version: 2,
          dataRoot,
          savedAt: Date.now(),
          folders: {
            'brain:conv-1': {
              dirMtimes: { '': dirMtime },
              records: [
                {
                  fileName: 'secret.png',
                  relToConv: '../../secret.png',
                  ext: '.png',
                  mimeType: 'image/png',
                  kind: 'image',
                  category: 'artifact',
                  sizeBytes: 64,
                  mtimeMs: Date.now(),
                },
                {
                  fileName: 'evil.svg',
                  relToConv: 'evil.svg',
                  ext: '.svg',
                  mimeType: 'image/svg+xml',
                  kind: 'image',
                  category: 'artifact',
                  sizeBytes: 64,
                  mtimeMs: Date.now(),
                },
              ],
            },
          },
        }),
      );

      const scanner = new MediaScanner(dataRoot, { cacheDir, cacheTtlMs: 0 });
      const snap = await scanner.ensureSnapshot(true);
      assert.equal(snap.stats.totalItems, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
