/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { GitCompare, Images, Loader2, MessageSquare, X } from 'lucide-react';
import { z } from 'zod';
import {
  ALL_CATEGORIES,
  ANNOTATION_RESOURCE_SCHEME,
  DEFAULT_CATEGORIES,
  type AnnotationRegionInput,
  type AnnotationStorageStats,
  type ClearAnnotationsResponse,
  type MediaCategory,
  type MediaFacets,
  type MediaItem,
  type MediaStats,
  type SaveAnnotationsResponse,
  type SearchMediaResponse,
  type SortMode,
} from '../shared/protocol';
import { buildAnnotationPrompt } from './annotations';
import { CompareModal } from './components/CompareModal';
import { Lightbox } from './components/Lightbox';
import { MediaCard } from './components/MediaCard';
import { Toolbar } from './components/Toolbar';
import { sharedPreviewLoader } from './previewLoader';
import { copyToClipboard, formatRelativeDate } from './utils';

const PAGE_SIZE = 60;

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [canAttachToChat, setCanAttachToChat] = useState(false);

  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [facets, setFacets] = useState<MediaFacets | null>(null);
  const [stats, setStats] = useState<MediaStats | null>(null);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeCategories, setActiveCategories] = useState<MediaCategory[]>([...DEFAULT_CATEGORIES]);
  const [project, setProject] = useState('all');
  const [conversationId, setConversationId] = useState('all');
  const [sort, setSort] = useState<SortMode>('newest');
  const [groupByConversation, setGroupByConversation] = useState(true);
  const [compact, setCompact] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [annotationStats, setAnnotationStats] = useState<AnnotationStorageStats | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const initialResultApplied = useRef(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Debounce search input
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query), 240);
    return () => window.clearTimeout(t);
  }, [query]);

  const applySearchPayload = useCallback((payload: SearchMediaResponse, append: boolean) => {
    setItems((prev) => (append ? [...prev, ...payload.items] : payload.items));
    setTotal(payload.total);
    setHasMore(payload.hasMore);
    setFacets(payload.facets);
    setStats(payload.stats);
  }, []);

  const fetchMedia = useCallback(
    async (opts: { offset?: number; append?: boolean; refresh?: boolean } = {}) => {
      const mcpApp = appRef.current;
      if (!mcpApp) return;

      const append = Boolean(opts.append);
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }

      if (opts.refresh) {
        sharedPreviewLoader.clear();
      }

      try {
        const res = await mcpApp.callServerTool({
          name: 'search_media',
          arguments: {
            query: debouncedQuery || undefined,
            categories: activeCategories,
            project: project === 'all' ? undefined : project,
            conversationId: conversationId === 'all' ? undefined : conversationId,
            sort,
            offset: opts.offset ?? 0,
            limit: PAGE_SIZE,
            refresh: Boolean(opts.refresh),
          },
        });
        const payload = res.structuredContent as unknown as SearchMediaResponse | undefined;
        if (!payload || !Array.isArray(payload.items)) {
          throw new Error('Unexpected response from Media Gallery server.');
        }
        applySearchPayload(payload, append);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load media.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeCategories, applySearchPayload, conversationId, debouncedQuery, project, sort],
  );

  // Connect to MCP Apps host once
  useEffect(() => {
    const mcpApp = new McpApp({ name: 'Media Gallery', version: '1.1.0' }, {});
    appRef.current = mcpApp;
    sharedPreviewLoader.setApp(mcpApp);

    const applyThemeFromCtx = (ctx: ReturnType<McpApp['getHostContext']>) => {
      if (!ctx) return;
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    // Register handlers BEFORE connect() so initial notifications are never missed.
    mcpApp.ontoolinput = () => {
      setLoading(true);
    };

    mcpApp.ontoolresult = (result) => {
      const payload = result.structuredContent as unknown as SearchMediaResponse | undefined;
      if (payload && Array.isArray(payload.items)) {
        initialResultApplied.current = true;
        applySearchPayload(payload, false);
        setLoading(false);
      }
    };

    mcpApp.onhostcontextchanged = (ctx) => {
      applyThemeFromCtx(ctx);
    };

    mcpApp
      .connect()
      .then(() => {
        setConnected(true);
        applyThemeFromCtx(mcpApp.getHostContext());
        const caps = mcpApp.getHostCapabilities();
        setCanAttachToChat(Boolean(caps?.updateModelContext));
        void mcpApp
          .callServerTool({ name: 'get_annotation_stats', arguments: {} })
          .then((res) => {
            const payload = res.structuredContent as unknown as AnnotationStorageStats | undefined;
            if (payload && typeof payload.fileCount === 'number') {
              setAnnotationStats(payload);
            }
          })
          .catch(() => {
            // Non-fatal if older server binary is still running before restart.
          });
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to connect to host.');
        setLoading(false);
      });

    return () => {
      sharedPreviewLoader.setApp(null);
      appRef.current = null;
    };
  }, [applySearchPayload]);

  // Refetch whenever filters change (skipping redundant initial fetch if ontoolresult already populated).
  const isFirstFilterEffect = useRef(true);
  useEffect(() => {
    if (!connected) return;
    if (isFirstFilterEffect.current) {
      isFirstFilterEffect.current = false;
      if (initialResultApplied.current) return;
    }
    void fetchMedia({ offset: 0, append: false });
  }, [connected, debouncedQuery, activeCategories, project, conversationId, sort, fetchMedia]);

  const handleToggleCategory = (category: MediaCategory) => {
    setActiveCategories((prev) => {
      if (prev.includes(category)) {
        if (prev.length === 1) return prev; // Keep at least one category active
        return prev.filter((c) => c !== category);
      }
      return [...prev, category];
    });
  };

  const handleToggleSelect = (item: MediaItem) => {
    setSelectedIds((prev) => {
      if (prev.includes(item.id)) {
        return prev.filter((id) => id !== item.id);
      }
      if (prev.length >= 2) {
        return [prev[1], item.id];
      }
      return [...prev, item.id];
    });
  };

  const handleSelectForCompareFromLightbox = (item: MediaItem) => {
    setSelectedIds((prev) => {
      if (prev.includes(item.id)) {
        showToast('Already selected for comparison');
        return prev;
      }
      const next = prev.length >= 2 ? [prev[1], item.id] : [...prev, item.id];
      if (next.length === 2) {
        setActiveIndex(null);
        setCompareOpen(true);
      } else {
        showToast('Selected A — pick a second image to compare');
      }
      return next;
    });
  };

  const handleReveal = async (item: MediaItem) => {
    try {
      await appRef.current?.callServerTool({ name: 'reveal_in_folder', arguments: { id: item.id } });
    } catch {
      showToast('Failed to reveal file in folder');
    }
  };

  const handleOpenExternal = async (item: MediaItem) => {
    try {
      await appRef.current?.callServerTool({ name: 'open_media_file', arguments: { id: item.id } });
    } catch {
      showToast('Failed to open file externally');
    }
  };

  const handleOpenInSidePane = async (item: MediaItem) => {
    const mcpApp = appRef.current;
    if (!mcpApp) return;
    try {
      const result = await mcpApp.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri: item.fileUri },
        } as unknown as Parameters<McpApp['request']>[0],
        z.looseObject({ isError: z.boolean().optional() }),
      );
      if (result.isError) {
        showToast('Side pane preview unavailable on this view');
      }
    } catch {
      showToast('Side pane preview is not supported by this host');
    }
  };

  const handleClearSavedAnnotations = async () => {
    const mcpApp = appRef.current;
    if (!mcpApp) return;
    try {
      const res = await mcpApp.callServerTool({ name: 'clear_annotations', arguments: {} });
      const payload = res.structuredContent as unknown as ClearAnnotationsResponse | undefined;
      if (payload?.storage) {
        setAnnotationStats(payload.storage);
      }
      const deleted = payload?.deletedCount ?? 0;
      showToast(
        deleted > 0
          ? `Cleared ${deleted} saved annotation file${deleted === 1 ? '' : 's'}`
          : 'No saved annotation files to clear',
      );
    } catch {
      showToast('Failed to clear saved annotation files');
    }
  };

  const handleSubmitAnnotations = async (
    item: MediaItem,
    annotatedDataUri: string,
    regions: AnnotationRegionInput[],
  ): Promise<boolean> => {
    const mcpApp = appRef.current;
    if (!mcpApp) return false;
    try {
      const res = await mcpApp.callServerTool({
        name: 'save_annotations',
        arguments: {
          sourceId: item.id,
          annotatedImageDataUri: annotatedDataUri,
          regions,
        },
      });
      const saved = res.structuredContent as unknown as SaveAnnotationsResponse | undefined;
      if (res.isError || !saved?.annotatedPath) {
        const msg =
          Array.isArray(res.content) && res.content[0] && 'text' in res.content[0]
            ? String(res.content[0].text)
            : 'Failed to save annotation images';
        showToast(msg);
        return false;
      }

      if (saved.storage) {
        setAnnotationStats(saved.storage);
      }

      const promptText = buildAnnotationPrompt(item, saved);
      const count = saved.regions.length;
      const areaLabel = `${count} area${count === 1 ? '' : 's'}`;

      if (canAttachToChat) {
        const groupLabel = `${item.fileName} (${areaLabel})`;
        const notePreview = saved.regions
          .map((r) => `#${r.index}: ${r.note.trim() || `${r.width}×${r.height}`}`)
          .join(' · ');

        const richContent: Parameters<McpApp['updateModelContext']>[0]['content'] = [
          {
            type: 'text',
            text: promptText,
            _meta: {
              'com.google.antigravity/ui': {
                label: 'Annotation notes',
                description: notePreview,
                group: { label: groupLabel },
              },
            },
          },
          {
            type: 'resource_link',
            uri: `${ANNOTATION_RESOURCE_SCHEME}${saved.annotatedFileName}`,
            name: saved.annotatedFileName,
            title: `Overview (${item.fileName})`,
            mimeType: 'image/png',
          },
          ...saved.regions.map((r) => {
            const shortNote = r.note.trim().slice(0, 42);
            return {
              type: 'resource_link' as const,
              uri: `${ANNOTATION_RESOURCE_SCHEME}${r.fileName}`,
              name: r.fileName,
              title: shortNote ? `#${r.index}: ${shortNote}` : `Region #${r.index} (${r.width}×${r.height})`,
              mimeType: 'image/png',
            };
          }),
        ];

        try {
          await mcpApp.updateModelContext({ content: richContent });
        } catch {
          // Fall back to a single text pill if the host rejects resource_link blocks.
          await mcpApp.updateModelContext({
            content: [
              {
                type: 'text',
                text: promptText,
                _meta: {
                  'com.google.antigravity/ui': {
                    label: groupLabel,
                    description: notePreview,
                  },
                },
              },
            ],
          });
        }
        showToast(`Attached ${areaLabel} from ${item.fileName} to next chat message`);
      } else {
        const copied = await copyToClipboard(promptText);
        showToast(
          copied
            ? `Saved ${areaLabel} and copied prompt — paste into chat`
            : `Saved ${areaLabel} to plugin cache (unable to access clipboard)`,
        );
      }
      return true;
    } catch {
      showToast('Failed to save annotations');
      return false;
    }
  };

  const handleAttachToChat = async (item: MediaItem) => {
    const mcpApp = appRef.current;
    if (!mcpApp || !canAttachToChat) return;
    try {
      await mcpApp.updateModelContext({
        content: [
          {
            type: 'text',
            text: [
              `Attached screenshot from Media Gallery:`,
              `- File: ${item.fileName}`,
              `- Path: ${item.filePath}`,
              `- Category: ${item.category}`,
              `- Project: ${item.projectName}`,
              `- Conversation: ${item.conversationTitle} (${item.conversationId})`,
            ].join('\n'),
            _meta: {
              'com.google.antigravity/ui': {
                label: item.fileName,
                description: `${item.projectName} · ${item.filePath}`,
              },
            },
          },
        ],
      });
      showToast(`Attached ${item.fileName} to next chat message`);
    } catch {
      showToast('Failed to attach screenshot to chat');
    }
  };

  const selectedItems = useMemo(
    () => selectedIds.map((id) => items.find((it) => it.id === id)).filter((it): it is MediaItem => Boolean(it)),
    [items, selectedIds],
  );

  const grouped = useMemo(() => {
    if (!groupByConversation) return null;
    const map = new Map<string, { id: string; title: string; projectName: string; latestMtimeMs: number; items: MediaItem[] }>();
    for (const item of items) {
      const existing = map.get(item.conversationId);
      if (existing) {
        existing.items.push(item);
        if (item.mtimeMs > existing.latestMtimeMs) existing.latestMtimeMs = item.mtimeMs;
      } else {
        map.set(item.conversationId, {
          id: item.conversationId,
          title: item.conversationTitle,
          projectName: item.projectName,
          latestMtimeMs: item.mtimeMs,
          items: [item],
        });
      }
    }
    return [...map.values()];
  }, [groupByConversation, items]);

  const itemIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    items.forEach((it, idx) => m.set(it.id, idx));
    return m;
  }, [items]);

  const activeItem = activeIndex !== null ? items[activeIndex] ?? null : null;

  return (
    <div className={`mg-shell ${selectedIds.length > 0 ? 'mg-has-selection' : ''}`}>
      <Toolbar
        query={query}
        onQueryChange={setQuery}
        activeCategories={activeCategories}
        onToggleCategory={handleToggleCategory}
        onSelectAgentOnly={() => setActiveCategories([...DEFAULT_CATEGORIES])}
        onSelectAllCategories={() => setActiveCategories([...ALL_CATEGORIES])}
        project={project}
        onProjectChange={(value) => {
          setProject(value);
          setConversationId('all');
        }}
        conversationId={conversationId}
        onConversationChange={setConversationId}
        sort={sort}
        onSortChange={setSort}
        groupByConversation={groupByConversation}
        onToggleGroup={() => setGroupByConversation((v) => !v)}
        compact={compact}
        onToggleCompact={() => setCompact((v) => !v)}
        onRefresh={() => void fetchMedia({ offset: 0, append: false, refresh: true })}
        loading={loading}
        totalMatched={total}
        facets={facets}
        stats={stats}
        annotationStats={annotationStats}
        onClearSavedAnnotations={() => void handleClearSavedAnnotations()}
      />

      <main className="mg-scroll">
        {loading && items.length === 0 ? (
          <div className="mg-state">
            <Loader2 size={24} className="mg-spin" />
            <p>Scanning local Antigravity media directories...</p>
          </div>
        ) : error ? (
          <div className="mg-state">
            <h3>Could not load media</h3>
            <p>{error}</p>
            <button
              type="button"
              className="mg-btn mg-btn-primary"
              onClick={() => void fetchMedia({ offset: 0, append: false, refresh: true })}
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="mg-state">
            <Images size={28} />
            <h3>No matching media found</h3>
            <p>Try enabling more category filters, clearing the search query, or refreshing the index.</p>
          </div>
        ) : groupByConversation && grouped ? (
          grouped.map((group) => (
            <section key={group.id} className="mg-group">
              <div className="mg-group-header">
                <div className="mg-group-title" title={`${group.projectName} · ${group.title}`}>
                  <MessageSquare size={13} aria-hidden="true" />
                  <span>{group.title}</span>
                </div>
                <span className="mg-group-meta">
                  {group.projectName} · {group.items.length} · {formatRelativeDate(group.latestMtimeMs)}
                </span>
              </div>
              <div className={`mg-grid ${compact ? 'mg-grid-compact' : ''}`}>
                {group.items.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    selected={selectedIds.includes(item.id)}
                    onOpen={(clicked) => setActiveIndex(itemIndexMap.get(clicked.id) ?? null)}
                    onToggleSelect={handleToggleSelect}
                  />
                ))}
              </div>
            </section>
          ))
        ) : (
          <div className={`mg-grid ${compact ? 'mg-grid-compact' : ''}`}>
            {items.map((item, idx) => (
              <MediaCard
                key={item.id}
                item={item}
                selected={selectedIds.includes(item.id)}
                onOpen={() => setActiveIndex(idx)}
                onToggleSelect={handleToggleSelect}
              />
            ))}
          </div>
        )}

        {items.length > 0 && (
          <div className="mg-pagination">
            <span>
              Showing {items.length.toLocaleString()} of {total.toLocaleString()}
            </span>
            {hasMore && (
              <button
                type="button"
                className="mg-btn"
                disabled={loadingMore}
                onClick={() => void fetchMedia({ offset: items.length, append: true })}
              >
                {loadingMore ? (
                  <>
                    <Loader2 size={13} className="mg-spin" /> Loading...
                  </>
                ) : (
                  `Load ${Math.min(PAGE_SIZE, total - items.length)} more`
                )}
              </button>
            )}
          </div>
        )}
      </main>

      {selectedItems.length > 0 && !compareOpen && (
        <div className="mg-bottom-bar">
          <span>
            {selectedItems.length === 1
              ? '1 selected — pick another to compare'
              : '2 selected'}
          </span>
          {selectedItems.length === 2 && (
            <button
              type="button"
              className="mg-btn mg-btn-primary"
              onClick={() => setCompareOpen(true)}
            >
              <GitCompare size={13} />
              Compare
            </button>
          )}
          <button
            type="button"
            className="mg-btn mg-btn-icon"
            onClick={() => setSelectedIds([])}
            aria-label="Clear selection"
            title="Clear selection"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {activeItem && activeIndex !== null && (
        <Lightbox
          item={activeItem}
          hasPrev={activeIndex > 0}
          hasNext={activeIndex < items.length - 1}
          onPrev={() => setActiveIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
          onNext={() => setActiveIndex((i) => (i !== null && i < items.length - 1 ? i + 1 : i))}
          onClose={() => setActiveIndex(null)}
          canAttachToChat={canAttachToChat}
          annotationStats={annotationStats}
          onAttachToChat={(it) => void handleAttachToChat(it)}
          onSubmitAnnotations={handleSubmitAnnotations}
          onClearSavedAnnotations={handleClearSavedAnnotations}
          onReveal={(it) => void handleReveal(it)}
          onOpenExternal={(it) => void handleOpenExternal(it)}
          onOpenInSidePane={(it) => void handleOpenInSidePane(it)}
          onSelectForCompare={handleSelectForCompareFromLightbox}
          onToast={showToast}
        />
      )}

      {compareOpen && selectedItems.length === 2 && (
        <CompareModal
          left={selectedItems[0]}
          right={selectedItems[1]}
          onClose={() => setCompareOpen(false)}
          onSwap={() => setSelectedIds((prev) => (prev.length === 2 ? [prev[1], prev[0]] : prev))}
        />
      )}

      {toast && (
        <div className="mg-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
