/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderOpen,
  GitCompare,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  RotateCcw,
  SquareDashedMousePointer,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ANNOTATION_NOTE_MAX_LENGTH,
  CATEGORY_LABELS,
  isSafeMediaDataUri,
  MAX_ANNOTATION_REGIONS,
  type AnnotationRegionInput,
  type AnnotationStorageStats,
  type MediaItem,
  type MediaPreviewResponse,
} from '../../shared/protocol';
import {
  copyPngDataUriToClipboard,
  getRegionColor,
  renderAnnotatedOverview,
  renderRegionCrop,
  type DraftRegion,
} from '../annotations';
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
  annotationStats: AnnotationStorageStats | null;
  onAttachToChat: (item: MediaItem) => void;
  onSubmitAnnotations: (
    item: MediaItem,
    annotatedDataUri: string,
    regions: AnnotationRegionInput[],
  ) => Promise<boolean>;
  onClearSavedAnnotations: () => Promise<void>;
  onReveal: (item: MediaItem) => void;
  onOpenExternal: (item: MediaItem) => void;
  onOpenInSidePane: (item: MediaItem) => void;
  onSelectForCompare: (item: MediaItem) => void;
  onToast: (message: string) => void;
}

interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const STAGE_PAD_X = 16;
const STAGE_PAD_TOP = 16;
const STAGE_PAD_BOTTOM_ANNOTATE = 64;
const MIN_REGION_DISPLAY_PX = 8;
const POPOVER_EST_WIDTH = 268;
const POPOVER_EST_HEIGHT = 138;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function makeRegionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function computePopoverStyle(
  region: PixelBox,
  naturalSize: { width: number; height: number },
  fittedSize: { width: number; height: number },
): React.CSSProperties {
  const rx = (region.x / naturalSize.width) * fittedSize.width;
  const ry = (region.y / naturalSize.height) * fittedSize.height;
  const rh = (region.height / naturalSize.height) * fittedSize.height;

  const popW = Math.min(POPOVER_EST_WIDTH, Math.max(190, fittedSize.width - 12));
  const maxLeft = Math.max(4, fittedSize.width - popW - 4);
  const left = clamp(rx, 4, maxLeft);

  const spaceBelow = fittedSize.height - (ry + rh);
  const spaceAbove = ry;

  if (spaceBelow >= POPOVER_EST_HEIGHT + 10 || spaceBelow >= spaceAbove) {
    const top = Math.min(Math.max(4, ry + rh + 8), Math.max(4, fittedSize.height - POPOVER_EST_HEIGHT - 4));
    return { left, top, width: popW };
  }

  const bottom = Math.min(
    Math.max(4, fittedSize.height - ry + 8),
    Math.max(4, fittedSize.height - POPOVER_EST_HEIGHT - 4),
  );
  return { left, bottom, width: popW };
}

export function Lightbox({
  item,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  canAttachToChat,
  annotationStats,
  onAttachToChat,
  onSubmitAnnotations,
  onClearSavedAnnotations,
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

  // Annotation mode state
  const [annotateMode, setAnnotateMode] = useState(false);
  const [regions, setRegions] = useState<DraftRegion[]>([]);
  const [activeRegionId, setActiveRegionId] = useState<string | null>(null);
  const [draftBox, setDraftBox] = useState<PixelBox | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const popoverTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setAnnotateMode(false);
    setRegions([]);
    setActiveRegionId(null);
    setDraftBox(null);
    setNaturalSize(null);
    drawStartRef.current = null;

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

  // Track stage inner size so the annotation overlay matches painted image pixels exactly.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const padBottom = annotateMode ? STAGE_PAD_BOTTOM_ANNOTATE : STAGE_PAD_TOP;
      setStageSize({
        width: Math.max(0, rect.width - STAGE_PAD_X * 2),
        height: Math.max(0, rect.height - STAGE_PAD_TOP - padBottom),
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [annotateMode, preview?.dataUri]);

  // Auto-focus inline popover textarea whenever a region opens.
  useEffect(() => {
    if (!activeRegionId) return;
    const raf = window.requestAnimationFrame(() => {
      popoverTextareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeRegionId]);

  const canAnnotate =
    item.kind === 'image' && !loading && !error && !preview?.tooLarge && isSafeMediaDataUri(preview?.dataUri);

  const toggleAnnotateMode = useCallback(() => {
    if (!canAnnotate) return;
    setAnnotateMode((prev) => {
      const next = !prev;
      if (next) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else {
        drawStartRef.current = null;
        setDraftBox(null);
        setActiveRegionId(null);
      }
      return next;
    });
  }, [canAnnotate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (drawStartRef.current) {
          drawStartRef.current = null;
          setDraftBox(null);
          return;
        }
        if (activeRegionId) {
          setActiveRegionId(null);
          return;
        }
        onClose();
        return;
      }

      if (isTyping) return;

      if ((e.key === 'a' || e.key === 'A') && canAnnotate && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleAnnotateMode();
        return;
      }

      if (e.key === 'ArrowLeft' && hasPrev && !annotateMode) {
        onPrev();
      } else if (e.key === 'ArrowRight' && hasNext && !annotateMode) {
        onNext();
      } else if (!annotateMode && (e.key === '+' || e.key === '=')) {
        setZoom((z) => Math.min(5, +(z * 1.25).toFixed(2)));
      } else if (!annotateMode && e.key === '-') {
        setZoom((z) => Math.max(0.5, +(z / 1.25).toFixed(2)));
      } else if (!annotateMode && e.key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeRegionId, annotateMode, canAnnotate, hasNext, hasPrev, onClose, onNext, onPrev, toggleAnnotateMode]);

  const fittedSize = useMemo(() => {
    if (!naturalSize || stageSize.width <= 0 || stageSize.height <= 0) return null;
    const scale = Math.min(stageSize.width / naturalSize.width, stageSize.height / naturalSize.height);
    if (!Number.isFinite(scale) || scale <= 0) return null;
    return {
      width: Math.max(1, Math.floor(naturalSize.width * scale)),
      height: Math.max(1, Math.floor(naturalSize.height * scale)),
    };
  }, [naturalSize, stageSize]);

  const pointToNaturalCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const overlay = overlayRef.current;
    const img = imgRef.current;
    if (!overlay || !img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((clientY - rect.top) / rect.height, 0, 1);
    return {
      x: Math.round(nx * img.naturalWidth),
      y: Math.round(ny * img.naturalHeight),
    };
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('.mg-region-box') || target.closest('.mg-region-popover')) return;

    if (activeRegionId) {
      setActiveRegionId(null);
    }

    if (regions.length >= MAX_ANNOTATION_REGIONS) {
      onToast(`Maximum ${MAX_ANNOTATION_REGIONS} regions per screenshot`);
      return;
    }

    const pt = pointToNaturalCoords(e.clientX, e.clientY);
    if (!pt) return;

    drawStartRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = drawStartRef.current;
    if (!start) return;
    const pt = pointToNaturalCoords(e.clientX, e.clientY);
    if (!pt) return;
    setDraftBox({
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      width: Math.abs(pt.x - start.x),
      height: Math.abs(pt.y - start.y),
    });
  };

  const finishDrawing = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = drawStartRef.current;
    if (!start) return;
    drawStartRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture was already released.
    }

    const pt = pointToNaturalCoords(e.clientX, e.clientY);
    const overlay = overlayRef.current;
    const img = imgRef.current;
    setDraftBox(null);

    if (!pt || !overlay || !img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;

    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);

    const rect = overlay.getBoundingClientRect();
    const dispW = (width / img.naturalWidth) * rect.width;
    const dispH = (height / img.naturalHeight) * rect.height;
    if (dispW < MIN_REGION_DISPLAY_PX || dispH < MIN_REGION_DISPLAY_PX || width < 2 || height < 2) {
      return;
    }

    const newId = makeRegionId();
    const nextRegion: DraftRegion = {
      id: newId,
      x,
      y,
      width,
      height,
      note: '',
    };

    setRegions((prev) => [...prev, nextRegion]);
    setActiveRegionId(newId);
  };

  const handleDeleteRegion = (id: string) => {
    setRegions((prev) => prev.filter((r) => r.id !== id));
    setActiveRegionId((prev) => (prev === id ? null : prev));
  };

  const handleNoteChange = (id: string, note: string) => {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, note } : r)));
  };

  const handleSubmitAnnotations = async () => {
    const img = imgRef.current;
    if (!img || regions.length === 0 || submitting) return;

    setSubmitting(true);
    try {
      const annotatedDataUri = renderAnnotatedOverview(img, regions);
      const regionPayloads: AnnotationRegionInput[] = regions.map((region, idx) => ({
        index: idx + 1,
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
        note: region.note,
        cropDataUri: renderRegionCrop(img, region),
      }));

      const ok = await onSubmitAnnotations(item, annotatedDataUri, regionPayloads);
      if (ok && canAttachToChat) {
        setAnnotateMode(false);
        setRegions([]);
        setActiveRegionId(null);
      }
    } catch {
      onToast('Failed to render annotated screenshot');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyAnnotatedImage = async () => {
    const img = imgRef.current;
    if (!img || regions.length === 0) return;
    try {
      const annotatedDataUri = renderAnnotatedOverview(img, regions);
      const ok = await copyPngDataUriToClipboard(annotatedDataUri);
      onToast(
        ok
          ? 'Annotated image copied — paste into chat with Ctrl+V'
          : 'Clipboard image copy is blocked in this view; use Save & copy prompt',
      );
    } catch {
      onToast('Failed to copy annotated image');
    }
  };

  const handleClearSaved = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await onClearSavedAnnotations();
    } finally {
      setClearing(false);
    }
  };

  const handleCopyPath = async () => {
    const ok = await copyToClipboard(item.filePath);
    onToast(ok ? 'File path copied' : 'Unable to copy path');
  };

  const toPercentStyle = (box: PixelBox): React.CSSProperties | undefined => {
    if (!naturalSize || naturalSize.width <= 0 || naturalSize.height <= 0) return undefined;
    return {
      left: `${(box.x / naturalSize.width) * 100}%`,
      top: `${(box.y / naturalSize.height) * 100}%`,
      width: `${(box.width / naturalSize.width) * 100}%`,
      height: `${(box.height / naturalSize.height) * 100}%`,
    };
  };

  const activeRegionIndex = activeRegionId ? regions.findIndex((r) => r.id === activeRegionId) : -1;
  const activeRegion = activeRegionIndex >= 0 ? regions[activeRegionIndex] : null;

  return (
    <div className="mg-overlay" role="dialog" aria-modal="true" aria-label={item.fileName}>
      <div className="mg-modal-header">
        <div className="mg-modal-title-group">
          <span className="mg-modal-title" title={item.fileName}>
            {item.fileName}
          </span>
          <span className="mg-modal-subtitle">
            {CATEGORY_LABELS[item.category]} · {formatBytes(item.sizeBytes)}
            {naturalSize ? ` · ${naturalSize.width}×${naturalSize.height}` : ''}
          </span>
        </div>

        <div className="mg-modal-actions">
          {item.kind === 'image' && (
            <>
              <button
                type="button"
                className={`mg-modal-btn ${annotateMode ? 'mg-modal-btn-active' : ''}`}
                disabled={!canAnnotate}
                onClick={toggleAnnotateMode}
                title="Select regions and add notes directly on the image (A)"
              >
                <SquareDashedMousePointer size={14} />
                <span>Annotate</span>
                {regions.length > 0 && <span className="mg-btn-badge">{regions.length}</span>}
              </button>

              {!annotateMode && (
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
        ref={stageRef}
        className="mg-lightbox-stage"
        style={annotateMode ? { paddingBottom: STAGE_PAD_BOTTOM_ANNOTATE } : undefined}
        onWheel={(e) => {
          if (item.kind !== 'image' || annotateMode) return;
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          setZoom((z) => Math.min(5, Math.max(0.5, +(z * factor).toFixed(2))));
        }}
        onMouseDown={(e) => {
          if (item.kind !== 'image' || annotateMode || zoom <= 1) return;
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
          if (!annotateMode && e.target === e.currentTarget) onClose();
        }}
      >
        {!annotateMode && (
          <button
            type="button"
            className="mg-nav-arrow mg-nav-prev"
            disabled={!hasPrev}
            onClick={onPrev}
            aria-label="Previous item"
          >
            <ChevronLeft size={20} />
          </button>
        )}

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
        ) : isSafeMediaDataUri(preview?.dataUri) && annotateMode ? (
          <>
            <div
              className="mg-annotate-frame"
              style={fittedSize ? { width: fittedSize.width, height: fittedSize.height } : undefined}
            >
              <img
                ref={imgRef}
                src={preview.dataUri}
                alt={item.fileName}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                }}
              />
              <div
                ref={overlayRef}
                className="mg-annotate-overlay"
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={finishDrawing}
                onPointerCancel={finishDrawing}
                role="application"
                aria-label="Drag to select regions and annotate directly on the screenshot"
              >
                {regions.map((region, idx) => {
                  const num = idx + 1;
                  const color = getRegionColor(num);
                  const isActive = region.id === activeRegionId;
                  const nearBottom = naturalSize ? (region.y + region.height) / naturalSize.height > 0.85 : false;
                  const trimmedNote = region.note.trim();

                  return (
                    <div
                      key={region.id}
                      className={`mg-region-box ${isActive ? 'mg-region-box-active' : ''}`}
                      style={{
                        ...toPercentStyle(region),
                        '--region-color': color,
                      } as React.CSSProperties}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveRegionId(region.id);
                      }}
                    >
                      <span className="mg-region-badge">{num}</span>
                      {!isActive && trimmedNote && (
                        <span
                          className={`mg-region-tag ${nearBottom ? 'mg-region-tag-above' : ''}`}
                          title={trimmedNote}
                        >
                          {trimmedNote}
                        </span>
                      )}
                    </div>
                  );
                })}

                {draftBox && draftBox.width > 0 && draftBox.height > 0 && (
                  <div className="mg-region-box mg-region-box-draft" style={toPercentStyle(draftBox)}>
                    <span className="mg-region-dims">
                      {draftBox.width}×{draftBox.height} px
                    </span>
                  </div>
                )}

                {activeRegion && naturalSize && fittedSize && (
                  <div
                    className="mg-region-popover"
                    style={{
                      ...computePopoverStyle(activeRegion, naturalSize, fittedSize),
                      '--region-color': getRegionColor(activeRegionIndex + 1),
                    } as React.CSSProperties}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="mg-region-popover-head">
                      <span className="mg-region-card-num">{activeRegionIndex + 1}</span>
                      <span className="mg-region-card-coords">
                        {activeRegion.x},{activeRegion.y} · {activeRegion.width}×{activeRegion.height}
                      </span>
                      <button
                        type="button"
                        className="mg-region-card-del"
                        onClick={() => handleDeleteRegion(activeRegion.id)}
                        title={`Remove region #${activeRegionIndex + 1}`}
                        aria-label={`Remove region ${activeRegionIndex + 1}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <textarea
                      ref={popoverTextareaRef}
                      className="mg-region-note"
                      maxLength={ANNOTATION_NOTE_MAX_LENGTH}
                      placeholder="What should be fixed or refined here?"
                      value={activeRegion.note}
                      onChange={(e) => handleNoteChange(activeRegion.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          setActiveRegionId(null);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setActiveRegionId(null);
                        }
                      }}
                    />
                    <div className="mg-region-popover-actions">
                      <span className="mg-region-popover-hint">Enter — done · Shift+Enter — newline</span>
                      <button
                        type="button"
                        className="mg-region-popover-done"
                        onClick={() => setActiveRegionId(null)}
                      >
                        <Check size={12} />
                        <span>Done</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mg-annotate-bar" onClick={(e) => e.stopPropagation()}>
              <span className="mg-annotate-bar-count">
                {regions.length === 0
                  ? 'Drag a rectangle to annotate'
                  : `${regions.length}/${MAX_ANNOTATION_REGIONS} region${regions.length === 1 ? '' : 's'}`}
              </span>

              {regions.length > 0 && (
                <>
                  <button
                    type="button"
                    className="mg-link-btn"
                    onClick={() => {
                      setRegions([]);
                      setActiveRegionId(null);
                    }}
                  >
                    Clear
                  </button>
                  <span className="mg-annotate-bar-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="mg-modal-btn mg-modal-btn-accent"
                    disabled={submitting}
                    onClick={() => void handleSubmitAnnotations()}
                  >
                    {submitting ? (
                      <Loader2 size={13} className="mg-spin" />
                    ) : canAttachToChat ? (
                      <MessageSquarePlus size={13} />
                    ) : (
                      <Copy size={13} />
                    )}
                    <span>{canAttachToChat ? 'Attach to chat' : 'Save & copy prompt'}</span>
                  </button>
                  {!canAttachToChat && (
                    <button
                      type="button"
                      className="mg-modal-btn"
                      disabled={submitting}
                      onClick={() => void handleCopyAnnotatedImage()}
                      title="Copy annotated PNG to clipboard (Ctrl+V in chat)"
                      aria-label="Copy annotated PNG to clipboard"
                    >
                      <ImageIcon size={13} />
                    </button>
                  )}
                </>
              )}

              {annotationStats && annotationStats.fileCount > 0 && (
                <>
                  <span className="mg-annotate-bar-sep" aria-hidden="true" />
                  <span className="mg-annotate-bar-storage">
                    Saved {annotationStats.fileCount}/{annotationStats.maxFiles}
                  </span>
                  <button
                    type="button"
                    className="mg-link-btn"
                    disabled={clearing}
                    onClick={() => void handleClearSaved()}
                    title={`Auto-cleaned after ${annotationStats.ttlDays} days or ${annotationStats.maxFiles} files`}
                  >
                    <Trash2 size={11} />
                    <span>{clearing ? 'Clearing...' : 'Clear saved'}</span>
                  </button>
                </>
              )}
            </div>
          </>
        ) : isSafeMediaDataUri(preview?.dataUri) ? (
          <img
            ref={imgRef}
            src={preview.dataUri}
            alt={item.fileName}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
            }}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              cursor: zoom > 1 ? 'grab' : 'default',
            }}
          />
        ) : null}

        {!annotateMode && (
          <button
            type="button"
            className="mg-nav-arrow mg-nav-next"
            disabled={!hasNext}
            onClick={onNext}
            aria-label="Next item"
          >
            <ChevronRight size={20} />
          </button>
        )}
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
          {canAttachToChat && !annotateMode && (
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
