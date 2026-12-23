/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const pluginName = 'media-gallery';
const legacyPluginName = 'antigravity-media-gallery';
const pluginsRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins');
const targetDir = path.join(pluginsRoot, pluginName);
const legacyDir = path.join(pluginsRoot, legacyPluginName);

const filesToCopy = [
  { src: 'plugin.json', dst: 'plugin.json' },
  { src: 'mcp_config.json', dst: 'mcp_config.json' },
  { src: 'docs/PLUGIN_README.md', dst: 'README.md' },
  { src: 'CHANGELOG.md', dst: 'CHANGELOG.md' },
  { src: 'LICENSE', dst: 'LICENSE' },
  { src: 'assets/logo.svg', dst: 'assets/logo.svg' },
  { src: 'assets/screenshot.jpg', dst: 'assets/screenshot.jpg' },
  { src: 'dist/server.mjs', dst: 'dist/server.mjs' },
  { src: 'dist/index.html', dst: 'dist/index.html' },
];

for (const file of filesToCopy) {
  const src = path.join(repoRoot, file.src);
  if (!fs.existsSync(src)) {
    console.error(`Missing required build artifact: ${src}`);
    console.error('Run "npm run build" before installing.');
    process.exit(1);
  }
}

// Copy files in place instead of deleting targetDir first so updates work on Windows
// even when Antigravity currently holds a handle to the running MCP server directory.
fs.mkdirSync(targetDir, { recursive: true });

for (const file of filesToCopy) {
  const src = path.join(repoRoot, file.src);
  const dst = path.join(targetDir, file.dst);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

console.log(`Installed ${pluginName} to ${targetDir}`);
if (fs.existsSync(legacyDir)) {
  console.log('');
  console.log(`Note: legacy plugin directory still exists at ${legacyDir}`);
  console.log('Uninstall or remove it so you do not run duplicate Media Gallery plugins.');
}
console.log('Open Customizations / Plugins in Antigravity to verify and enable it if needed.');
