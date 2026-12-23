/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Film, ImageOff, Loader2 } from 'lucide-react';
import { CATEGORY_LABELS, isSafeMediaDataUri, type MediaItem, type MediaPreviewResponse } from '../../shared/protocol';
import { sharedPreviewLoader } from '../previewLoader';
import { CATEGORY_COLORS, formatBytes, formatRelativeDate } from '../utils';

interface MediaCardProps {
  item: MediaItem;
  selected: boolean;
  onOpen: (item: MediaItem) => void;
  onToggleSelect: (item: MediaItem) => void;
}

export function MediaCard({ item, selected, onOpen, onToggleSelect }: MediaCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<MediaPreviewResponse | null>(() =>
    item.kind === 'image' ? sharedPreviewLoader.getCached(item.id) ?? null : null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item.kind === 'video') return;
    const el = cardRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [item.kind]);

  useEffect(() => {
    if (item.kind !== 'image' || !visible || preview) return;
    let cancelled = false;
    sharedPreviewLoader
      .load(item.id)
      .then((res) => {
        if (cancelled) return;
        if (res.error) {
          setError(res.error);
        } else {
          setPreview(res);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Preview unavailable');
      });

    return () => {
      cancelled = true;
    };
  }, [item.id, item.kind, visible, preview]);

  return (
    <div
      ref={cardRef}
      className={`mg-card ${selected ? 'mg-card-selected' : ''}`}
      onClick={() => onOpen(item)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(item);
        }
      }}
    >
      <div className="mg-card-media">
        {item.kind === 'video' ? (
          <div className="mg-card-placeholder">
            <Film size={24} />
            <span>{item.ext.slice(1).toUpperCase()} · {formatBytes(item.sizeBytes)}</span>
          </div>
        ) : isSafeMediaDataUri(preview?.dataUri) ? (
          <img src={preview.dataUri} alt={item.fileName} loading="lazy" />
        ) : preview?.tooLarge ? (
          <div className="mg-card-placeholder">
            <ImageOff size={18} />
            <span>Large file ({formatBytes(item.sizeBytes)})</span>
          </div>
        ) : error ? (
          <div className="mg-card-placeholder">
            <ImageOff size={18} />
            <span>Preview failed</span>
          </div>
        ) : (
          <div className="mg-card-placeholder">
            <Loader2 size={18} className="mg-spin" />
          </div>
        )}

        <span className="mg-card-badge">
          <span
            className="mg-card-badge-dot"
            style={{ background: CATEGORY_COLORS[item.category] }}
            aria-hidden="true"
          />
          {CATEGORY_LABELS[item.category]}
        </span>

        {item.kind === 'image' && (
          <button
            type="button"
            className="mg-card-check"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(item);
            }}
            title={selected ? 'Deselect for comparison' : 'Select for comparison'}
            aria-label={selected ? 'Deselect for comparison' : 'Select for comparison'}
          >
            {selected && <Check size={13} strokeWidth={3} />}
          </button>
        )}
      </div>

      <div className="mg-card-body">
        <div className="mg-card-name" title={item.fileName}>
          {item.fileName}
        </div>
        <div className="mg-card-meta" title={`${item.projectName} · ${item.conversationTitle}`}>
          {item.projectName} · {formatRelativeDate(item.mtimeMs)}
        </div>
      </div>
    </div>
  );
}
