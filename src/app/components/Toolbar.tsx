/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import {
  Grid2x2,
  Grid3x3,
  Images,
  Layers,
  LayoutGrid,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_LABELS,
  type AnnotationStorageStats,
  type MediaCategory,
  type MediaFacets,
  type MediaStats,
  type SortMode,
} from '../../shared/protocol';
import { CATEGORY_COLORS, formatBytes } from '../utils';

interface ToolbarProps {
  query: string;
  onQueryChange: (value: string) => void;
  activeCategories: MediaCategory[];
  onToggleCategory: (category: MediaCategory) => void;
  onSelectAgentOnly: () => void;
  onSelectAllCategories: () => void;
  project: string;
  onProjectChange: (value: string) => void;
  conversationId: string;
  onConversationChange: (value: string) => void;
  sort: SortMode;
  onSortChange: (value: SortMode) => void;
  groupByConversation: boolean;
  onToggleGroup: () => void;
  compact: boolean;
  onToggleCompact: () => void;
  onRefresh: () => void;
  loading: boolean;
  totalMatched: number;
  facets: MediaFacets | null;
  stats: MediaStats | null;
  annotationStats: AnnotationStorageStats | null;
  onClearSavedAnnotations: () => void;
}

export function Toolbar({
  query,
  onQueryChange,
  activeCategories,
  onToggleCategory,
  onSelectAgentOnly,
  onSelectAllCategories,
  project,
  onProjectChange,
  conversationId,
  onConversationChange,
  sort,
  onSortChange,
  groupByConversation,
  onToggleGroup,
  compact,
  onToggleCompact,
  onRefresh,
  loading,
  totalMatched,
  facets,
  stats,
  annotationStats,
  onClearSavedAnnotations,
}: ToolbarProps) {
  return (
    <header className="mg-toolbar">
      <div className="mg-title-row">
        <div className="mg-brand">
          <span className="mg-brand-icon" aria-hidden="true">
            <Images size={14} />
          </span>
          <h1 className="mg-title">Media Gallery</h1>
          {stats && (
            <span className="mg-stats-pill">
              {totalMatched.toLocaleString()} shown · {stats.totalItems.toLocaleString()} total ·{' '}
              {formatBytes(stats.totalBytes)}
            </span>
          )}
        </div>
        <div className="mg-header-actions">
          {annotationStats && annotationStats.fileCount > 0 && (
            <button
              type="button"
              className="mg-btn mg-btn-icon"
              onClick={onClearSavedAnnotations}
              title={`Clear ${annotationStats.fileCount} saved annotation crop(s) (${formatBytes(annotationStats.totalBytes)})`}
              aria-label="Clear saved annotation crops"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            className={`mg-btn mg-btn-icon ${groupByConversation ? 'mg-btn-active' : ''}`}
            onClick={onToggleGroup}
            title={groupByConversation ? 'Switch to flat grid' : 'Group by conversation'}
            aria-label={groupByConversation ? 'Switch to flat grid' : 'Group by conversation'}
          >
            {groupByConversation ? <Layers size={14} /> : <LayoutGrid size={14} />}
          </button>
          <button
            type="button"
            className={`mg-btn mg-btn-icon ${compact ? 'mg-btn-active' : ''}`}
            onClick={onToggleCompact}
            title={compact ? 'Comfortable thumbnails' : 'Compact thumbnails'}
            aria-label={compact ? 'Comfortable thumbnails' : 'Compact thumbnails'}
          >
            {compact ? <Grid3x3 size={14} /> : <Grid2x2 size={14} />}
          </button>
          <button
            type="button"
            className="mg-btn mg-btn-icon"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh media index"
            aria-label="Refresh media index"
          >
            <RefreshCw size={14} className={loading ? 'mg-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="mg-controls-row">
        <div className="mg-search-wrap">
          <Search size={13} className="mg-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="mg-input mg-search-input"
            placeholder="Search filename, project, or conversation..."
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            aria-label="Search media"
          />
          {query && (
            <button
              type="button"
              className="mg-clear-search"
              onClick={() => onQueryChange('')}
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <select
          className="mg-select"
          value={project}
          onChange={(e) => onProjectChange(e.target.value)}
          aria-label="Filter by project"
        >
          <option value="all">All projects</option>
          {facets?.projects.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name} ({p.count})
            </option>
          ))}
        </select>

        <select
          className="mg-select"
          value={conversationId}
          onChange={(e) => onConversationChange(e.target.value)}
          aria-label="Filter by conversation"
        >
          <option value="all">All conversations</option>
          {facets?.conversations.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} ({c.count})
            </option>
          ))}
        </select>

        <select
          className="mg-select"
          value={sort}
          onChange={(e) => onSortChange(e.target.value as SortMode)}
          aria-label="Sort media"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="largest">Largest first</option>
          <option value="name">Name (A–Z)</option>
        </select>
      </div>

      <div className="mg-chips-row">
        {ALL_CATEGORIES.map((category) => {
          const active = activeCategories.includes(category);
          const count = facets?.categories[category] ?? 0;
          return (
            <button
              key={category}
              type="button"
              className={`mg-chip ${active ? 'mg-chip-active' : ''}`}
              style={{ '--chip-color': CATEGORY_COLORS[category] } as React.CSSProperties}
              onClick={() => onToggleCategory(category)}
            >
              <span className="mg-chip-dot" aria-hidden="true" />
              <span>{CATEGORY_LABELS[category]}</span>
              <span className="mg-chip-count">{count.toLocaleString()}</span>
            </button>
          );
        })}
        <button type="button" className="mg-chip-link" onClick={onSelectAgentOnly}>
          Agent only
        </button>
        <button type="button" className="mg-chip-link" onClick={onSelectAllCategories}>
          All
        </button>
      </div>
    </header>
  );
}
