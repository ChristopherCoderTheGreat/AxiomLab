import { ArrowRight, Eraser, Redo2, SlidersHorizontal, Sparkles, TrendingUp, Undo2 } from 'lucide-react';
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
  const [showMobileSamples, setShowMobileSamples] = useState(false);
  const [showMobileGlyphs, setShowMobileGlyphs] = useState(false);
  const activePointsRef = useRef<StrokePoint[]>([]);
  const drawingPointerId = useRef<number | null>(null);
  const inputSourceRef = useRef<'pointer' | 'mouse' | 'touch' | null>(null);
  const lastPointerEventAtRef = useRef<number>(0);

  const recognizedGlyphs: RecognizedGlyph[] = useMemo(() => {
    const base = groupAndRecognizeStrokes(strokes);
    return base.map((g) => {
      const ov = overrides[g.id];
      return ov ? { ...g, symbol: ov.symbol, latex: ov.latex, confidence: 1 } : g;
    });
  }, [strokes, overrides]);

  const spatialResult = useMemo(() => parseSpatialLayout(recognizedGlyphs), [recognizedGlyphs]);

  // Render strokes onto high-DPI canvas matching actual CSS dimensions 1:1
  const drawCanvas = (livePoints?: StrokePoint[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(h * dpr));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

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
        ctx.arc(pts[0].x, pts[0].y, 2.4, 0, Math.PI * 2);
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

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  const commitActiveStroke = () => {
    drawingPointerId.current = null;
    inputSourceRef.current = null;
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

  const drawCanvasRef = useRef(drawCanvas);
  drawCanvasRef.current = drawCanvas;
  const commitActiveStrokeRef = useRef(commitActiveStroke);
  commitActiveStrokeRef.current = commitActiveStroke;

  useEffect(() => {
    drawCanvas(activePointsRef.current.length > 0 ? activePointsRef.current : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, recognizedGlyphs, isDark, isMobile, showMobileSamples, showMobileGlyphs]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onResize = () => {
      drawCanvasRef.current(activePointsRef.current.length > 0 ? activePointsRef.current : undefined);
    };

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    observer?.observe(canvas);
    window.addEventListener('resize', onResize);

    // Prevent browser scroll/zoom from stealing touch strokes inside mobile/iframe containers
    // and provide a TouchEvent fallback if a browser/WebView omits PointerEvents.
    const handleNativeTouchStart = (ev: TouchEvent) => {
      if (ev.cancelable) ev.preventDefault();
      if (inputSourceRef.current === 'pointer' || Date.now() - lastPointerEventAtRef.current < 80) return;
      const t = ev.touches[0];
      if (!t) return;
      inputSourceRef.current = 'touch';
      drawingPointerId.current = null;
      const rect = canvas.getBoundingClientRect();
      activePointsRef.current = [{
        x: t.clientX - rect.left,
        y: t.clientY - rect.top,
        t: Date.now(),
        pressure: t.force > 0 ? t.force : 0.55,
      }];
      drawCanvasRef.current(activePointsRef.current);
    };

    const handleNativeTouchMove = (ev: TouchEvent) => {
      if (ev.cancelable) ev.preventDefault();
      if (inputSourceRef.current !== 'touch') return;
      const t = ev.touches[0];
      if (!t) return;
      const rect = canvas.getBoundingClientRect();
      activePointsRef.current.push({
        x: t.clientX - rect.left,
        y: t.clientY - rect.top,
        t: Date.now(),
        pressure: t.force > 0 ? t.force : 0.55,
      });
      drawCanvasRef.current(activePointsRef.current);
    };

    canvas.addEventListener('touchstart', handleNativeTouchStart, { passive: false });
    canvas.addEventListener('touchmove', handleNativeTouchMove, { passive: false });

    // Safety net: always finish active stroke if pointer/mouse/touch releases outside canvas or window loses focus
    const handleGlobalEnd = () => {
      if (inputSourceRef.current !== null || drawingPointerId.current !== null || activePointsRef.current.length > 0) {
        commitActiveStrokeRef.current();
      }
    };
    window.addEventListener('pointerup', handleGlobalEnd);
    window.addEventListener('pointercancel', handleGlobalEnd);
    window.addEventListener('mouseup', handleGlobalEnd);
    window.addEventListener('touchend', handleGlobalEnd);
    window.addEventListener('touchcancel', handleGlobalEnd);
    window.addEventListener('blur', handleGlobalEnd);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('touchstart', handleNativeTouchStart);
      canvas.removeEventListener('touchmove', handleNativeTouchMove);
      window.removeEventListener('pointerup', handleGlobalEnd);
      window.removeEventListener('pointercancel', handleGlobalEnd);
      window.removeEventListener('mouseup', handleGlobalEnd);
      window.removeEventListener('touchend', handleGlobalEnd);
      window.removeEventListener('touchcancel', handleGlobalEnd);
      window.removeEventListener('blur', handleGlobalEnd);
    };
  }, []);

  const clientToCanvasPoint = (
    canvas: HTMLCanvasElement,
    clientX: number,
    clientY: number,
    pressure = 0.55,
  ): StrokePoint => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
      t: Date.now(),
      pressure: pressure > 0 ? pressure : 0.55,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    lastPointerEventAtRef.current = Date.now();
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // If a previous primary pointer never fired pointerup, flush it instead of locking the canvas
    if (drawingPointerId.current !== null) {
      if (e.isPrimary || e.pointerType === 'mouse') {
        commitActiveStroke();
      } else {
        return;
      }
    }

    drawingPointerId.current = e.pointerId;
    inputSourceRef.current = 'pointer';
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic/unsupported pointer capture failures
    }

    const pt = clientToCanvasPoint(e.currentTarget, e.clientX, e.clientY, e.pressure);
    activePointsRef.current = [pt];
    drawCanvas(activePointsRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    lastPointerEventAtRef.current = Date.now();
    if (inputSourceRef.current !== 'pointer' || drawingPointerId.current !== e.pointerId) return;

    const native = e.nativeEvent as PointerEvent;
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : null;
    if (coalesced && coalesced.length > 0) {
      for (const ce of coalesced) {
        activePointsRef.current.push(clientToCanvasPoint(e.currentTarget, ce.clientX, ce.clientY, ce.pressure));
      }
    } else {
      activePointsRef.current.push(clientToCanvasPoint(e.currentTarget, e.clientX, e.clientY, e.pressure));
    }
    drawCanvas(activePointsRef.current);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    lastPointerEventAtRef.current = Date.now();
    if (inputSourceRef.current !== 'pointer' || drawingPointerId.current !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    commitActiveStroke();
  };

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (inputSourceRef.current === 'pointer' && drawingPointerId.current === e.pointerId) {
      commitActiveStroke();
    }
  };

  // Fallback for environments dispatching MouseEvent without PointerEvent
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (inputSourceRef.current === 'pointer' || Date.now() - lastPointerEventAtRef.current < 80) return;
    inputSourceRef.current = 'mouse';
    drawingPointerId.current = null;
    const pt = clientToCanvasPoint(e.currentTarget, e.clientX, e.clientY, 0.55);
    activePointsRef.current = [pt];
    drawCanvas(activePointsRef.current);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (inputSourceRef.current !== 'mouse') return;
    if ((e.buttons & 1) === 0) {
      commitActiveStroke();
      return;
    }
    activePointsRef.current.push(clientToCanvasPoint(e.currentTarget, e.clientX, e.clientY, 0.55));
    drawCanvas(activePointsRef.current);
  };

  const handleMouseUp = () => {
    if (inputSourceRef.current === 'mouse') {
      commitActiveStroke();
    }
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
    const h = rect?.height && rect.height > 100 ? rect.height : isMobile ? 176 : 240;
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
            <p className={`${isMobile ? 'hidden' : 'hidden md:block'} text-xs text-slate-500 dark:text-slate-400`}>
              Draw expressions with stylus, touch, or mouse · Scribble over strokes to erase · Supports fractions, exponents, radicals &amp; constants
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowMobileSamples((v) => !v)}
              aria-expanded={showMobileSamples}
              className={`${isMobile ? 'flex' : 'flex md:hidden'} min-h-[44px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold items-center gap-1.5 cursor-pointer`}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showMobileSamples ? 'Hide Samples' : 'Samples'}</span>
            </button>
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

        {/* Sample Gesture Presets (Collapsed by default on mobile to keep canvas & results above the fold) */}
        <div
          className={`${
            showMobileSamples ? 'flex' : isMobile ? 'hidden' : 'hidden md:flex'
          } flex-nowrap overflow-x-auto precision-scroll items-center gap-1.5 pb-0.5`}
        >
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
        </div>

        {eraseNotice && (
          <div className="text-xs font-medium text-amber-600 dark:text-amber-400">{eraseNotice}</div>
        )}

        {/* PointerEvent Drawing Surface */}
        <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
          <canvas
            ref={canvasRef}
            data-testid="handwriting-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onLostPointerCapture={handleLostPointerCapture}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            className={`w-full ${isMobile ? 'h-44' : 'h-44 md:h-60'} block touch-none select-none touch-canvas cursor-crosshair`}
          />
          {strokes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400 dark:text-slate-500 px-4 text-center">
              Write math here{showMobileSamples || !isMobile ? ' or choose a sample stroke above' : ''}
            </div>
          )}
        </div>
      </div>

      {/* Live Spatial Recognition & KaTeX Output (CSS Grid subgrid aligns header/body rows across columns) */}
      <div
        className={`grid ${
          isMobile
            ? 'grid-cols-1 gap-2.5'
            : 'grid-cols-1 md:grid-cols-12 md:grid-rows-[auto_1fr_auto] gap-3.5'
        }`}
      >
        <div
          className={`${
            isMobile
              ? 'min-w-0 grid gap-2.5'
              : 'md:col-span-7 md:row-span-3 grid md:grid-rows-subgrid gap-2.5 min-w-0'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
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
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="handwriting-mobile-glyphs-toggle"
                onClick={() => setShowMobileGlyphs((v) => !v)}
                aria-expanded={showMobileGlyphs}
                className={`${isMobile ? 'flex' : 'flex md:hidden'} min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold items-center gap-1.5 cursor-pointer`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showMobileGlyphs ? 'Hide Glyphs' : `Glyphs (${recognizedGlyphs.length})`}</span>
              </button>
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

        {/* Glyph Correction Chips Sidebar (Hidden on mobile by default) */}
        <div
          data-testid="handwriting-glyphs-sidebar"
          className={`${
            showMobileGlyphs ? 'grid' : isMobile ? 'hidden' : 'hidden md:grid'
          } ${
            isMobile
              ? 'min-w-0 gap-2.5'
              : 'md:col-span-5 md:row-span-3 md:grid-rows-subgrid gap-2.5 min-w-0'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5`}
        >
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 self-center">
            Glyph Candidates (Tap to Correct)
          </h2>
          <div className={isMobile ? '' : 'md:row-span-2'}>
            {recognizedGlyphs.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                Draw symbols to inspect top-ranked stroke classifier alternatives.
              </p>
            ) : (
              <div className="space-y-2 max-h-44 overflow-y-auto precision-scroll">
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
      </div>
    </section>
  );
}
