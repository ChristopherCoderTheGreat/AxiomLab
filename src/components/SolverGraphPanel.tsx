import { Eye, EyeOff, MapPin, Maximize2, Minimize2, RotateCcw, Tag, Trash2, TrendingUp, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCriticalPoints2D,
  computeViewportForPoints,
  findNearestTracePoint,
  formatCoordValue,
  renderPlot2D,
  TraceHover2D,
} from '../graphing/Plotter2D';
import { AngleMode, Plot2DEquation, PlotPoint2D, SolverGraphPayload, Viewport2D } from '../types/math';
import { useFormatMode } from '../context/LayoutModeContext';

interface SolverGraphPanelProps {
  payload: SolverGraphPayload;
  isDark?: boolean;
  angleMode?: AngleMode;
  onOpenInGrapher?: (payload: SolverGraphPayload) => void;
  onRemovePoint?: (pointId: string) => void;
  onRemoveAllPoints?: () => void;
}

const DEFAULT_PALETTE = ['#0284C7', '#D97706', '#10B981', '#E11D48', '#7C3AED'];

export function SolverGraphPanel({
  payload,
  isDark = false,
  angleMode = 'rad',
  onOpenInGrapher,
  onRemovePoint,
  onRemoveAllPoints,
}: SolverGraphPanelProps) {
  const { isMobile } = useFormatMode();
  const [showPointCoords, setShowPointCoords] = useState<boolean>(true);
  const [showGraphLabels, setShowGraphLabels] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [resizeTick, setResizeTick] = useState<number>(0);
  const [hiddenPointIds, setHiddenPointIds] = useState<Set<string>>(new Set());
  const [allPointsRemoved, setAllPointsRemoved] = useState<boolean>(false);
  const [viewport, setViewport] = useState<Viewport2D>(() =>
    payload.viewport ?? computeViewportForPoints(payload.points),
  );
  const [hover, setHover] = useState<TraceHover2D | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const signature = useMemo(
    () =>
      JSON.stringify({
        eqs: payload.equations.map((e) => `${e.type}:${e.expr}`),
        pts: payload.points.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`),
        shaded: payload.shadedRegions ?? [],
      }),
    [payload],
  );

  // Re-fit viewport and restore solved points whenever solver inputs/solution change
  useEffect(() => {
    setHiddenPointIds(new Set());
    setAllPointsRemoved(false);
    setViewport(payload.viewport ?? computeViewportForPoints(payload.points));
  }, [signature, payload.viewport, payload.points]);

  const activePoints: PlotPoint2D[] = useMemo(() => {
    if (allPointsRemoved) return [];
    return payload.points.filter((p) => !hiddenPointIds.has(p.id));
  }, [payload.points, hiddenPointIds, allPointsRemoved]);

  const plotEquations: Plot2DEquation[] = useMemo(
    () =>
      payload.equations.map((eq, idx) => ({
        id: `solver_eq_${idx}`,
        type: eq.type,
        expr: eq.expr,
        exprY: eq.exprY,
        color: eq.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length],
        visible: true,
      })),
    [payload.equations],
  );

  const criticalPoints = useMemo(
    () => computeCriticalPoints2D(plotEquations, viewport, angleMode),
    [plotEquations, viewport, angleMode],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(220, Math.floor(rect.height));

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    renderPlot2D(
      ctx,
      w,
      h,
      plotEquations,
      viewport,
      angleMode,
      criticalPoints,
      hover,
      isDark,
      false,
      activePoints,
      showPointCoords,
      !allPointsRemoved,
      payload.shadedRegions ?? [],
      { showGraphLabels, showCurveLabels: showGraphLabels },
    );
    ctx.restore();
  }, [
    plotEquations,
    viewport,
    angleMode,
    criticalPoints,
    hover,
    isDark,
    activePoints,
    showPointCoords,
    showGraphLabels,
    allPointsRemoved,
    payload.shadedRegions,
    isFullscreen,
    resizeTick,
    isMobile,
  ]);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullscreen]);

  const zoom = (factor: number) => {
    setViewport((v) => {
      const cx = (v.xMin + v.xMax) / 2;
      const cy = (v.yMin + v.yMax) / 2;
      const halfX = ((v.xMax - v.xMin) / 2) * factor;
      const halfY = ((v.yMax - v.yMin) / 2) * factor;
      return { xMin: cx - halfX, xMax: cx + halfX, yMin: cy - halfY, yMax: cy + halfY };
    });
  };

  const handleRemoveAllPoints = () => {
    setAllPointsRemoved(true);
    onRemoveAllPoints?.();
  };

  const handleRemoveSinglePoint = (ptId: string) => {
    setHiddenPointIds((prev) => {
      const next = new Set(prev);
      next.add(ptId);
      return next;
    });
    onRemovePoint?.(ptId);
  };

  const handleOpenInGrapher = () => {
    onOpenInGrapher?.({
      ...payload,
      points: activePoints,
      viewport,
      replaceExisting: true,
    });
  };

  return (
    <div
      data-testid="solver-graph-panel"
      className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Live Solver Graph ({activePoints.length} {activePoints.length === 1 ? 'point' : 'points'})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="solver-show-points-btn"
            aria-pressed={showPointCoords}
            onClick={() => {
              if (allPointsRemoved) setAllPointsRemoved(false);
              setShowPointCoords((s) => !s);
            }}
            className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 border cursor-pointer transition-colors ${
              showPointCoords && !allPointsRemoved
                ? 'bg-sky-600 text-white border-sky-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {showPointCoords && !allPointsRemoved ? (
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {showPointCoords && !allPointsRemoved ? 'Showing Points with Coordinates' : 'Show Points with Coordinates'}
            </span>
          </button>

          <button
            type="button"
            data-testid="solver-remove-points-btn"
            onClick={handleRemoveAllPoints}
            disabled={activePoints.length === 0 && allPointsRemoved}
            className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-45 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Remove Points</span>
          </button>

          {allPointsRemoved && payload.points.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setAllPointsRemoved(false);
                setHiddenPointIds(new Set());
              }}
              className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Restore Points
            </button>
          )}

          {onOpenInGrapher && (
            <button
              type="button"
              data-testid="solver-open-grapher-btn"
              onClick={handleOpenInGrapher}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Solve &amp; Show in Graph</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Canvas (with Full Screen expansion support) */}
      <div
        ref={stageRef}
        data-fullscreen={isFullscreen ? 'true' : 'false'}
        className={
          isFullscreen
            ? 'fixed inset-0 z-50 w-screen h-[100dvh] bg-white dark:bg-slate-950 flex flex-col overflow-hidden'
            : 'relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
        }
      >
        {isFullscreen && (
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {payload.title}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-pressed={showGraphLabels}
                onClick={() => setShowGraphLabels((s) => !s)}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 border cursor-pointer ${
                  showGraphLabels
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Tag className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showGraphLabels ? 'Labels: On' : 'Labels: Off'}</span>
              </button>
              <button
                type="button"
                data-testid="solver-graph-exit-fullscreen-btn"
                onClick={() => setIsFullscreen(false)}
                className="min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Exit Full Screen</span>
              </button>
            </div>
          </div>
        )}

        <div className={`relative ${isFullscreen ? 'flex-1 min-h-0 flex flex-col' : ''}`}>
          <canvas
            ref={canvasRef}
            data-testid="solver-canvas-2d"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              const canvas = canvasRef.current;
              if (!canvas) return;
              const rect = canvas.getBoundingClientRect();
              if (dragRef.current) {
                const dx = e.clientX - dragRef.current.x;
                const dy = e.clientY - dragRef.current.y;
                dragRef.current = { x: e.clientX, y: e.clientY };
                const xSpan = viewport.xMax - viewport.xMin;
                const ySpan = viewport.yMax - viewport.yMin;
                const wx = (dx / rect.width) * xSpan;
                const wy = (dy / rect.height) * ySpan;
                setViewport((v) => ({
                  xMin: v.xMin - wx,
                  xMax: v.xMax - wx,
                  yMin: v.yMin + wy,
                  yMax: v.yMax + wy,
                }));
                setHover(null);
                return;
              }
              const trace = findNearestTracePoint(
                e.clientX - rect.left,
                e.clientY - rect.top,
                rect.width,
                rect.height,
                plotEquations,
                viewport,
                angleMode,
                criticalPoints,
                false,
                activePoints,
                !allPointsRemoved,
              );
              setHover(trace);
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
            onPointerLeave={() => {
              dragRef.current = null;
              setHover(null);
            }}
            onWheel={(e) => {
              e.preventDefault();
              zoom(e.deltaY > 0 ? 1.12 : 0.89);
            }}
            className={`w-full block touch-canvas cursor-crosshair ${
              isFullscreen ? 'flex-1 h-full' : isMobile ? 'h-44' : 'h-52'
            }`}
          />

          <div className="absolute top-2 right-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => zoom(0.75)}
              aria-label="Zoom in solver graph"
              className="min-h-[36px] min-w-[36px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => zoom(1.33)}
              aria-label="Zoom out solver graph"
              className="min-h-[36px] min-w-[36px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewport(payload.viewport ?? computeViewportForPoints(payload.points))}
              aria-label="Fit solver graph view"
              className="min-h-[36px] min-w-[36px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            {!isFullscreen && (
              <button
                type="button"
                data-testid="solver-graph-fullscreen-btn"
                onClick={() => setIsFullscreen(true)}
                aria-label="Enter full screen solver graph"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {hover && (
            <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-900 dark:text-slate-100 tabular-nums">
              {hover.snappedPlotPoint?.label
                ? `${hover.snappedPlotPoint.label}: `
                : hover.snappedPoint
                  ? `${hover.snappedPoint.label}: `
                  : ''}
              ({formatCoordValue(hover.x)}, {formatCoordValue(hover.y)})
            </div>
          )}
        </div>
      </div>

      {/* Plotted Points & Coordinates Readout Chips */}
      {showPointCoords && activePoints.length > 0 && (
        <div data-testid="solver-points-coords-list" className="flex flex-wrap gap-1.5">
          {activePoints.map((pt) => (
            <div
              key={pt.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono tabular-nums text-slate-800 dark:text-slate-200"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: pt.color ?? '#0EA5E9' }}
                aria-hidden="true"
              />
              <span className="font-semibold">{pt.label ?? 'Pt'}:</span>
              <span>
                ({formatCoordValue(pt.x)}, {formatCoordValue(pt.y)})
              </span>
              <button
                type="button"
                aria-label={`Remove point ${pt.label ?? ''}`}
                onClick={() => handleRemoveSinglePoint(pt.id)}
                className="ml-0.5 text-slate-400 hover:text-rose-500 font-sans font-bold cursor-pointer"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
