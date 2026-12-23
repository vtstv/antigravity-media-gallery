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
import { AnnotationStore, decodeValidatedPngDataUri, resolveAnnotationsDir } from '../src/server/annotations.ts';

// Minimal valid 1x1 transparent PNG
const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('decodeValidatedPngDataUri', () => {
  it('accepts valid PNG base64 data URIs', () => {
    const buf = decodeValidatedPngDataUri(TINY_PNG_DATA_URI);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  });

  it('rejects non-PNG MIME types, forged headers, bad base64, and oversized payloads', () => {
    assert.throws(() => decodeValidatedPngDataUri('data:image/svg+xml;base64,PHN2Zz4='));
    assert.throws(() => decodeValidatedPngDataUri('data:image/jpeg;base64,/9j/4AAQ'));
    assert.throws(() => decodeValidatedPngDataUri(`data:image/png;base64,${Buffer.from('not-a-png').toString('base64')}`));
    assert.throws(() => decodeValidatedPngDataUri('data:image/png;base64,***invalid***'));
    assert.throws(() => decodeValidatedPngDataUri(TINY_PNG_DATA_URI, 10));
  });
});

describe('AnnotationStore', () => {
  it('resolves annotations directory inside cacheDir or temp fallback', () => {
    const cacheDir = path.join(os.tmpdir(), 'ag-mg-cache-dir');
    assert.equal(resolveAnnotationsDir(cacheDir), path.join(path.resolve(cacheDir), 'annotations'));
    assert.equal(resolveAnnotationsDir(null), path.join(os.tmpdir(), 'media-gallery-annotations'));
  });

  it('saves annotated overview and numbered region crops with server-generated filenames', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mg-annot-save-'));
    try {
      const store = new AnnotationStore(tmp, { now: () => 1700000000000 });
      const res = store.saveSession(TINY_PNG_DATA_URI, [
        { index: 1, x: 10, y: 20, width: 100, height: 80, note: 'Align button', cropDataUri: TINY_PNG_DATA_URI },
        { index: 2, x: 50, y: 60, width: 40, height: 40, note: '  Fix color  ', cropDataUri: TINY_PNG_DATA_URI },
      ]);

      assert.equal(fs.existsSync(res.annotatedPath), true);
      assert.equal(res.regions.length, 2);
      assert.equal(fs.existsSync(res.regions[0].filePath), true);
      assert.equal(fs.existsSync(res.regions[1].filePath), true);
      assert.equal(res.regions[1].note, 'Fix color');
      assert.equal(res.storage.fileCount, 3);
      assert.equal(res.prunedCount, 0);

      // readManagedFile accepts generated filenames and blocks traversal/arbitrary names.
      const loaded = store.readManagedFile(res.annotatedFileName);
      assert.ok(loaded);
      assert.equal(loaded.mimeType, 'image/png');
      assert.equal(store.readManagedFile('../secret.png'), null);
      assert.equal(store.readManagedFile('arbitrary.png'), null);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('prunes expired files and enforces maxFiles while ignoring unrelated files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mg-annot-clean-'));
    try {
      let currentTime = 1700000000000;
      const store = new AnnotationStore(tmp, {
        ttlMs: 7 * 24 * 60 * 60 * 1000,
        maxFiles: 4,
        now: () => currentTime,
      });

      const unrelated = path.join(tmp, 'keep-me.txt');
      fs.writeFileSync(unrelated, 'important');

      // Session 1: 2 files (t=0)
      const s1 = store.saveSession(TINY_PNG_DATA_URI, [
        { index: 1, x: 0, y: 0, width: 10, height: 10, note: 'old', cropDataUri: TINY_PNG_DATA_URI },
      ]);
      const oldTime = new Date(currentTime - 10 * 24 * 60 * 60 * 1000);
      fs.utimesSync(s1.annotatedPath, oldTime, oldTime);
      fs.utimesSync(s1.regions[0].filePath, oldTime, oldTime);

      // Session 2: 2 files (t=+1s) -> TTL deletes s1
      currentTime += 1000;
      const s2 = store.saveSession(TINY_PNG_DATA_URI, [
        { index: 1, x: 1, y: 1, width: 10, height: 10, note: 's2', cropDataUri: TINY_PNG_DATA_URI },
      ]);
      assert.equal(s2.prunedCount, 2);
      assert.equal(s2.storage.fileCount, 2);
      assert.equal(fs.existsSync(s1.annotatedPath), false);

      // Session 3: 3 files (t=+2s) -> total would be 5, maxFiles=4 evicts 1 oldest from s2
      currentTime += 1000;
      const s3 = store.saveSession(TINY_PNG_DATA_URI, [
        { index: 1, x: 2, y: 2, width: 10, height: 10, note: 's3a', cropDataUri: TINY_PNG_DATA_URI },
        { index: 2, x: 3, y: 3, width: 10, height: 10, note: 's3b', cropDataUri: TINY_PNG_DATA_URI },
      ]);
      assert.equal(s3.prunedCount, 1);
      assert.equal(s3.storage.fileCount, 4);
      assert.equal(fs.existsSync(s3.annotatedPath), true);
      assert.equal(fs.existsSync(unrelated), true);

      // clearAll deletes only managed files
      const cleared = store.clearAll();
      assert.equal(cleared.deletedCount, 4);
      assert.equal(cleared.storage.fileCount, 0);
      assert.equal(fs.existsSync(unrelated), true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
