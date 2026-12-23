/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ConversationMeta {
  id: string;
  title: string;
  projectName: string;
  projectId: string;
  parentConversationId: string;
  isSubagent: boolean;
}

interface RawRow {
  conversation_id?: string;
  title?: string;
  workspace_uris?: string;
  project_id?: string;
  parent_conversation_id?: string;
  nesting_depth?: number;
}

export function extractProjectName(workspaceUrisRaw: string | undefined): string {
  if (!workspaceUrisRaw) return '';
  let uris: string[] = [];

  const trimmed = workspaceUrisRaw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        uris = parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      return '';
    }
  } else if (trimmed.startsWith('file:')) {
    uris = [trimmed];
  }

  for (const rawUri of uris) {
    try {
      const fsPath = rawUri.startsWith('file:') ? fileURLToPath(rawUri) : rawUri;
      const base = path.basename(fsPath.replace(/[\\/]+$/, ''));
      if (base) return base;
    } catch {
      const stripped = decodeURIComponent(rawUri).replace(/[\\/]+$/, '');
      const parts = stripped.split(/[\\/]/).filter(Boolean);
      const last = parts[parts.length - 1];
      if (last) return last;
    }
  }

  return '';
}

/**
 * Loads conversation titles and workspace project names from Antigravity's
 * local SQLite summaries database (read-only) using Node's built-in node:sqlite.
 * Gracefully returns an empty map if unavailable or locked.
 */
export async function loadConversationMetadata(dataRoot: string): Promise<Map<string, ConversationMeta>> {
  const result = new Map<string, ConversationMeta>();
  const dbPath = path.join(dataRoot, 'conversation_summaries.db');

  if (!fs.existsSync(dbPath)) {
    return result;
  }

  try {
    const sqliteModule = await import('node:sqlite');
    const DatabaseSync = sqliteModule.DatabaseSync;
    if (!DatabaseSync) return result;

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          `SELECT conversation_id, title, workspace_uris, project_id, parent_conversation_id, nesting_depth
           FROM conversation_summaries`,
        )
        .all() as RawRow[];

      for (const row of rows) {
        const id = row.conversation_id;
        if (!id) continue;
        const parentId = row.parent_conversation_id ?? '';
        const isSubagent = Boolean(parentId) || (row.nesting_depth ?? 0) > 0;
        result.set(id, {
          id,
          title: (row.title ?? '').trim(),
          projectName: extractProjectName(row.workspace_uris),
          projectId: (row.project_id ?? '').trim(),
          parentConversationId: parentId,
          isSubagent,
        });
      }

      // Inherit title/project from parent conversation for subagent sessions when empty.
      for (const meta of result.values()) {
        if (!meta.parentConversationId) continue;
        let currentParentId = meta.parentConversationId;
        const seen = new Set<string>([meta.id]);
        while (currentParentId && !seen.has(currentParentId)) {
          seen.add(currentParentId);
          const parent = result.get(currentParentId);
          if (!parent) break;
          if (!meta.projectName && parent.projectName) {
            meta.projectName = parent.projectName;
          }
          if (!meta.projectId && parent.projectId) {
            meta.projectId = parent.projectId;
          }
          if (!meta.title && parent.title) {
            meta.title = parent.title;
          }
          currentParentId = parent.parentConversationId;
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // Gracefully fall back to filesystem-only metadata (conversation IDs and dates).
  }

  return result;
}
