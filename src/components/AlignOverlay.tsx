import React, { useRef } from 'react';
import type { PerspectiveQuad } from '../lib/pdf/pageAlignment';

type CornerKey = 'tl' | 'tr' | 'br' | 'bl';

interface AlignOverlayProps {
  mode: 'straighten' | 'perspective';
  quad: PerspectiveQuad;
  onQuadChange: (next: PerspectiveQuad) => void;
}

export const AlignOverlay: React.FC<AlignOverlayProps> = ({
  mode,
  quad,
  onQuadChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragCornerRef = useRef<{ corner: CornerKey; rect: DOMRect } | null>(null);

  if (mode === 'straighten') {
    return (
      <div className="absolute inset-0 z-20 pointer-events-none select-none overflow-hidden">
        {/* Horizontal alignment guide lines */}
        {[12.5, 25, 37.5, 50, 62.5, 75, 87.5].map((pct) => (
          <div
            key={`h-${pct}`}
            className={`absolute left-0 right-0 ${
              pct === 50
                ? 'border-t-2 border-indigo-500/70'
                : 'border-t border-indigo-400/45 border-dashed'
            }`}
            style={{ top: `${pct}%` }}
          />
        ))}
        {/* Vertical alignment guide lines */}
        {[20, 40, 50, 60, 80].map((pct) => (
          <div
            key={`v-${pct}`}
            className={`absolute top-0 bottom-0 ${
              pct === 50
                ? 'border-l-2 border-indigo-500/70'
                : 'border-l border-indigo-400/35 border-dashed'
            }`}
            style={{ left: `${pct}%` }}
          />
        ))}
      </div>
    );
  }

  const startCornerDrag = (corner: CornerKey) => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    dragCornerRef.current = { corner, rect };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragCornerRef.current;
    if (!drag) return;
    e.preventDefault();

    const nx = Math.max(0, Math.min(1, (e.clientX - drag.rect.left) / drag.rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - drag.rect.top) / drag.rect.height));

    onQuadChange({
      ...quad,
      [drag.corner]: { x: nx, y: ny },
    });
  };

  const endCornerDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragCornerRef.current) return;
    dragCornerRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }
  };

  const pTL = `${quad.tl.x * 100},${quad.tl.y * 100}`;
  const pTR = `${quad.tr.x * 100},${quad.tr.y * 100}`;
  const pBR = `${quad.br.x * 100},${quad.br.y * 100}`;
  const pBL = `${quad.bl.x * 100},${quad.bl.y * 100}`;

  const corners: { key: CornerKey; label: string; pt: { x: number; y: number } }[] = [
    { key: 'tl', label: 'TL', pt: quad.tl },
    { key: 'tr', label: 'TR', pt: quad.tr },
    { key: 'br', label: 'BR', pt: quad.br },
    { key: 'bl', label: 'BL', pt: quad.bl },
  ];

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-20 select-none"
      style={{ touchAction: 'none' }}
    >
      {/* SVG Dimmed Backdrop & Quad Outline */}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="w-full h-full pointer-events-none"
      >
        <defs>
          <mask id="align-quad-mask">
            <rect x="0" y="0" width="100" height="100" fill="white" />
            <polygon points={`${pTL} ${pTR} ${pBR} ${pBL}`} fill="black" />
          </mask>
        </defs>

        <rect
          x="0"
          y="0"
          width="100"
          height="100"
          fill="rgba(15, 23, 42, 0.55)"
          mask="url(#align-quad-mask)"
        />

        <polygon
          points={`${pTL} ${pTR} ${pBR} ${pBL}`}
          fill="none"
          stroke="#6366f1"
          strokeWidth="0.7"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* 4 Draggable Corner Pins */}
      {corners.map(({ key, label, pt }) => (
        <div
          key={key}
          onPointerDown={startCornerDrag(key)}
          onPointerMove={handlePointerMove}
          onPointerUp={endCornerDrag}
          onPointerCancel={endCornerDrag}
          title={`Drag ${label} corner onto paper corner`}
          className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white border-[2.5px] border-indigo-600 shadow-lg flex items-center justify-center cursor-grab active:cursor-grabbing hover:scale-110 transition-transform"
          style={{
            left: `${pt.x * 100}%`,
            top: `${pt.y * 100}%`,
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />
        </div>
      ))}
    </div>
  );
};
