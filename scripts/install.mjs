/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/antigravity-media-gallery
 * SPDX-License-Identifier: MIT
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const pluginName = 'antigravity-media-gallery';
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', pluginName);

const filesToCopy = [
  'plugin.json',
  'mcp_config.json',
  'README.md',
  'LICENSE',
  'assets/logo.svg',
  'dist/server.mjs',
  'dist/index.html',
];

for (const rel of filesToCopy) {
  const src = path.join(repoRoot, rel);
  if (!fs.existsSync(src)) {
    console.error(`Missing required build artifact: ${src}`);
    console.error('Run "npm run build" before installing.');
    process.exit(1);
  }
}

// Copy files in place instead of deleting targetDir first so updates work on Windows
// even when Antigravity currently holds a handle to the running MCP server directory.
fs.mkdirSync(targetDir, { recursive: true });

for (const rel of filesToCopy) {
  const src = path.join(repoRoot, rel);
  const dst = path.join(targetDir, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

console.log(`Installed ${pluginName} to ${targetDir}`);
console.log('Open Customizations / Plugins in Antigravity to verify and enable it if needed.');
