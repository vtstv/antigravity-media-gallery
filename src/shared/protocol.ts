/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

export type MediaCategory =
  | 'artifact'
  | 'browser_screenshot'
  | 'step_media'
  | 'temp_media'
  | 'scratch'
  | 'user_uploaded'
  | 'recording';

export type MediaKind = 'image' | 'video';

export type SortMode = 'newest' | 'oldest' | 'largest' | 'name';

export interface MediaItem {
  /** Stable opaque identifier derived from root + relative path. */
  id: string;
  fileName: string;
  /** Absolute file path on disk (for copy/reveal/attach). */
  filePath: string;
  /** Relative path within the Antigravity data root. */
  relativePath: string;
  fileUri: string;
  ext: string;
  mimeType: string;
  kind: MediaKind;
  category: MediaCategory;
  sizeBytes: number;
  mtimeMs: number;
  conversationId: string;
  conversationTitle: string;
  projectName: string;
  projectId: string;
  isSubagent: boolean;
}

export interface ProjectFacet {
  name: string;
  count: number;
}

export interface ConversationFacet {
  id: string;
  title: string;
  projectName: string;
  count: number;
  latestMtimeMs: number;
}

export interface MediaFacets {
  categories: Record<MediaCategory, number>;
  projects: ProjectFacet[];
  conversations: ConversationFacet[];
}

export interface MediaStats {
  totalItems: number;
  totalBytes: number;
  totalConversations: number;
  totalProjects: number;
  scannedAt: number;
  scanDurationMs: number;
  dataRoot: string;
  byCategory: Record<MediaCategory, number>;
}

export interface SearchMediaRequest {
  query?: string;
  categories?: MediaCategory[];
  project?: string;
  conversationId?: string;
  kind?: MediaKind | 'all';
  sort?: SortMode;
  offset?: number;
  limit?: number;
  refresh?: boolean;
}

export interface SearchMediaResponse {
  items: MediaItem[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  facets: MediaFacets;
  stats: MediaStats;
}

export interface MediaPreviewResponse {
  id: string;
  mimeType: string;
  kind: MediaKind;
  sizeBytes: number;
  dataUri?: string;
  tooLarge?: boolean;
  maxAllowedBytes: number;
  error?: string;
}

export const ALL_CATEGORIES: readonly MediaCategory[] = [
  'artifact',
  'browser_screenshot',
  'step_media',
  'temp_media',
  'scratch',
  'user_uploaded',
  'recording',
] as const;

/** Default active categories exclude user_uploaded so the view starts with agent-captured media. */
export const DEFAULT_CATEGORIES: readonly MediaCategory[] = [
  'artifact',
  'browser_screenshot',
  'step_media',
  'temp_media',
  'scratch',
  'recording',
] as const;

export const CATEGORY_LABELS: Record<MediaCategory, string> = {
  artifact: 'Artifacts',
  browser_screenshot: 'Browser',
  step_media: 'Step Media',
  temp_media: 'Temp Media',
  scratch: 'Scratch',
  user_uploaded: 'User Uploads',
  recording: 'Recordings',
};

export const APP_RESOURCE_URI = 'ui://media-gallery/app.html';
export const MAX_IMAGE_PREVIEW_BYTES = 12 * 1024 * 1024; // 12 MiB
export const MAX_VIDEO_PREVIEW_BYTES = 20 * 1024 * 1024; // 20 MiB

export const ANNOTATION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const ANNOTATION_MAX_FILES = 50;
export const MAX_ANNOTATION_REGIONS = 20;
export const MAX_ANNOTATION_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MiB per PNG
export const ANNOTATION_NOTE_MAX_LENGTH = 1000;

export interface AnnotationRegionInput {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  note: string;
  cropDataUri: string;
}

export interface SavedAnnotationRegion {
  index: number;
  fileName: string;
  filePath: string;
  x: number;
  y: number;
  width: number;
  height: number;
  note: string;
}

export interface AnnotationStorageStats {
  fileCount: number;
  totalBytes: number;
  maxFiles: number;
  ttlDays: number;
}

export interface SaveAnnotationsResponse {
  sessionId: string;
  annotatedFileName: string;
  annotatedPath: string;
  regions: SavedAnnotationRegion[];
  prunedCount: number;
  storage: AnnotationStorageStats;
}

export const ANNOTATION_RESOURCE_SCHEME = 'media-gallery://annotations/';

export interface ClearAnnotationsResponse {
  deletedCount: number;
  storage: AnnotationStorageStats;
}

export const ALLOWED_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export const ALLOWED_VIDEO_MIME: Record<string, string> = {
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

export const ALLOWED_MEDIA_EXTENSIONS = new Set<string>([
  ...Object.keys(ALLOWED_IMAGE_MIME),
  ...Object.keys(ALLOWED_VIDEO_MIME),
]);

const SAFE_DATA_URI_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/webp;base64,',
  'data:image/gif;base64,',
  'data:video/webm;base64,',
  'data:video/mp4;base64,',
];

export function isSafeMediaDataUri(uri: string | undefined): uri is string {
  if (!uri) return false;
  return SAFE_DATA_URI_PREFIXES.some((prefix) => uri.startsWith(prefix));
}
