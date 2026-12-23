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
import { isAllowedMediaExtension, isAllowedMediaPath, isPathInsideRoot, resolveCacheDir, resolveDataRoot } from '../src/server/paths.ts';
import { isSafeMediaDataUri } from '../src/shared/protocol.ts';
import { extractProjectName } from '../src/server/metadata.ts';

describe('paths', () => {
  it('allows files strictly inside root and blocks traversal', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mg-paths-'));
    try {
      const brain = path.join(tmp, 'brain');
      const conv = path.join(brain, 'conv-1');
      fs.mkdirSync(conv, { recursive: true });
      const inside = path.join(conv, 'shot.png');
      fs.writeFileSync(inside, 'ok');

      const outside = path.join(tmp, 'secret.txt');
      fs.writeFileSync(outside, 'no');

      const svgInside = path.join(conv, 'vector.svg');
      fs.writeFileSync(svgInside, '<svg/>');

      const exeInside = path.join(conv, 'run.exe');
      fs.writeFileSync(exeInside, 'bin');

      assert.equal(isPathInsideRoot(inside, brain), true);
      assert.equal(isPathInsideRoot(brain, brain), false);
      assert.equal(isPathInsideRoot(outside, brain), false);
      assert.equal(isPathInsideRoot(path.join(brain, '..', 'secret.txt'), brain), false);

      assert.equal(isAllowedMediaExtension(inside), true);
      assert.equal(isAllowedMediaExtension(svgInside), false);
      assert.equal(isAllowedMediaExtension(exeInside), false);

      assert.equal(isAllowedMediaPath(inside, tmp), true);
      assert.equal(isAllowedMediaPath(outside, tmp), false);
      assert.equal(isAllowedMediaPath(svgInside, tmp), false);
      assert.equal(isAllowedMediaPath(exeInside, tmp), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('allows only safe raster/video base64 data URIs', () => {
    assert.equal(isSafeMediaDataUri('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isSafeMediaDataUri('data:video/webm;base64,GkXfo59ChoEB'), true);
    assert.equal(isSafeMediaDataUri('data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(isSafeMediaDataUri('data:text/html;base64,PHNjcmlwdD4='), false);
    assert.equal(isSafeMediaDataUri('javascript:alert(1)'), false);
    assert.equal(isSafeMediaDataUri(undefined), false);
  });

  it('resolves data root from CLI flag, env var, or default', () => {
    const custom = path.join(os.tmpdir(), 'custom-root');
    assert.equal(resolveDataRoot([`--data-dir=${custom}`], {}), path.resolve(custom));
    assert.equal(resolveDataRoot(['--data-dir', custom], {}), path.resolve(custom));
    assert.equal(resolveDataRoot([], { ANTIGRAVITY_MEDIA_ROOT: custom }), path.resolve(custom));
    assert.equal(resolveDataRoot([], {}), path.join(os.homedir(), '.gemini', 'antigravity'));
  });

  it('resolves cache dir and ignores unexpanded placeholders', () => {
    const custom = path.join(os.tmpdir(), 'custom-cache');
    assert.equal(resolveCacheDir([`--cache-dir=${custom}`], {}), path.resolve(custom));
    assert.equal(resolveCacheDir(['--cache-dir', custom], {}), path.resolve(custom));
    assert.equal(resolveCacheDir([], { ANTIGRAVITY_MEDIA_CACHE_DIR: custom }), path.resolve(custom));
    assert.equal(resolveCacheDir(['--cache-dir=${PLUGIN_DATA}'], {}), null);
    assert.equal(resolveCacheDir([], {}), null);
  });
});

describe('extractProjectName', () => {
  it('parses JSON array of file URIs', () => {
    assert.equal(extractProjectName('["file:///D:/Dev/MyApp"]'), 'MyApp');
    assert.equal(extractProjectName('["file:///Users/dev/cool-site/"]'), 'cool-site');
  });

  it('handles empty and malformed values gracefully', () => {
    assert.equal(extractProjectName(''), '');
    assert.equal(extractProjectName(undefined), '');
    assert.equal(extractProjectName('not-json'), '');
  });
});
