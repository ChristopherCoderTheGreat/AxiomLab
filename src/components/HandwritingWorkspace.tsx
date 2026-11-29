import { ArrowRight, Eraser, Redo2, Sparkles, TrendingUp, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFormatMode } from '../context/LayoutModeContext';
import { parseSpatialLayout } from '../handwriting/SpatialParser';
import { createStroke, detectScratchOutErase } from '../handwriting/StrokeProcessor';
import { generateSampleHandwriting, groupAndRecognizeStrokes } from '../handwriting/SymbolRecognizer';
import { RecognizedGlyph, Stroke, StrokePoint } from '../types/math';
import { MathTex } from './MathTex';

interface HandwritingWorkspaceProps {
  onEvaluateExpression: (expr: string) => void;
  onPlotExpression: (expr: string) => void;
  isDark: boolean;
}

export function HandwritingWorkspace({
  onEvaluateExpression,
  onPlotExpression,
  isDark,
}: HandwritingWorkspaceProps) {
  const { isMobile } = useFormatMode();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[][]>([]);
  const [undoStack, setUndoStack] = useState<Stroke[][]>([]);
  const [overrides, setOverrides] = useState<Record<string, { symbol: string; latex: string }>>({});
  const [eraseNotice, setEraseNotice] = useState<string>('');
  const activePointsRef = useRef<StrokePoint[]>([]);
  const drawingPointerId = useRef<number | null>(null);

  const recognizedGlyphs: RecognizedGlyph[] = useMemo(() => {
    const base = groupAndRecognizeStrokes(strokes);
    return base.map((g) => {
      const ov = overrides[g.id];
      return ov ? { ...g, symbol: ov.symbol, latex: ov.latex, confidence: 1 } : g;
    });
  }, [strokes, overrides]);

  const spatialResult = useMemo(() => parseSpatialLayout(recognizedGlyphs), [recognizedGlyphs]);

  // Render strokes onto high-DPI canvas
  const drawCanvas = (livePoints?: StrokePoint[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width));
    const h = Math.max(220, Math.floor(rect.height));

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background & subtle ruled math grid
    ctx.fillStyle = isDark ? '#0B0E17' : '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.09)' : 'rgba(15, 23, 42, 0.06)';
    ctx.lineWidth = 1;
    const step = 28;
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Baseline guide
    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(2, 132, 199, 0.14)';
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(16, h * 0.62);
    ctx.lineTo(w - 16, h * 0.62);
    ctx.stroke();
    ctx.setLineDash([]);

    const renderPath = (pts: StrokePoint[], color: string) => {
      if (pts.length === 0) return;
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (pts.length === 1) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const pressure = (p0.pressure + p1.pressure) * 0.5;
        ctx.lineWidth = 2.2 + Math.max(0.2, Math.min(1, pressure)) * 2.6;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    };

    const inkColor = isDark ? '#F1F5F9' : '#0F172A';
    for (const st of strokes) {
      renderPath(st.smoothed, inkColor);
    }
    if (livePoints && livePoints.length > 0) {
      renderPath(livePoints, '#0284C7');
    }

    // Subtle glyph bounding boxes + recognized label
    ctx.font = '11px "JetBrains Mono", monospace';
    for (const g of recognizedGlyphs) {
      ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.25)' : 'rgba(2, 132, 199, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(g.bbox.minX - 3, g.bbox.minY - 3, g.bbox.width + 6, g.bbox.height + 6);
      ctx.fillStyle = isDark ? '#38BDF8' : '#0369A1';
      ctx.fillText(g.symbol, g.bbox.minX, Math.max(12, g.bbox.minY - 6));
    }

    ctx.restore();
  };

  useEffect(() => {
    drawCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, recognizedGlyphs, isDark, isMobile]);

  useEffect(() => {
    const onResize = () => drawCanvas();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, isDark]);

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      t: Date.now(),
      pressure: e.pressure && e.pressure > 0 ? e.pressure : 0.55,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerId.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingPointerId.current = e.pointerId;
    const pt = toCanvasCoords(e);
    activePointsRef.current = [pt];
    drawCanvas(activePointsRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerId.current !== e.pointerId) return;
    const pt = toCanvasCoords(e);
    activePointsRef.current.push(pt);
    drawCanvas(activePointsRef.current);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerId.current !== e.pointerId) return;
    drawingPointerId.current = null;
    const pts = activePointsRef.current;
    activePointsRef.current = [];
    if (pts.length === 0) return;

    const newStroke = createStroke(`st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, pts);

    // Check scratch-out erase gesture
    const erasedIds = detectScratchOutErase(newStroke, strokes);
    if (erasedIds.length > 0) {
      setUndoStack((prev) => [...prev, strokes]);
      setRedoStack([]);
      setStrokes((prev) => prev.filter((s) => !erasedIds.includes(s.id)));
      setEraseNotice(`Scratch-out erased ${erasedIds.length} stroke(s)`);
      setTimeout(() => setEraseNotice(''), 2000);
      return;
    }

    setUndoStack((prev) => [...prev, strokes]);
    setRedoStack([]);
    setStrokes((prev) => [...prev, newStroke]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, strokes]);
    setStrokes(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, strokes]);
    setStrokes(next);
  };

  const handleClear = () => {
    if (strokes.length === 0) return;
    setUndoStack((u) => [...u, strokes]);
    setRedoStack([]);
    setStrokes([]);
    setOverrides({});
  };

  const loadSample = (preset: 'quadratic' | 'pi_circle' | 'sqrt_two' | 'nth_root_100' | 'boltzmann' | 'fraction') => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const w = rect?.width && rect.width > 200 ? rect.width : 560;
    const h = rect?.height && rect.height > 150 ? rect.height : 240;
    setUndoStack((u) => [...u, strokes]);
    setRedoStack([]);
    setOverrides({});
    setStrokes(generateSampleHandwriting(preset, w, h));
  };

  return (
    <section
      aria-label="Natural Handwriting Recognition Pad"
      className={isMobile ? 'px-3 py-2.5 space-y-2.5' : 'max-w-7xl mx-auto px-6 py-3.5 space-y-3'}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 space-y-2.5">
        {/* Top Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base md:text-lg font-bold text-slate-900 dark:text-slate-100">
              Handwriting Recognition Canvas
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Draw expressions with stylus, touch, or mouse · Scribble over strokes to erase · Supports fractions, exponents, radicals &amp; constants
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Undo stroke"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 disabled:opacity-40 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo stroke"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 disabled:opacity-40 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear handwriting canvas"
              className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Eraser className="w-4 h-4" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {/* Sample Gesture Presets */}
        <div className="flex flex-nowrap overflow-x-auto precision-scroll items-center gap-1.5 pb-0.5">
          <span className="text-xs text-slate-500 dark:text-slate-400 mr-1 flex items-center gap-1 shrink-0">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Samples:
          </span>
          {(
            [
              { id: 'nth_root_100', label: '¹⁰⁰√x' },
              { id: 'quadratic', label: 'x² + 2x − 3' },
              { id: 'pi_circle', label: 'π + e²' },
              { id: 'sqrt_two', label: '√2' },
              { id: 'boltzmann', label: 'k_B + N_A' },
              { id: 'fraction', label: '(x+1) / 2' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => loadSample(s.id)}
              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {s.label}
            </button>
          ))}
          {eraseNotice && (
            <span className="ml-auto text-xs font-medium text-amber-600 dark:text-amber-400 shrink-0">{eraseNotice}</span>
          )}
        </div>

        {/* PointerEvent Drawing Surface */}
        <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
          <canvas
            ref={canvasRef}
            data-testid="handwriting-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`w-full ${isMobile ? 'h-48' : 'h-60'} block touch-canvas cursor-crosshair`}
          />
          {strokes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400 dark:text-slate-500 px-4 text-center">
              Write math here or choose a sample stroke above
            </div>
          )}
        </div>
      </div>

      {/* Live Spatial Recognition & KaTeX Output */}
      <div className={isMobile ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-12 gap-3.5'}>
        <div className={`${isMobile ? 'min-w-0' : 'col-span-7 min-w-0'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5`}>
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Recognized LaTeX &amp; AST
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {recognizedGlyphs.length} glyph(s) · {spatialResult.ast ? 'AST valid' : 'Waiting for valid expression'}
            </span>
          </div>

          <div
            data-testid="handwriting-latex-preview"
            className="min-h-[54px] p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-xl text-slate-900 dark:text-slate-100 overflow-x-auto"
          >
            {spatialResult.latex ? (
              <MathTex latex={spatialResult.latex} displayMode />
            ) : (
              <span className="text-sm text-slate-400">No strokes recognized yet</span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
              Parsed: <span className="font-semibold">{spatialResult.expression || '—'}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!spatialResult.expression}
                onClick={() => onPlotExpression(spatialResult.expression)}
                className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <TrendingUp className="w-4 h-4" aria-hidden="true" />
                <span>Plot in 2D</span>
              </button>
              <button
                type="button"
                disabled={!spatialResult.expression}
                onClick={() => onEvaluateExpression(spatialResult.expression)}
                className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <span>Evaluate in Engine</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Glyph Correction Chips */}
        <div className={`${isMobile ? 'min-w-0' : 'col-span-5 min-w-0'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5`}>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Glyph Candidates (Tap to Correct)
          </h2>
          {recognizedGlyphs.length === 0 ? (
            <p className="text-xs text-slate-400 py-3">
              Draw symbols to inspect top-ranked stroke classifier alternatives.
            </p>
          ) : (
            <div className="space-y-2 max-h-40 overflow-y-auto precision-scroll">
              {recognizedGlyphs.map((g, idx) => (
                <div
                  key={g.id}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="text-xs font-mono text-slate-500">#{idx + 1}</div>
                  <div className="flex flex-wrap items-center gap-1 flex-1">
                    {g.candidates.map((cand) => {
                      const selected = cand.symbol === g.symbol;
                      return (
                        <button
                          key={cand.symbol}
                          type="button"
                          onClick={() =>
                            setOverrides((prev) => ({
                              ...prev,
                              [g.id]: { symbol: cand.symbol, latex: cand.latex },
                            }))
                          }
                          className={`min-h-[34px] px-2.5 py-1 rounded-lg font-mono text-xs font-semibold cursor-pointer ${
                            selected
                              ? 'bg-sky-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {cand.symbol}
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {Math.round(g.confidence * 100)}%
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
