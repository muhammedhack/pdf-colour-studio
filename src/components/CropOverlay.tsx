import React, { useRef } from 'react';
import type { NormalizedCropBox } from '../lib/pdf/pdfPageEditor';

type DragMode = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface CropOverlayProps {
  crop: NormalizedCropBox;
  onChange: (next: NormalizedCropBox) => void;
}

const MIN_SPAN = 0.06;

export const CropOverlay: React.FC<CropOverlayProps> = ({ crop, onChange }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startCrop: NormalizedCropBox;
    rect: DOMRect;
  } | null>(null);

  const startDrag = (mode: DragMode) => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      rect,
    };

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.preventDefault();

    const dx = (e.clientX - drag.startX) / drag.rect.width;
    const dy = (e.clientY - drag.startY) / drag.rect.height;
    const s = drag.startCrop;
    let { left, top, right, bottom } = s;

    if (drag.mode === 'move') {
      const w = s.right - s.left;
      const h = s.bottom - s.top;
      left = Math.max(0, Math.min(1 - w, s.left + dx));
      top = Math.max(0, Math.min(1 - h, s.top + dy));
      right = left + w;
      bottom = top + h;
    } else {
      if (drag.mode.includes('w')) {
        left = Math.max(0, Math.min(s.right - MIN_SPAN, s.left + dx));
      }
      if (drag.mode.includes('e')) {
        right = Math.min(1, Math.max(s.left + MIN_SPAN, s.right + dx));
      }
      if (drag.mode.includes('n')) {
        top = Math.max(0, Math.min(s.bottom - MIN_SPAN, s.top + dy));
      }
      if (drag.mode.includes('s')) {
        bottom = Math.min(1, Math.max(s.top + MIN_SPAN, s.bottom + dy));
      }
    }

    onChange({ left, top, right, bottom });
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }
  };

  const leftPct = crop.left * 100;
  const topPct = crop.top * 100;
  const widthPct = (crop.right - crop.left) * 100;
  const heightPct = (crop.bottom - crop.top) * 100;
  const rightDimPct = (1 - crop.right) * 100;
  const bottomDimPct = (1 - crop.bottom) * 100;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-20 select-none"
      style={{ touchAction: 'none' }}
    >
      {/* Dimmed regions outside the crop selection */}
      <div
        className="absolute left-0 right-0 top-0 bg-slate-950/55 pointer-events-none"
        style={{ height: `${topPct}%` }}
      />
      <div
        className="absolute left-0 right-0 bottom-0 bg-slate-950/55 pointer-events-none"
        style={{ height: `${bottomDimPct}%` }}
      />
      <div
        className="absolute left-0 bg-slate-950/55 pointer-events-none"
        style={{ top: `${topPct}%`, height: `${heightPct}%`, width: `${leftPct}%` }}
      />
      <div
        className="absolute right-0 bg-slate-950/55 pointer-events-none"
        style={{ top: `${topPct}%`, height: `${heightPct}%`, width: `${rightDimPct}%` }}
      />

      {/* Active Crop Box */}
      <div
        onPointerDown={startDrag('move')}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute border-2 border-indigo-400 shadow-[0_0_0_1px_rgba(255,255,255,0.8)] cursor-move"
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
      >
        {/* Rule-of-thirds alignment grid */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-1/3 left-0 right-0 border-t border-white/40" />
          <div className="absolute top-2/3 left-0 right-0 border-t border-white/40" />
          <div className="absolute left-1/3 top-0 bottom-0 border-l border-white/40" />
          <div className="absolute left-2/3 top-0 bottom-0 border-l border-white/40" />
        </div>

        {/* Live Crop Percentage Pill */}
        <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[10px] font-mono font-semibold pointer-events-none shadow-xs">
          {Math.round(widthPct)}% × {Math.round(heightPct)}%
        </div>

        {/* 4 Corner Resize Handles */}
        <div
          onPointerDown={startDrag('nw')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute -top-2 -left-2 w-4 h-4 rounded-sm bg-white border-2 border-indigo-600 shadow cursor-nwse-resize"
        />
        <div
          onPointerDown={startDrag('ne')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute -top-2 -right-2 w-4 h-4 rounded-sm bg-white border-2 border-indigo-600 shadow cursor-nesw-resize"
        />
        <div
          onPointerDown={startDrag('sw')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute -bottom-2 -left-2 w-4 h-4 rounded-sm bg-white border-2 border-indigo-600 shadow cursor-nesw-resize"
        />
        <div
          onPointerDown={startDrag('se')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute -bottom-2 -right-2 w-4 h-4 rounded-sm bg-white border-2 border-indigo-600 shadow cursor-nwse-resize"
        />

        {/* 4 Edge Midpoint Handles */}
        <div
          onPointerDown={startDrag('n')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-7 h-3 rounded-full bg-white border-2 border-indigo-600 shadow cursor-ns-resize"
        />
        <div
          onPointerDown={startDrag('s')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-7 h-3 rounded-full bg-white border-2 border-indigo-600 shadow cursor-ns-resize"
        />
        <div
          onPointerDown={startDrag('w')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-3 h-7 rounded-full bg-white border-2 border-indigo-600 shadow cursor-ew-resize"
        />
        <div
          onPointerDown={startDrag('e')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-3 h-7 rounded-full bg-white border-2 border-indigo-600 shadow cursor-ew-resize"
        />
      </div>
    </div>
  );
};
