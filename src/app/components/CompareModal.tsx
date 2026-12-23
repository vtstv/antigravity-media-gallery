/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import { useEffect, useRef, useState } from 'react';
import { Columns2, Loader2, MoveHorizontal, SlidersHorizontal, X } from 'lucide-react';
import { isSafeMediaDataUri, type MediaItem, type MediaPreviewResponse } from '../../shared/protocol';
import { sharedPreviewLoader } from '../previewLoader';
import { formatFullDate } from '../utils';

interface CompareModalProps {
  left: MediaItem;
  right: MediaItem;
  onClose: () => void;
  onSwap: () => void;
}

export function CompareModal({ left, right, onClose, onSwap }: CompareModalProps) {
  const [mode, setMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [splitPct, setSplitPct] = useState(50);
  const [leftPreview, setLeftPreview] = useState<MediaPreviewResponse | null>(
    () => sharedPreviewLoader.getCached(left.id) ?? null,
  );
  const [rightPreview, setRightPreview] = useState<MediaPreviewResponse | null>(
    () => sharedPreviewLoader.getCached(right.id) ?? null,
  );
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    sharedPreviewLoader
      .load(left.id, true)
      .then((res) => {
        if (!cancelled) setLeftPreview(res);
      })
      .catch(() => undefined);
    sharedPreviewLoader
      .load(right.id, true)
      .then((res) => {
        if (!cancelled) setRightPreview(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [left.id, right.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const updateSplit = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, pct)));
  };

  return (
    <div className="mg-overlay" role="dialog" aria-modal="true" aria-label="Compare screenshots">
      <div className="mg-modal-header">
        <div className="mg-modal-title-group">
          <span className="mg-modal-title">Compare Screenshots</span>
          <span className="mg-modal-subtitle">
            {left.fileName} vs {right.fileName}
          </span>
        </div>

        <div className="mg-modal-actions">
          <button
            type="button"
            className={`mg-modal-btn ${mode === 'side-by-side' ? 'mg-modal-btn-accent' : ''}`}
            onClick={() => setMode('side-by-side')}
          >
            <Columns2 size={13} />
            <span>Side by side</span>
          </button>
          <button
            type="button"
            className={`mg-modal-btn ${mode === 'slider' ? 'mg-modal-btn-accent' : ''}`}
            onClick={() => setMode('slider')}
          >
            <SlidersHorizontal size={13} />
            <span>Split slider</span>
          </button>
          <button type="button" className="mg-modal-btn" onClick={onSwap}>
            <MoveHorizontal size={13} />
            <span>Swap A/B</span>
          </button>
          <button type="button" className="mg-modal-btn" onClick={onClose} aria-label="Close comparison">
            <X size={15} />
          </button>
        </div>
      </div>

      {!isSafeMediaDataUri(leftPreview?.dataUri) || !isSafeMediaDataUri(rightPreview?.dataUri) ? (
        <div className="mg-state" style={{ color: '#e5e7eb', flex: 1 }}>
          <Loader2 size={28} className="mg-spin" />
          <p style={{ color: '#9ca3af' }}>Loading images for comparison...</p>
        </div>
      ) : mode === 'side-by-side' ? (
        <div className="mg-compare-side">
          <div className="mg-compare-pane">
            <div className="mg-compare-label">
              <strong>A:</strong> {left.fileName} · {formatFullDate(left.mtimeMs)}
            </div>
            <div className="mg-compare-img-box">
              <img src={leftPreview.dataUri} alt={left.fileName} />
            </div>
          </div>
          <div className="mg-compare-pane">
            <div className="mg-compare-label">
              <strong>B:</strong> {right.fileName} · {formatFullDate(right.mtimeMs)}
            </div>
            <div className="mg-compare-img-box">
              <img src={rightPreview.dataUri} alt={right.fileName} />
            </div>
          </div>
        </div>
      ) : (
        <div className="mg-slider-wrap">
          <div
            ref={stageRef}
            className="mg-slider-stage"
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSplit(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              updateSplit(e.clientX);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
          >
            {/* Base layer (B) */}
            <div className="mg-slider-layer">
              <img src={rightPreview.dataUri} alt={right.fileName} draggable={false} />
            </div>
            {/* Clipped top layer (A) */}
            <div
              className="mg-slider-layer"
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            >
              <img src={leftPreview.dataUri} alt={left.fileName} draggable={false} />
            </div>
            <div className="mg-slider-handle" style={{ left: `${splitPct}%` }}>
              <div className="mg-slider-knob">
                <MoveHorizontal size={14} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
