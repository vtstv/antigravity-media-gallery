/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { spawn } from 'node:child_process';
import path from 'node:path';

export function revealInFileManager(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const resolved = path.resolve(filePath);
    let command: string;
    let args: string[];

    if (process.platform === 'win32') {
      command = 'explorer.exe';
      args = [`/select,${resolved}`];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = ['-R', resolved];
    } else {
      command = 'xdg-open';
      args = [path.dirname(resolved)];
    }

    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', reject);
    child.unref();
    resolve();
  });
}

export function openWithDefaultApp(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const resolved = path.resolve(filePath);
    let command: string;
    let args: string[];

    if (process.platform === 'win32') {
      // Pass the path via an environment variable so PowerShell never parses filename
      // metacharacters (e.g. &, |, ^, %, $, quotes) and never invokes cmd.exe.
      command = 'powershell.exe';
      args = ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', 'Start-Process -FilePath $env:AG_MEDIA_TARGET'];
      const child = spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, AG_MEDIA_TARGET: resolved },
      });
      child.on('error', reject);
      child.unref();
      resolve();
      return;
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [resolved];
    } else {
      command = 'xdg-open';
      args = [resolved];
    }

    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', reject);
    child.unref();
    resolve();
  });
}
