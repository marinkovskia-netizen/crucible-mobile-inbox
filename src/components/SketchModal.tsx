import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, Trash2, Undo2, X } from 'lucide-react';
import { DraftAttachment } from '../types';
import { MAX_IMAGE_EDGE_PX, processImageBlob } from '../lib/media';

interface Point {
  x: number; // normalized 0..1 relative to canvas width
  y: number; // normalized 0..1 relative to canvas height
}

interface Stroke {
  color: string;
  widthRatio: number; // relative to min(width, height)
  points: Point[];
}

const INK_COLORS = [
  { id: 'cyan', label: 'Cyan', hex: '#9BF2FF' },
  { id: 'chalk', label: 'White', hex: '#F8FAFC' },
  { id: 'amber', label: 'Orange', hex: '#FB923C' },
] as const;

const BRUSH_SIZES = [
  { id: 'fine', label: 'Fine', ratio: 0.0055 },
  { id: 'med', label: 'Med', ratio: 0.011 },
  { id: 'bold', label: 'Bold', ratio: 0.02 },
] as const;

interface SketchModalProps {
  open: boolean;
  initialBackground?: DraftAttachment | null;
  availablePhotos: DraftAttachment[];
  onClose: () => void;
  onSave: (attachment: DraftAttachment, replacedLocalId?: string) => void;
}

export const SketchModal: React.FC<SketchModalProps> = ({
  open,
  initialBackground,
  availablePhotos,
  onClose,
  onSave,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);

  const [color, setColor] = useState<string>(INK_COLORS[0].hex);
  const [brushRatio, setBrushRatio] = useState<number>(BRUSH_SIZES[1].ratio);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);

  const [bgImage, setBgImage] = useState<HTMLImageElement | null>(null);
  const [bgSourceId, setBgSourceId] = useState<string | undefined>(undefined);
  const bgObjectUrlRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 600 });

  const loadBackgroundFromBlob = useCallback((blob: Blob, sourceLocalId?: string) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      if (bgObjectUrlRef.current) {
        URL.revokeObjectURL(bgObjectUrlRef.current);
      }
      bgObjectUrlRef.current = url;
      setBgImage(img);
      setBgSourceId(sourceLocalId);
      setErrorMsg(null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setErrorMsg('Could not load background screenshot.');
    };
    img.src = url;
  }, []);

  useEffect(() => {
    if (!open) {
      setStrokes([]);
      activeStrokeRef.current = null;
      isDrawingRef.current = false;
      setBgImage(null);
      setBgSourceId(undefined);
      setErrorMsg(null);
      if (bgObjectUrlRef.current) {
        URL.revokeObjectURL(bgObjectUrlRef.current);
        bgObjectUrlRef.current = null;
      }
      return;
    }

    if (initialBackground) {
      loadBackgroundFromBlob(initialBackground.blob, initialBackground.localId);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, initialBackground, loadBackgroundFromBlob, onClose]);

  // Fit canvas aspect ratio neatly to viewport or background image
  useEffect(() => {
    if (!open) return;

    const updateDimensions = () => {
      const box = containerRef.current;
      if (!box) return;
      const maxW = Math.max(240, box.clientWidth - 16);
      const maxH = Math.max(240, box.clientHeight - 16);

      if (bgImage && bgImage.naturalWidth > 0 && bgImage.naturalHeight > 0) {
        const aspect = bgImage.naturalWidth / bgImage.naturalHeight;
        let w = maxW;
        let h = w / aspect;
        if (h > maxH) {
          h = maxH;
          w = h * aspect;
        }
        setCanvasSize({ width: Math.round(w), height: Math.round(h) });
      } else {
        setCanvasSize({ width: Math.round(maxW), height: Math.round(maxH) });
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, [open, bgImage]);

  const redraw = useCallback(
    (strokeList: Stroke[], inProgress: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const displayW = canvasSize.width;
      const displayH = canvasSize.height;
      const pixelW = Math.round(displayW * dpr);
      const pixelH = Math.round(displayH * dpr);

      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Base surface
      ctx.fillStyle = '#0F1720';
      ctx.fillRect(0, 0, displayW, displayH);

      if (bgImage) {
        ctx.drawImage(bgImage, 0, 0, displayW, displayH);
      } else {
        // Subtle architectural dot grid for freehand sketches
        ctx.fillStyle = 'rgba(155, 242, 255, 0.08)';
        const step = 28;
        for (let y = step; y < displayH; y += step) {
          for (let x = step; x < displayW; x += step) {
            ctx.fillRect(x, y, 1.5, 1.5);
          }
        }
      }

      const minDim = Math.min(displayW, displayH);
      const drawStroke = (s: Stroke) => {
        if (s.points.length === 0) return;
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = Math.max(2, s.widthRatio * minDim);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (s.points.length === 1) {
          const p = s.points[0];
          ctx.beginPath();
          ctx.arc(p.x * displayW, p.y * displayH, ctx.lineWidth / 2, 0, Math.PI * 2);
          ctx.fill();
          return;
        }

        ctx.beginPath();
        ctx.moveTo(s.points[0].x * displayW, s.points[0].y * displayH);
        for (let i = 1; i < s.points.length; i++) {
          const prev = s.points[i - 1];
          const curr = s.points[i];
          const midX = ((prev.x + curr.x) / 2) * displayW;
          const midY = ((prev.y + curr.y) / 2) * displayH;
          ctx.quadraticCurveTo(prev.x * displayW, prev.y * displayH, midX, midY);
        }
        const last = s.points[s.points.length - 1];
        ctx.lineTo(last.x * displayW, last.y * displayH);
        ctx.stroke();
      };

      for (const s of strokeList) drawStroke(s);
      if (inProgress) drawStroke(inProgress);

      ctx.restore();
    },
    [bgImage, canvasSize.width, canvasSize.height]
  );

  useEffect(() => {
    if (open) {
      redraw(strokes, activeStrokeRef.current);
    }
  }, [open, strokes, redraw]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getNormalizedPoint(e);
    activeStrokeRef.current = {
      color,
      widthRatio: brushRatio,
      points: [pt],
    };
    redraw(strokes, activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const pt = getNormalizedPoint(e);
    activeStrokeRef.current.points.push(pt);
    redraw(strokes, activeStrokeRef.current);
  };

  const finishStroke = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    isDrawingRef.current = false;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, completed]);
  };

  const handleUndo = () => {
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setStrokes([]);
  };

  const handleBgFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    loadBackgroundFromBlob(file, undefined);
  };

  const handleExport = async () => {
    if (strokes.length === 0 && !bgImage) {
      setErrorMsg('Draw a sketch or add a screenshot before attaching.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      // Render crisp final bitmap capped at 1280px longest edge
      let outW = canvasSize.width * 2;
      let outH = canvasSize.height * 2;
      if (bgImage) {
        outW = bgImage.naturalWidth;
        outH = bgImage.naturalHeight;
      }
      const longest = Math.max(outW, outH);
      if (longest > MAX_IMAGE_EDGE_PX) {
        const s = MAX_IMAGE_EDGE_PX / longest;
        outW = Math.round(outW * s);
        outH = Math.round(outH * s);
      }

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = outW;
      exportCanvas.height = outH;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.fillStyle = '#0F1720';
      ctx.fillRect(0, 0, outW, outH);
      if (bgImage) {
        ctx.drawImage(bgImage, 0, 0, outW, outH);
      }

      const minDim = Math.min(outW, outH);
      for (const s of strokes) {
        if (s.points.length === 0) continue;
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = Math.max(2, s.widthRatio * minDim);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (s.points.length === 1) {
          ctx.beginPath();
          ctx.arc(s.points[0].x * outW, s.points[0].y * outH, ctx.lineWidth / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(s.points[0].x * outW, s.points[0].y * outH);
          for (let i = 1; i < s.points.length; i++) {
            const prev = s.points[i - 1];
            const curr = s.points[i];
            ctx.quadraticCurveTo(
              prev.x * outW,
              prev.y * outH,
              ((prev.x + curr.x) / 2) * outW,
              ((prev.y + curr.y) / 2) * outH
            );
          }
          const last = s.points[s.points.length - 1];
          ctx.lineTo(last.x * outW, last.y * outH);
          ctx.stroke();
        }
      }

      const rawBlob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!rawBlob) throw new Error('Failed to export sketch.');

      const processed = await processImageBlob(
        rawBlob,
        bgImage ? 'annotated-screenshot.webp' : 'sketch.webp'
      );
      onSave(processed, bgSourceId);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save sketch.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0B1117] pt-safe"
      role="dialog"
      aria-modal="true"
      aria-label="Sketch & Screenshot Annotation"
    >
      {/* Top toolbar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#223242] bg-[#131D26] px-3 py-2">
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#8B9BB0] transition-colors hover:bg-[#1A2734] hover:text-[#E6EDF3]"
          aria-label="Close sketch"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={strokes.length === 0}
            className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-[#E6EDF3] transition-colors hover:bg-[#1A2734] disabled:opacity-35 whitespace-nowrap shrink-0"
          >
            <Undo2 className="h-4 w-4" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={strokes.length === 0}
            className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-[#8B9BB0] transition-colors hover:bg-[#1A2734] hover:text-[#E6EDF3] disabled:opacity-35 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-4 w-4" />
            <span>Clear</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleExport}
          disabled={saving}
          className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#9BF2FF] px-4 text-sm font-semibold text-[#0B1117] transition-transform active:scale-[0.98] disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <Check className="h-4 w-4 stroke-[2.5]" />
          <span>{saving ? 'Saving...' : 'Attach'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="bg-[#3B171E] px-4 py-2 text-xs text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {/* Optional background screenshot picker strip */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-[#1A2734] bg-[#0E161E] px-3 py-2 no-scrollbar">
        <input
          ref={bgFileInputRef}
          type="file"
          accept="image/*"
          onChange={handleBgFileChange}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => bgFileInputRef.current?.click()}
          className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#223242] bg-[#131D26] px-3 text-xs font-medium text-[#E6EDF3] hover:border-[#9BF2FF]/50 whitespace-nowrap shrink-0"
        >
          <ImagePlus className="h-3.5 w-3.5 text-[#9BF2FF]" />
          <span>Background Photo</span>
        </button>

        {bgImage && (
          <button
            type="button"
            onClick={() => {
              setBgImage(null);
              setBgSourceId(undefined);
            }}
            className="flex min-h-[36px] items-center gap-1 rounded-lg border border-[#223242] px-2.5 text-xs text-[#8B9BB0] hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
          >
            Remove Background
          </button>
        )}

        {availablePhotos.length > 0 && (
          <div className="flex items-center gap-1.5 pl-1">
            <span className="text-xs text-[#6B7D93] whitespace-nowrap">Draft photos:</span>
            {availablePhotos.map((photo, idx) => (
              <button
                key={photo.localId}
                type="button"
                onClick={() => loadBackgroundFromBlob(photo.blob, photo.localId)}
                className={`h-8 w-8 overflow-hidden rounded-md border transition ${
                  bgSourceId === photo.localId
                    ? 'border-[#9BF2FF] ring-1 ring-[#9BF2FF]'
                    : 'border-[#223242] opacity-80 hover:opacity-100'
                }`}
                title={`Annotate photo ${idx + 1}`}
              >
                <img
                  src={photo.previewUrl}
                  alt={`Draft photo ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Drawing canvas viewport */}
      <div
        ref={containerRef}
        className="flex flex-1 items-center justify-center overflow-hidden p-2"
      >
        <canvas
          ref={canvasRef}
          style={{
            width: `${canvasSize.width}px`,
            height: `${canvasSize.height}px`,
            touchAction: 'none',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="cursor-crosshair rounded-xl border border-[#223242] shadow-lg"
        />
      </div>

      {/* Bottom 3-color & brush toolbar */}
      <div className="flex items-center justify-between gap-4 border-t border-[#223242] bg-[#131D26] px-4 py-2.5 pb-safe">
        <div className="flex items-center gap-3" role="radiogroup" aria-label="Ink color">
          {INK_COLORS.map((ink) => {
            const active = color === ink.hex;
            return (
              <button
                key={ink.id}
                type="button"
                onClick={() => setColor(ink.hex)}
                aria-label={`${ink.label} ink`}
                aria-checked={active}
                role="radio"
                className={`flex h-11 w-11 items-center justify-center rounded-full border-2 transition-transform active:scale-95 ${
                  active
                    ? 'border-[#9BF2FF] bg-[#1A2734] scale-105'
                    : 'border-transparent bg-[#0B1117]'
                }`}
              >
                <span
                  className="h-6 w-6 rounded-full"
                  style={{ backgroundColor: ink.hex }}
                />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-[#0B1117] p-1">
          {BRUSH_SIZES.map((b) => {
            const active = brushRatio === b.ratio;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setBrushRatio(b.ratio)}
                className={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1A2734] text-[#9BF2FF]'
                    : 'text-[#8B9BB0] hover:text-[#E6EDF3]'
                }`}
              >
                {b.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
