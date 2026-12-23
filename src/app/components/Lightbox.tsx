/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderOpen,
  GitCompare,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CATEGORY_LABELS, isSafeMediaDataUri, type MediaItem, type MediaPreviewResponse } from '../../shared/protocol';
import { sharedPreviewLoader } from '../previewLoader';
import { copyToClipboard, formatBytes, formatFullDate } from '../utils';

interface LightboxProps {
  item: MediaItem;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  canAttachToChat: boolean;
  onAttachToChat: (item: MediaItem) => void;
  onReveal: (item: MediaItem) => void;
  onOpenExternal: (item: MediaItem) => void;
  onOpenInSidePane: (item: MediaItem) => void;
  onSelectForCompare: (item: MediaItem) => void;
  onToast: (message: string) => void;
}

export function Lightbox({
  item,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  canAttachToChat,
  onAttachToChat,
  onReveal,
  onOpenExternal,
  onOpenInSidePane,
  onSelectForCompare,
  onToast,
}: LightboxProps) {
  const [preview, setPreview] = useState<MediaPreviewResponse | null>(() =>
    sharedPreviewLoader.getCached(item.id) ?? null,
  );
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; originX: number; originY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const cached = sharedPreviewLoader.getCached(item.id);
    if (cached) {
      setPreview(cached);
      setLoading(false);
      setError(cached.error ?? null);
      return;
    }

    let cancelled = false;
    setPreview(null);
    setLoading(true);
    setError(null);

    sharedPreviewLoader
      .load(item.id, true)
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
        setError(res.error ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load media');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && hasPrev) {
        onPrev();
      } else if (e.key === 'ArrowRight' && hasNext) {
        onNext();
      } else if (e.key === '+' || e.key === '=') {
        setZoom((z) => Math.min(5, +(z * 1.25).toFixed(2)));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.5, +(z / 1.25).toFixed(2)));
      } else if (e.key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasNext, hasPrev, onClose, onNext, onPrev]);

  const handleCopyPath = async () => {
    const ok = await copyToClipboard(item.filePath);
    onToast(ok ? 'File path copied' : 'Unable to copy path');
  };

  return (
    <div className="mg-overlay" role="dialog" aria-modal="true" aria-label={item.fileName}>
      <div className="mg-modal-header">
        <div className="mg-modal-title-group">
          <span className="mg-modal-title" title={item.fileName}>
            {item.fileName}
          </span>
          <span className="mg-modal-subtitle">
            {CATEGORY_LABELS[item.category]} · {formatBytes(item.sizeBytes)}
          </span>
        </div>

        <div className="mg-modal-actions">
          {item.kind === 'image' && (
            <>
              <button
                type="button"
                className="mg-modal-btn"
                onClick={() => setZoom((z) => Math.max(0.5, +(z / 1.25).toFixed(2)))}
                title="Zoom out (-)"
                aria-label="Zoom out"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                className="mg-modal-btn"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title="Reset zoom (0)"
                aria-label="Reset zoom"
              >
                <RotateCcw size={13} />
                <span>{Math.round(zoom * 100)}%</span>
              </button>
              <button
                type="button"
                className="mg-modal-btn"
                onClick={() => setZoom((z) => Math.min(5, +(z * 1.25).toFixed(2)))}
                title="Zoom in (+)"
                aria-label="Zoom in"
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                className="mg-modal-btn"
                onClick={() => onSelectForCompare(item)}
                title="Add to compare"
              >
                <GitCompare size={13} />
                <span>Compare</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="mg-modal-btn"
            onClick={onClose}
            aria-label="Close preview"
            title="Close (Esc)"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div
        className="mg-lightbox-stage"
        onWheel={(e) => {
          if (item.kind !== 'image') return;
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          setZoom((z) => Math.min(5, Math.max(0.5, +(z * factor).toFixed(2))));
        }}
        onMouseDown={(e) => {
          if (item.kind !== 'image' || zoom <= 1) return;
          dragRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            originX: pan.x,
            originY: pan.y,
          };
        }}
        onMouseMove={(e) => {
          if (!dragRef.current.active) return;
          setPan({
            x: dragRef.current.originX + (e.clientX - dragRef.current.startX),
            y: dragRef.current.originY + (e.clientY - dragRef.current.startY),
          });
        }}
        onMouseUp={() => {
          dragRef.current.active = false;
        }}
        onMouseLeave={() => {
          dragRef.current.active = false;
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <button
          type="button"
          className="mg-nav-arrow mg-nav-prev"
          disabled={!hasPrev}
          onClick={onPrev}
          aria-label="Previous item"
        >
          <ChevronLeft size={20} />
        </button>

        {loading ? (
          <Loader2 size={28} color="#fff" className="mg-spin" />
        ) : error ? (
          <div className="mg-state" style={{ color: '#e5e7eb' }}>
            <h3>Unable to load preview</h3>
            <p style={{ color: '#9ca3af' }}>{error}</p>
            <button type="button" className="mg-modal-btn" onClick={() => onOpenExternal(item)}>
              <ExternalLink size={14} /> Open in default viewer
            </button>
          </div>
        ) : preview?.tooLarge ? (
          <div className="mg-state" style={{ color: '#e5e7eb' }}>
            <h3>File exceeds inline preview limit ({formatBytes(preview.maxAllowedBytes)})</h3>
            <p style={{ color: '#9ca3af' }}>
              This file is {formatBytes(item.sizeBytes)}. Open it externally or reveal it in your file manager.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="mg-modal-btn mg-modal-btn-accent" onClick={() => onOpenExternal(item)}>
                <ExternalLink size={14} /> Open externally
              </button>
              <button type="button" className="mg-modal-btn" onClick={() => onReveal(item)}>
                <FolderOpen size={14} /> Reveal in folder
              </button>
            </div>
          </div>
        ) : isSafeMediaDataUri(preview?.dataUri) && item.kind === 'video' ? (
          <video src={preview.dataUri} controls autoPlay />
        ) : isSafeMediaDataUri(preview?.dataUri) ? (
          <img
            src={preview.dataUri}
            alt={item.fileName}
            draggable={false}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              cursor: zoom > 1 ? 'grab' : 'default',
            }}
          />
        ) : null}

        <button
          type="button"
          className="mg-nav-arrow mg-nav-next"
          disabled={!hasNext}
          onClick={onNext}
          aria-label="Next item"
        >
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="mg-lightbox-footer">
        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
          <div className="mg-meta-line">
            <strong>{item.projectName}</strong>
            <span>·</span>
            <span>{item.conversationTitle}</span>
            <span>·</span>
            <span>{formatFullDate(item.mtimeMs)}</span>
          </div>
          <div className="mg-meta-path">{item.filePath}</div>
        </div>

        <div className="mg-modal-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="mg-modal-btn" onClick={handleCopyPath}>
            <Copy size={13} />
            <span>Copy path</span>
          </button>
          <button type="button" className="mg-modal-btn" onClick={() => onReveal(item)}>
            <FolderOpen size={13} />
            <span>Reveal</span>
          </button>
          <button type="button" className="mg-modal-btn" onClick={() => onOpenExternal(item)}>
            <ExternalLink size={13} />
            <span>Open</span>
          </button>
          <button type="button" className="mg-modal-btn" onClick={() => onOpenInSidePane(item)}>
            <Maximize2 size={13} />
            <span>Side pane</span>
          </button>
          {canAttachToChat && (
            <button
              type="button"
              className="mg-modal-btn mg-modal-btn-accent"
              onClick={() => onAttachToChat(item)}
            >
              <MessageSquarePlus size={13} />
              <span>Attach to chat</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
