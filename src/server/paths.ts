/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/antigravity-media-gallery
 * SPDX-License-Identifier: MIT
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ALLOWED_MEDIA_EXTENSIONS } from '../shared/protocol.ts';

export function resolveDataRoot(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (value) return path.resolve(value);
    } else if (arg === '--data-dir' && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
  }

  if (env.ANTIGRAVITY_MEDIA_ROOT?.trim()) {
    return path.resolve(env.ANTIGRAVITY_MEDIA_ROOT.trim());
  }

  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function normalizeForComparison(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Ensures `candidatePath` resides strictly inside `allowedRoot`.
 * Resolves symlinks when possible to prevent symlink escape attacks.
 */
export function isPathInsideRoot(candidatePath: string, allowedRoot: string): boolean {
  if (!candidatePath || !allowedRoot) return false;

  let resolvedRoot = path.resolve(allowedRoot);
  let resolvedCandidate = path.resolve(candidatePath);

  try {
    resolvedRoot = fs.realpathSync(resolvedRoot);
  } catch {
    // Root may not exist yet in synthetic tests.
  }

  try {
    resolvedCandidate = fs.realpathSync(resolvedCandidate);
  } catch {
    // Fall back to lexical resolution when the target does not exist.
  }

  const normRoot = normalizeForComparison(resolvedRoot);
  const normCandidate = normalizeForComparison(resolvedCandidate);
  const rel = path.relative(normRoot, normCandidate);

  if (rel === '') return false;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return true;
}

export function toFileUri(filePath: string): string {
  return pathToFileURL(path.resolve(filePath)).href;
}

export function getAllowedMediaRoots(dataRoot: string): string[] {
  return [
    path.join(dataRoot, 'brain'),
    path.join(dataRoot, 'browser_recordings'),
  ];
}

export function isAllowedMediaExtension(filePath: string): boolean {
  return ALLOWED_MEDIA_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function isAllowedMediaPath(filePath: string, dataRoot: string): boolean {
  if (!isAllowedMediaExtension(filePath)) return false;
  return getAllowedMediaRoots(dataRoot).some((root) => isPathInsideRoot(filePath, root));
}
