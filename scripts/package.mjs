/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const BUNDLE_FILES = [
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

const FORBIDDEN_PREFIXES = ['antigravity', 'gemini', 'claude', 'cursor'];
const KEBAB_CASE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/;
const VALID_LOGO_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp']);

function fail(message) {
  console.error(`Validation failed: ${message}`);
  process.exit(1);
}

// 1. Validate plugin.json against Antigravity Marketplace guidelines.
const manifestPath = path.join(repoRoot, 'plugin.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

if (typeof manifest.name !== 'string' || !KEBAB_CASE_RE.test(manifest.name)) {
  fail(`"name" must be lowercase kebab-case (got: ${String(manifest.name)})`);
}
for (const prefix of FORBIDDEN_PREFIXES) {
  if (manifest.name.startsWith(prefix)) {
    fail(`"name" must not start with "${prefix}" for Marketplace submission (got: ${manifest.name})`);
  }
  if (typeof manifest.displayName === 'string' && manifest.displayName.toLowerCase().startsWith(prefix)) {
    fail(`"displayName" must not start with "${prefix}" for Marketplace submission (got: ${manifest.displayName})`);
  }
}
if (typeof manifest.displayName !== 'string' || !manifest.displayName.trim()) {
  fail('"displayName" is required for Marketplace submission.');
}
if (/\b(plugin|mcp)\b$/i.test(manifest.displayName.trim())) {
  fail(`"displayName" should omit trailing "Plugin" or "MCP" suffixes (got: ${manifest.displayName})`);
}
if (typeof manifest.version !== 'string' || !SEMVER_RE.test(manifest.version)) {
  fail(`"version" must be Semantic Versioning (got: ${String(manifest.version)})`);
}
if (typeof manifest.description !== 'string' || manifest.description.length < 20) {
  fail('"description" must be a clear 1-2 sentence summary.');
}
if (typeof manifest.logo !== 'string' || path.isAbsolute(manifest.logo) || /^https?:/i.test(manifest.logo)) {
  fail('"logo" must be a relative path to a bundled local asset.');
}
if (!VALID_LOGO_EXTS.has(path.extname(manifest.logo).toLowerCase())) {
  fail(`"logo" extension is not supported: ${manifest.logo}`);
}
if (!fs.existsSync(path.join(repoRoot, manifest.logo))) {
  fail(`"logo" file does not exist: ${manifest.logo}`);
}
if (!Array.isArray(manifest.suggestedPrompts) || manifest.suggestedPrompts.length === 0 || manifest.suggestedPrompts.length > 3) {
  fail('"suggestedPrompts" should contain 1 to 3 starter prompts.');
}
if (!manifest.author || (typeof manifest.author === 'string' ? !manifest.author.trim() : !manifest.author.name)) {
  fail('"author" is required for Marketplace submission.');
}

// 2. Validate mcp_config.json.
const mcpConfigPath = path.join(repoRoot, 'mcp_config.json');
const mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8'));
if (!mcpConfig.mcpServers || typeof mcpConfig.mcpServers !== 'object') {
  fail('mcp_config.json must declare "mcpServers".');
}
if ('variables' in mcpConfig) {
  fail('mcp_config.json must declare "variables" inside each server object, not at the root.');
}
for (const [serverName, cfg] of Object.entries(mcpConfig.mcpServers)) {
  if (cfg && typeof cfg === 'object' && cfg.env && typeof cfg.env === 'object') {
    for (const key of ['PLUGIN_ROOT', 'PLUGIN_DATA']) {
      if (key in cfg.env) {
        fail(`mcpServers.${serverName}.env must not duplicate ${key}.`);
      }
    }
  }
}

// 3. Ensure all required bundle files exist.
for (const file of BUNDLE_FILES) {
  const full = path.join(repoRoot, file.src);
  if (!fs.existsSync(full)) {
    fail(`Missing required bundle file: ${file.src} (run "npm run build" first).`);
  }
}

// 4. Assemble clean staging directory and create zip archive.
const releaseDir = path.join(repoRoot, 'release');
const stageDir = path.join(releaseDir, manifest.name);
const zipName = `${manifest.name}-v${manifest.version}.zip`;
const zipPath = path.join(releaseDir, zipName);

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });
fs.mkdirSync(stageDir, { recursive: true });

for (const file of BUNDLE_FILES) {
  const src = path.join(repoRoot, file.src);
  const dst = path.join(stageDir, file.dst);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

let archiveResult;
if (process.platform === 'win32') {
  archiveResult = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Compress-Archive -Path $env:AG_STAGE_DIR -DestinationPath $env:AG_ZIP_PATH -Force',
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, AG_STAGE_DIR: stageDir, AG_ZIP_PATH: zipPath },
    },
  );
} else {
  archiveResult = spawnSync('zip', ['-r', zipPath, manifest.name], {
    cwd: releaseDir,
    stdio: 'inherit',
  });
}

if (archiveResult.status !== 0) {
  fail(`Failed to create archive (exit code ${archiveResult.status ?? 'unknown'}).`);
}

const zipSizeKb = Math.round(fs.statSync(zipPath).size / 1024);
console.log(`Marketplace bundle validated and packaged:`);
console.log(`  Plugin ID:  ${manifest.name} (${manifest.displayName} v${manifest.version})`);
console.log(`  Folder:     ${stageDir}`);
console.log(`  Archive:    ${zipPath} (${zipSizeKb} KB)`);
console.log(`  Files (${BUNDLE_FILES.length}): ${BUNDLE_FILES.map((f) => f.dst).join(', ')}`);
