/**
 * Copyright (c) 2026 Murr
 * https://github.com/vtstv/media-gallery-for-antigravity
 * SPDX-License-Identifier: MIT
 */

import type { MediaItem, SaveAnnotationsResponse } from '../shared/protocol';

export interface DraftRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  note: string;
}

export const REGION_COLORS = [
  '#ef4444',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
] as const;

const MAX_OVERVIEW_DIMENSION = 3072;
const MAX_CROP_DIMENSION = 2048;

export function getRegionColor(oneBasedIndex: number): string {
  return REGION_COLORS[(Math.max(1, oneBasedIndex) - 1) % REGION_COLORS.length];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function renderRegionCrop(
  img: HTMLImageElement,
  region: Pick<DraftRegion, 'x' | 'y' | 'width' | 'height'>,
  maxDimension: number = MAX_CROP_DIMENSION,
): string {
  const scale = Math.min(1, maxDimension / Math.max(region.width, region.height));
  const outW = Math.max(1, Math.round(region.width * scale));
  const outH = Math.max(1, Math.round(region.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context for crop rendering.');
  }

  ctx.drawImage(
    img,
    region.x,
    region.y,
    region.width,
    region.height,
    0,
    0,
    outW,
    outH,
  );

  return canvas.toDataURL('image/png');
}

export function renderAnnotatedOverview(
  img: HTMLImageElement,
  regions: readonly DraftRegion[],
): string {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const scale = Math.min(1, MAX_OVERVIEW_DIMENSION / Math.max(natW, natH));
  const outW = Math.max(1, Math.round(natW * scale));
  const outH = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context for annotated overview.');
  }

  ctx.drawImage(img, 0, 0, outW, outH);

  const lineWidth = Math.max(2, Math.round(Math.min(outW, outH) / 360));
  const badgeHeight = Math.max(22, Math.round(Math.min(outW, outH) / 32));
  const fontSize = Math.max(13, Math.round(badgeHeight * 0.6));

  regions.forEach((region, idx) => {
    const num = idx + 1;
    const color = getRegionColor(num);
    const rx = region.x * scale;
    const ry = region.y * scale;
    const rw = region.width * scale;
    const rh = region.height * scale;

    // Subtle tinted fill so each area reads clearly without obscuring UI details.
    ctx.save();
    ctx.fillStyle = `${color}18`;
    ctx.fillRect(rx, ry, rw, rh);

    // Dark outer halo for contrast on light backgrounds.
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = lineWidth + 2;
    ctx.strokeRect(rx, ry, rw, rh);

    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(rx, ry, rw, rh);

    // Numbered badge pinned inside top-left (or slightly above when space permits).
    const label = String(num);
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    const textWidth = ctx.measureText(label).width;
    const badgeWidth = Math.max(badgeHeight, Math.ceil(textWidth + badgeHeight * 0.65));
    const badgeX = Math.max(2, Math.min(outW - badgeWidth - 2, rx));
    const preferredY = ry - badgeHeight - 2;
    const badgeY = preferredY >= 2 ? preferredY : Math.min(outH - badgeHeight - 2, Math.max(2, ry + 2));

    drawRoundedRect(ctx, badgeX, badgeY, badgeWidth, badgeHeight, Math.round(badgeHeight * 0.35));
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2 + 0.5);
    ctx.restore();
  });

  return canvas.toDataURL('image/png');
}

export function buildAnnotationPrompt(
  item: MediaItem,
  saved: SaveAnnotationsResponse,
): string {
  const count = saved.regions.length;
  const lines: string[] = [
    `Annotated screenshot review from Media Gallery (${count} selected region${count === 1 ? '' : 's'}):`,
    `- Source file: ${item.fileName}`,
    `- Original path: ${item.filePath}`,
    `- Annotated overview (numbered boxes): ${saved.annotatedPath}`,
    `- Project: ${item.projectName}`,
    `- Conversation: ${item.conversationTitle} (${item.conversationId})`,
    '',
    'Selected regions to review / refine:',
  ];

  for (const region of saved.regions) {
    const note = region.note.trim() || '(No specific note provided — inspect this region)';
    lines.push(
      `${region.index}. Region #${region.index} [x=${region.x}, y=${region.y}, w=${region.width}, h=${region.height} px]`,
      `   Crop PNG: ${region.filePath}`,
      `   Note: ${note}`,
    );
  }

  lines.push(
    '',
    'Please inspect the annotated overview PNG and each cropped region PNG with read_file to see the exact visual context before making changes.',
  );

  return lines.join('\n');
}

export async function copyPngDataUriToClipboard(dataUri: string): Promise<boolean> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return false;
  }
  try {
    const res = await fetch(dataUri);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}
