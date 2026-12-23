/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/antigravity-media-gallery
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
});
