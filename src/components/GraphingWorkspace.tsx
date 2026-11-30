import { Eye, EyeOff, MapPin, Maximize2, Minimize2, Plus, RotateCcw, SlidersHorizontal, Sparkles, Tag, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFormatMode } from '../context/LayoutModeContext';
import { detectBareNthRoot } from '../engines/parser/Lexer';
import {
  computeCriticalPoints2D,
  computeViewportForPoints,
  findNearestTracePoint,
  formatCoordValue,
  renderPlot2D,
  TraceHover2D,
} from '../graphing/Plotter2D';
import { Plotter3DController } from '../graphing/Plotter3D';
import { solveParabolaFromThreePoints } from '../solvers/ConicsSolver';
import { computeRegression } from '../solvers/EquationsAndStats';
import {
  AngleMode,
  Plot2DEquation,
  Plot2DType,
  Plot3DSurface,
  Plot3DType,
  PlotPoint2D,
  ShadedRegion2D,
  Shading3DMode,
  SolverGraphPayload,
  SolverIncomingRequest,
  Viewport2D,
} from '../types/math';

interface GraphingWorkspaceProps {
  angleMode: AngleMode;
  isDark: boolean;
  externalPlotExpr?: string | null;
  onConsumedExternalPlot?: () => void;
  solverGraphPayload?: SolverGraphPayload | null;
  onConsumedSolverPayload?: () => void;
  onOpenInSolver?: (req: SolverIncomingRequest) => void;
}

const PALETTE = ['#0284C7', '#D97706', '#10B981', '#E11D48', '#7C3AED', '#0D9488'];

const INITIAL_2D_EQUATIONS: Plot2DEquation[] = [
  { id: 'eq_1', type: 'explicit', expr: 'sin(x) + 0.5*cos(2*x)', color: PALETTE[0], visible: true },
  { id: 'eq_2', type: 'explicit', expr: '0.2*x^2 - 1.2', color: PALETTE[1], visible: true },
  { id: 'eq_3', type: 'polar', expr: '2*cos(3*theta)', color: PALETTE[2], visible: false, tMin: 0, tMax: Math.PI * 2 },
];

const INITIAL_3D_SURFACES: Plot3DSurface[] = [
  {
    id: 'surf_1',
    type: 'surface',
    exprZ: '2.2*sin(sqrt(x^2 + y^2)) / (1 + 0.15*(x^2 + y^2))',
    visible: true,
    shading: 'viridis',
    wireframeOverlay: true,
    uMin: -5,
    uMax: 5,
    vMin: -5,
    vMax: 5,
    resolution: 44,
  },
];

const PRESETS_3D: Array<{ label: string; patch: Partial<Plot3DSurface> }> = [
  {
    label: 'Ripple Wave',
    patch: { type: 'surface', exprZ: '2.2*sin(sqrt(x^2 + y^2)) / (1 + 0.15*(x^2 + y^2))', uMin: -5, uMax: 5, vMin: -5, vMax: 5 },
  },
  {
    label: 'Saddle (x²−y²)',
    patch: { type: 'surface', exprZ: '0.22*(x^2 - y^2)', uMin: -4, uMax: 4, vMin: -4, vMax: 4 },
  },
  {
    label: 'Parametric Torus',
    patch: {
      type: 'parametric',
      exprX: '(3 + cos(v))*cos(u)',
      exprY: '(3 + cos(v))*sin(u)',
      exprZ: 'sin(v)',
      uMin: 0,
      uMax: 6.2832,
      vMin: 0,
      vMax: 6.2832,
    },
  },
  {
    label: '3D Helix Curve',
    patch: {
      type: 'curve',
      exprX: '2.5*cos(t)',
      exprY: '2.5*sin(t)',
      exprZ: '0.35*t - 2.5',
      uMin: 0,
      uMax: 18.85,
      vMin: 0,
      vMax: 1,
    },
  },
  {
    label: 'Spherical Harmonic',
    patch: {
      type: 'spherical',
      exprZ: '2.5 + 0.8*sin(3*phi)*cos(2*theta)',
      uMin: 0,
      uMax: 6.2832,
      vMin: 0,
      vMax: 3.1416,
    },
  },
  {
    label: 'Cylindrical Cone',
    patch: {
      type: 'cylindrical',
      exprZ: 'r*0.7*cos(2*theta)',
      uMin: 0,
      uMax: 6.2832,
      vMin: 0,
      vMax: 4,
    },
  },
  {
    label: '¹⁰⁰√ Radial Cone',
    patch: {
      type: 'surface',
      exprZ: '2 * ¹⁰⁰√(x^2 + y^2)',
      uMin: -4,
      uMax: 4,
      vMin: -4,
      vMax: 4,
    },
  },
];

export function GraphingWorkspace({
  angleMode,
  isDark,
  externalPlotExpr,
  onConsumedExternalPlot,
  solverGraphPayload,
  onConsumedSolverPayload,
  onOpenInSolver,
}: GraphingWorkspaceProps) {
  const { isMobile } = useFormatMode();
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  const [equations2D, setEquations2D] = useState<Plot2DEquation[]>(INITIAL_2D_EQUATIONS);
  const [points2D, setPoints2D] = useState<PlotPoint2D[]>([]);
  const [shadedRegions2D, setShadedRegions2D] = useState<ShadedRegion2D[]>([]);
  const [showPointCoordinates, setShowPointCoordinates] = useState<boolean>(false);
  const [showCriticalMarkers, setShowCriticalMarkers] = useState<boolean>(true);
  const [clickToAddPoint, setClickToAddPoint] = useState<boolean>(false);
  const [newPointX, setNewPointX] = useState<string>('1');
  const [newPointY, setNewPointY] = useState<string>('2');
  const [syncedSolverTitle, setSyncedSolverTitle] = useState<string | null>(null);
  const [inlineSolveSummary, setInlineSolveSummary] = useState<string | null>(null);
  const [inlineSolveError, setInlineSolveError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport2D>({ xMin: -8, xMax: 8, yMin: -5, yMax: 5 });
  const [hover2D, setHover2D] = useState<TraceHover2D | null>(null);
  const [surfaces3D, setSurfaces3D] = useState<Plot3DSurface[]>(INITIAL_3D_SURFACES);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [showMobileGraphExtras, setShowMobileGraphExtras] = useState(false);
  const [showImaginaryBranch, setShowImaginaryBranch] = useState(true);
  const [showGraphLabels, setShowGraphLabels] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsDrawerOpen, setFsDrawerOpen] = useState(false);
  const [stageTick, setStageTick] = useState(0);

  const stageContainerRef = useRef<HTMLDivElement>(null);
  const canvas2DRef = useRef<HTMLCanvasElement>(null);
  const mount3DRef = useRef<HTMLDivElement>(null);
  const plotter3DRef = useRef<Plotter3DController | null>(null);
  const pointers2D = useRef(new Map<number, { x: number; y: number }>());
  const pinchDistRef = useRef<number | null>(null);

  // Import equation sent from Calculator or Handwriting
  useEffect(() => {
    if (!externalPlotExpr) return;
    const raw = externalPlotExpr.trim();
    if (!raw) return;
    const bare = detectBareNthRoot(raw);
    const clean = bare ? bare.expanded : raw;

    if (!bare && clean.includes('y') && !/^\s*y\s*=/i.test(clean)) {
      setMode('2d');
      setEquations2D((prev) => [
        ...prev,
        { id: `eq_${Date.now()}`, type: 'implicit', expr: clean, color: PALETTE[prev.length % PALETTE.length], visible: true },
      ]);
    } else {
      setMode('2d');
      setEquations2D((prev) => [
        ...prev,
        { id: `eq_${Date.now()}`, type: 'explicit', expr: clean, color: PALETTE[prev.length % PALETTE.length], visible: true },
      ]);
    }
    onConsumedExternalPlot?.();
  }, [externalPlotExpr, onConsumedExternalPlot]);

  // Import rich Solver -> Graph payload (equations + solved points + fitted viewport)
  useEffect(() => {
    if (!solverGraphPayload) return;
    setMode('2d');
    const incomingEqs: Plot2DEquation[] = solverGraphPayload.equations.map((eq, idx) => ({
      id: `solver_eq_${Date.now()}_${idx}`,
      type: eq.type,
      expr: eq.expr,
      exprY: eq.exprY,
      color: eq.color ?? PALETTE[idx % PALETTE.length],
      visible: true,
    }));
    if (solverGraphPayload.replaceExisting ?? true) {
      setEquations2D(incomingEqs);
      setPoints2D(solverGraphPayload.points);
      setShadedRegions2D(solverGraphPayload.shadedRegions ?? []);
    } else {
      setEquations2D((prev) => [...prev, ...incomingEqs]);
      setPoints2D((prev) => [...prev, ...solverGraphPayload.points]);
      if (solverGraphPayload.shadedRegions?.length) {
        setShadedRegions2D((prev) => [...prev, ...solverGraphPayload.shadedRegions!]);
      }
    }
    if (solverGraphPayload.viewport) {
      setViewport(solverGraphPayload.viewport);
    } else if (solverGraphPayload.points.length > 0) {
      setViewport(computeViewportForPoints(solverGraphPayload.points));
    }
    setShowCriticalMarkers(true);
    setShowPointCoordinates(solverGraphPayload.points.length > 0);
    setSyncedSolverTitle(solverGraphPayload.title);
    setInlineSolveSummary(null);
    setInlineSolveError(null);
    onConsumedSolverPayload?.();
  }, [solverGraphPayload, onConsumedSolverPayload]);

  const criticalPoints = useMemo(
    () => computeCriticalPoints2D(equations2D, viewport, angleMode),
    [equations2D, viewport, angleMode],
  );

  // Draw 2D Canvas
  useEffect(() => {
    if (mode !== '2d') return;
    const canvas = canvas2DRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width));
    const h = Math.max(260, Math.floor(rect.height));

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
      equations2D,
      viewport,
      angleMode,
      criticalPoints,
      hover2D,
      isDark,
      showImaginaryBranch,
      points2D,
      showPointCoordinates,
      showCriticalMarkers,
      shadedRegions2D,
      { showGraphLabels, showCurveLabels: showGraphLabels },
    );
    ctx.restore();
  }, [
    mode,
    equations2D,
    viewport,
    angleMode,
    criticalPoints,
    hover2D,
    isDark,
    showImaginaryBranch,
    points2D,
    showPointCoordinates,
    showCriticalMarkers,
    shadedRegions2D,
    showGraphLabels,
    isFullscreen,
    stageTick,
    isMobile,
  ]);

  // Escape key exits Full Screen cleanly and locks background page scroll while active
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
        setFsDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  // Automatically resize 2D & 3D plotters whenever stage container dimensions change
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setStageTick((t) => t + 1);
      if (mode === '3d') {
        requestAnimationFrame(() => plotter3DRef.current?.resize());
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, isFullscreen]);

  useEffect(() => {
    if (mode !== '2d') return;
    const onResize = () => {
      setViewport((v) => ({ ...v }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [mode]);

  useEffect(() => {
    if (mode === '3d' && plotter3DRef.current) {
      const id = requestAnimationFrame(() => plotter3DRef.current?.resize());
      return () => cancelAnimationFrame(id);
    }
  }, [isMobile, controlsCollapsed, mobilePanelOpen, mode, isFullscreen, fsDrawerOpen]);

  // Mount / Unmount 3D WebGL Renderer cleanly once per 3D mode activation
  useEffect(() => {
    if (mode !== '3d') return;
    const container = mount3DRef.current;
    if (!container) return;

    const controller = new Plotter3DController(container, isDark);
    controller.setShowLabels(showGraphLabels);
    plotter3DRef.current = controller;
    controller.updateSurfaces(surfaces3D, angleMode);

    const onResize = () => controller.resize();
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      controller.dispose();
      plotter3DRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    if (mode === '3d' && plotter3DRef.current) {
      plotter3DRef.current.setTheme(isDark);
    }
  }, [isDark, mode]);

  useEffect(() => {
    if (mode === '3d' && plotter3DRef.current) {
      plotter3DRef.current.setShowLabels(showGraphLabels);
    }
  }, [showGraphLabels, mode]);

  useEffect(() => {
    if (mode === '3d' && plotter3DRef.current) {
      plotter3DRef.current.updateSurfaces(surfaces3D, angleMode);
    }
  }, [surfaces3D, angleMode, mode]);

  /* ---------------- 2D Pointer Pan, Pinch-to-Zoom, Point Placement & Trace ---------------- */
  const handle2DPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (clickToAddPoint && e.button === 0) {
      const canvas = canvas2DRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const wx = viewport.xMin + ((e.clientX - rect.left) / rect.width) * (viewport.xMax - viewport.xMin);
        const wy = viewport.yMax - ((e.clientY - rect.top) / rect.height) * (viewport.yMax - viewport.yMin);
        const rx = Number(wx.toFixed(2));
        const ry = Number(wy.toFixed(2));
        setPoints2D((prev) => [
          ...prev,
          {
            id: `pt_${Date.now()}_${prev.length + 1}`,
            x: rx,
            y: ry,
            label: `P${prev.length + 1}`,
            color: PALETTE[prev.length % PALETTE.length],
            source: 'manual',
          },
        ]);
        setShowPointCoordinates(true);
        setShowCriticalMarkers(true);
        setInlineSolveError(null);
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    pointers2D.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers2D.current.size === 2) {
      const pts = Array.from(pointers2D.current.values());
      pinchDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  };

  const handle2DPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvas2DRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    if (pointers2D.current.has(e.pointerId)) {
      const prev = pointers2D.current.get(e.pointerId)!;
      pointers2D.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers2D.current.size === 1) {
        const dxPx = e.clientX - prev.x;
        const dyPx = e.clientY - prev.y;
        const xSpan = viewport.xMax - viewport.xMin;
        const ySpan = viewport.yMax - viewport.yMin;
        const dxWorld = (dxPx / rect.width) * xSpan;
        const dyWorld = (dyPx / rect.height) * ySpan;
        setViewport((v) => ({
          xMin: v.xMin - dxWorld,
          xMax: v.xMax - dxWorld,
          yMin: v.yMin + dyWorld,
          yMax: v.yMax + dyWorld,
        }));
        setHover2D(null);
      } else if (pointers2D.current.size === 2 && pinchDistRef.current) {
        const pts = Array.from(pointers2D.current.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (dist > 10) {
          const factor = pinchDistRef.current / dist;
          pinchDistRef.current = dist;
          zoom2D(factor);
        }
      }
      return;
    }

    // Hover trace cursor
    const trace = findNearestTracePoint(
      e.clientX - rect.left,
      e.clientY - rect.top,
      rect.width,
      rect.height,
      equations2D,
      viewport,
      angleMode,
      criticalPoints,
      showImaginaryBranch,
      points2D,
      showCriticalMarkers,
    );
    setHover2D(trace);
  };

  const handle2DPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers2D.current.delete(e.pointerId);
    if (pointers2D.current.size < 2) {
      pinchDistRef.current = null;
    }
  };

  const zoom2D = (factor: number) => {
    setViewport((v) => {
      const cx = (v.xMin + v.xMax) / 2;
      const cy = (v.yMin + v.yMax) / 2;
      const halfX = ((v.xMax - v.xMin) / 2) * factor;
      const halfY = ((v.yMax - v.yMin) / 2) * factor;
      return { xMin: cx - halfX, xMax: cx + halfX, yMin: cy - halfY, yMax: cy + halfY };
    });
  };

  const resetView2D = () =>
    setViewport(points2D.length > 0 ? computeViewportForPoints(points2D) : { xMin: -8, xMax: 8, yMin: -5, yMax: 5 });

  const handleAddManualPoint = () => {
    const xVal = Number(newPointX);
    const yVal = Number(newPointY);
    if (!Number.isFinite(xVal) || !Number.isFinite(yVal)) {
      setInlineSolveError('Enter valid numeric x and y coordinates to add a point.');
      return;
    }
    setInlineSolveError(null);
    const nextPt: PlotPoint2D = {
      id: `pt_${Date.now()}_${points2D.length + 1}`,
      x: xVal,
      y: yVal,
      label: `P${points2D.length + 1}`,
      color: PALETTE[points2D.length % PALETTE.length],
      source: 'manual',
    };
    const nextList = [...points2D, nextPt];
    setPoints2D(nextList);
    setShowPointCoordinates(true);
    setShowCriticalMarkers(true);
    setViewport(computeViewportForPoints(nextList));
  };

  const handleRemoveAllPoints = () => {
    setPoints2D([]);
    setShadedRegions2D([]);
    setShowPointCoordinates(false);
    setShowCriticalMarkers(false);
    setInlineSolveSummary(null);
    setInlineSolveError(null);
    setSyncedSolverTitle(null);
  };

  const handleSolveParabolaDirectlyOnGraph = () => {
    const candidatePts = points2D.filter((p) => p.source !== 'critical');
    if (candidatePts.length < 3) {
      setInlineSolveError('Add at least 3 points on the graph to solve a parabola directly.');
      return;
    }
    try {
      const p3 = candidatePts.slice(0, 3);
      const res = solveParabolaFromThreePoints(
        [
          { x: p3[0].x, y: p3[0].y },
          { x: p3[1].x, y: p3[1].y },
          { x: p3[2].x, y: p3[2].y },
        ],
        'auto',
      );
      const isImplicit = res.orientation === 'horizontal';
      const eqObj: Plot2DEquation = {
        id: `solved_para_${Date.now()}`,
        type: isImplicit ? 'implicit' : 'explicit',
        expr: res.plotExpression,
        color: '#0284C7',
        visible: true,
      };
      setEquations2D((prev) => [
        ...prev.filter((eq) => !eq.id.startsWith('solved_para_')),
        eqObj,
      ]);

      const solvedMarkers: PlotPoint2D[] = [];
      if (res.analysis?.vertex) {
        solvedMarkers.push({
          id: `solved_vertex_${Date.now()}`,
          x: res.analysis.vertex.x,
          y: res.analysis.vertex.y,
          label: 'Vertex',
          color: '#10B981',
          source: 'solver',
        });
      }
      if (res.analysis?.foci[0]) {
        solvedMarkers.push({
          id: `solved_focus_${Date.now()}`,
          x: res.analysis.foci[0].x,
          y: res.analysis.foci[0].y,
          label: 'Focus',
          color: '#F59E0B',
          source: 'solver',
        });
      }

      const basePts = p3.map((p, idx) => ({ ...p, label: `P${idx + 1}` }));
      const combined = [...basePts, ...solvedMarkers];
      setPoints2D(combined);
      setViewport(computeViewportForPoints(combined));
      setShowPointCoordinates(true);
      setShowCriticalMarkers(true);
      setInlineSolveError(null);
      setInlineSolveSummary(
        res.isCollinear
          ? `Collinear line: ${res.plotExpression}`
          : `Solved ${res.orientation} parabola: ${res.plotExpression}${
              res.analysis?.vertex
                ? ` · Vertex (${formatCoordValue(res.analysis.vertex.x)}, ${formatCoordValue(res.analysis.vertex.y)})`
                : ''
            }`,
      );
    } catch (err) {
      setInlineSolveError(err instanceof Error ? err.message : 'Unable to solve parabola from points');
    }
  };

  const handleFitRegressionOnGraph = () => {
    if (points2D.length < 2) {
      setInlineSolveError('Add at least 2 points on the graph to fit a regression curve.');
      return;
    }
    try {
      const model = points2D.length >= 3 ? 'quadratic' : 'linear';
      const reg = computeRegression(
        points2D.map((p) => ({ x: p.x, y: p.y })),
        model,
      );
      const expr = reg.equation.replace(/^\s*y\s*=\s*/i, '').replace(/x²/g, 'x^2');
      setEquations2D((prev) => [
        ...prev.filter((eq) => !eq.id.startsWith('solved_reg_')),
        {
          id: `solved_reg_${Date.now()}`,
          type: 'explicit',
          expr,
          color: '#7C3AED',
          visible: true,
        },
      ]);
      setShowPointCoordinates(true);
      setInlineSolveError(null);
      setInlineSolveSummary(`${reg.equation} (R² = ${reg.rSquared.toFixed(4)})`);
    } catch (err) {
      setInlineSolveError(err instanceof Error ? err.message : 'Unable to fit regression curve');
    }
  };

  const activeSurface = surfaces3D[0];
  const updateActiveSurface = (patch: Partial<Plot3DSurface>) => {
    setSurfaces3D((prev) => [{ ...prev[0], ...patch }, ...prev.slice(1)]);
  };

  const isSidebarVisible = isMobile ? mobilePanelOpen : !controlsCollapsed;
  const showSecondarySidebarTools = !isMobile || showMobileGraphExtras;
  const primary2DEq = equations2D[0];

  return (
    <section
      aria-label="Interactive 2D and 3D Graphing Studio"
      className={isMobile ? 'px-3 py-2 space-y-2' : 'max-w-7xl mx-auto px-6 py-3 space-y-3'}
    >
      {/* Mode Switcher Bar (flex-wrap prioritized) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl order-1">
          <button
            type="button"
            onClick={() => setMode('2d')}
            className={`min-h-[38px] px-3.5 py-1 rounded-lg text-xs md:text-sm font-semibold transition-colors cursor-pointer ${
              mode === '2d'
                ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {isMobile ? '2D' : '2D Plotter'}
          </button>
          <button
            type="button"
            onClick={() => setMode('3d')}
            className={`min-h-[38px] px-3.5 py-1 rounded-lg text-xs md:text-sm font-semibold transition-colors cursor-pointer ${
              mode === '3d'
                ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {isMobile ? '3D' : '3D WebGL Plotter'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 order-2">
          <button
            type="button"
            data-testid="graph-labels-btn"
            aria-pressed={showGraphLabels}
            onClick={() => setShowGraphLabels((s) => !s)}
            className={`min-h-[38px] px-2.5 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 border cursor-pointer transition-colors ${
              showGraphLabels
                ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Tag className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isMobile ? 'Labels' : showGraphLabels ? 'Labels: On' : 'Labels: Off'}</span>
          </button>

          {mode === '2d' && (!isMobile || points2D.length > 0 || showMobileGraphExtras) && (
            <>
              <button
                type="button"
                data-testid="graph-show-points-btn"
                aria-pressed={showPointCoordinates}
                onClick={() => {
                  const next = !showPointCoordinates;
                  setShowPointCoordinates(next);
                  if (next) setShowCriticalMarkers(true);
                }}
                className={`min-h-[38px] px-2.5 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 border cursor-pointer transition-colors ${
                  showPointCoordinates
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                {showPointCoordinates ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>
                  {isMobile
                    ? 'Points'
                    : showPointCoordinates
                      ? 'Showing Points with Coordinates'
                      : 'Show Points with Coordinates'}
                </span>
              </button>

              <button
                type="button"
                data-testid="graph-remove-points-btn"
                onClick={handleRemoveAllPoints}
                className="min-h-[38px] px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/70 text-xs font-semibold whitespace-nowrap shrink-0 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isMobile ? 'Clear Pts' : 'Remove Points'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="graph-toggle-sidebar-btn"
            onClick={() => (isMobile ? setMobilePanelOpen((o) => !o) : setControlsCollapsed((c) => !c))}
            className={`min-h-[38px] px-3 py-1 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              isSidebarVisible && isMobile
                ? 'bg-sky-600 text-white border-sky-600'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            {isMobile
              ? (mobilePanelOpen ? 'Hide Panel' : `Equations (${mode === '2d' ? equations2D.length : 1})`)
              : (controlsCollapsed ? 'Show Equations Panel' : 'Hide Equations Panel')}
          </button>

          <button
            type="button"
            data-testid="graph-fullscreen-btn"
            onClick={() => setIsFullscreen(true)}
            className="min-h-[38px] px-3 py-1 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isMobile ? 'Full' : 'Full Screen'}</span>
          </button>
        </div>
      </div>

      {/* Mobile Prioritized Primary Equation Bar (keeps core input above the canvas while sidebar is hidden) */}
      {(isMobile || controlsCollapsed) && !isFullscreen && (
        <div
          data-testid="graph-quick-input-bar"
          className="grid grid-cols-12 gap-2 items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2"
        >
          {mode === '2d' && primary2DEq ? (
            <>
              <div className="col-span-2 flex items-center justify-center gap-1.5 font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: primary2DEq.color }}
                  aria-hidden="true"
                />
                <span>{primary2DEq.type === 'explicit' ? 'y=' : primary2DEq.type === 'polar' ? 'r=' : 'eq'}</span>
              </div>
              <input
                type="text"
                aria-label="Primary 2D equation expression"
                value={primary2DEq.expr}
                onChange={(e) =>
                  setEquations2D((prev) =>
                    prev.map((it, idx) => (idx === 0 ? { ...it, expr: e.target.value, visible: true } : it)),
                  )
                }
                className="col-span-10 min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </>
          ) : (
            <>
              <span className="col-span-2 text-center font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                z=
              </span>
              <input
                type="text"
                aria-label="Primary 3D surface expression"
                value={activeSurface.exprZ}
                onChange={(e) => updateActiveSurface({ exprZ: e.target.value })}
                className="col-span-10 min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </>
          )}
        </div>
      )}

      {/* Main Split Stage with CSS Grid subgrid alignment */}
      <div className={isMobile ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch'}>
        {/* Equation Controls Sidebar (dynamically hidden on mobile unless expanded) */}
        {isSidebarVisible && (
          <div
            data-testid="graph-sidebar-panel"
            className={`${
              isMobile
                ? 'order-2 grid'
                : 'hidden md:grid md:col-span-4 max-h-[560px] overflow-y-auto precision-scroll'
            } grid-cols-12 gap-y-2.5 content-start bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5`}
          >
            {mode === '2d' ? (
              <>
                <div className="col-span-12 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    2D Equations ({equations2D.length})
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEquations2D((prev) => [
                          ...prev,
                          {
                            id: `eq_${Date.now()}`,
                            type: 'explicit',
                            expr: '¹⁰⁰√(x)',
                            color: PALETTE[prev.length % PALETTE.length],
                            visible: true,
                          },
                        ])
                      }
                      className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-mono font-semibold cursor-pointer"
                    >
                      + ¹⁰⁰√(x)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEquations2D((prev) => [
                          ...prev,
                          {
                            id: `eq_${Date.now()}`,
                            type: 'explicit',
                            expr: 'cos(x)',
                            color: PALETTE[prev.length % PALETTE.length],
                            visible: true,
                          },
                        ])
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add Curve</span>
                    </button>
                  </div>
                </div>

                {showSecondarySidebarTools && (
                  <div className="col-span-12 flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Complex Branch Im(ⁿ√x) (dashed on x &lt; 0)
                    </span>
                    <button
                      type="button"
                      aria-pressed={showImaginaryBranch}
                      onClick={() => setShowImaginaryBranch((s) => !s)}
                      className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                        showImaginaryBranch
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {showImaginaryBranch ? 'Shown' : 'Hidden'}
                    </button>
                  </div>
                )}

                <div className="col-span-12 grid grid-cols-subgrid gap-y-2 max-h-[360px] overflow-y-auto precision-scroll">
                  {equations2D.map((eq, idx) => (
                    <div
                      key={eq.id}
                      className="col-span-12 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: eq.color }}
                            aria-hidden="true"
                          />
                          <select
                            aria-label={`Equation ${idx + 1} type`}
                            value={eq.type}
                            onChange={(e) => {
                              const nextType = e.target.value as Plot2DType;
                              setEquations2D((prev) =>
                                prev.map((item) =>
                                  item.id === eq.id
                                    ? {
                                        ...item,
                                        type: nextType,
                                        expr:
                                          nextType === 'implicit'
                                            ? 'x^2 + y^2 = 9'
                                            : nextType === 'polar'
                                              ? '2*sin(4*theta)'
                                              : nextType === 'parametric'
                                                ? '3*cos(t)'
                                                : item.expr,
                                        exprY: nextType === 'parametric' ? '2*sin(t)' : item.exprY,
                                      }
                                    : item,
                                ),
                              );
                            }}
                            className="min-h-[34px] px-2 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium"
                          >
                            <option value="explicit">y = f(x)</option>
                            <option value="implicit">F(x,y) = 0</option>
                            <option value="polar">r = f(θ)</option>
                            <option value="parametric">(x(t), y(t))</option>
                          </select>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={eq.visible ? `Hide curve ${idx + 1}` : `Show curve ${idx + 1}`}
                            onClick={() =>
                              setEquations2D((prev) =>
                                prev.map((it) => (it.id === eq.id ? { ...it, visible: !it.visible } : it)),
                              )
                            }
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {eq.visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                          </button>
                          {equations2D.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Delete curve ${idx + 1}`}
                              onClick={() => setEquations2D((prev) => prev.filter((it) => it.id !== eq.id))}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <input
                        type="text"
                        aria-label={`Equation ${idx + 1} expression`}
                        value={eq.expr}
                        onChange={(e) =>
                          setEquations2D((prev) =>
                            prev.map((it) => (it.id === eq.id ? { ...it, expr: e.target.value } : it)),
                          )
                        }
                        className="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
                      />

                      {eq.type === 'parametric' && (
                        <input
                          type="text"
                          aria-label={`Equation ${idx + 1} y(t) expression`}
                          value={eq.exprY ?? ''}
                          placeholder="y(t), e.g. 2*sin(t)"
                          onChange={(e) =>
                            setEquations2D((prev) =>
                              prev.map((it) => (it.id === eq.id ? { ...it, exprY: e.target.value } : it)),
                            )
                          }
                          className="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
                        />
                      )}
                    </div>
                  ))}
                </div>

                  {/* Mobile toggle for secondary Points / Solver / Critical Point tools */}
                  {isMobile && (
                    <div className="col-span-12 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setShowMobileGraphExtras((s) => !s)}
                        className="w-full min-h-[36px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {showMobileGraphExtras ? 'Hide Points & Solver Tools' : 'Show Points, Regression & Critical Points'}
                      </button>
                    </div>
                  )}

                  {/* Direct Points & Solver Sync Section (dynamically hidden on mobile unless expanded) */}
                  {showSecondarySidebarTools && (
                  <div className="col-span-12 grid grid-cols-subgrid pt-2 border-t border-slate-100 dark:border-slate-800 gap-y-2.5">
                    <div className="col-span-12 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                        <span>Graph Points ({points2D.length})</span>
                      </span>
                      <button
                        type="button"
                        aria-pressed={clickToAddPoint}
                        onClick={() => setClickToAddPoint((c) => !c)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          clickToAddPoint
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {clickToAddPoint ? 'Click Canvas: ON' : 'Click Graph to Add Point'}
                      </button>
                    </div>

                    <div className="col-span-12 grid grid-cols-subgrid gap-1.5 items-center">
                      <input
                        type="number"
                        step="any"
                        aria-label="New point x coordinate"
                        value={newPointX}
                        onChange={(e) => setNewPointX(e.target.value)}
                        placeholder="x"
                        className="col-span-4 min-h-[38px] px-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-center"
                      />
                      <input
                        type="number"
                        step="any"
                        aria-label="New point y coordinate"
                        value={newPointY}
                        onChange={(e) => setNewPointY(e.target.value)}
                        placeholder="y"
                        className="col-span-4 min-h-[38px] px-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-center"
                      />
                      <button
                        type="button"
                        data-testid="graph-add-point-btn"
                        onClick={handleAddManualPoint}
                        className="col-span-4 min-h-[38px] px-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        + Add Point
                      </button>
                    </div>

                    {points2D.length > 0 && (
                      <div data-testid="graph-points-list" className="col-span-12 max-h-32 overflow-y-auto precision-scroll space-y-1">
                        {points2D.map((pt) => (
                          <div
                            key={pt.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums"
                          >
                            <div className="flex items-center gap-1.5 truncate">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: pt.color ?? '#0EA5E9' }}
                                aria-hidden="true"
                              />
                              <span className="font-semibold text-slate-800 dark:text-slate-200">{pt.label ?? 'Pt'}:</span>
                              <span className="text-slate-600 dark:text-slate-300">
                                ({formatCoordValue(pt.x)}, {formatCoordValue(pt.y)})
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label={`Remove point ${pt.label ?? ''}`}
                              onClick={() => setPoints2D((prev) => prev.filter((item) => item.id !== pt.id))}
                              className="text-rose-500 hover:text-rose-600 px-1.5 font-sans font-bold cursor-pointer"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Direct Graph -> Solver Actions */}
                    <div className="col-span-12 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                        <span>Direct Solver ↔ Graph Actions</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          data-testid="graph-solve-parabola-btn"
                          onClick={handleSolveParabolaDirectlyOnGraph}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Solve Parabola (3 Pts)
                        </button>
                        <button
                          type="button"
                          onClick={handleFitRegressionOnGraph}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Fit Regression
                        </button>
                        {onOpenInSolver && points2D.length >= 3 && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenInSolver({
                                kind: 'three_points',
                                points: points2D.slice(0, 3).map((p) => ({
                                  x: formatCoordValue(p.x),
                                  y: formatCoordValue(p.y),
                                })),
                              })
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Open Steps in Solver
                          </button>
                        )}
                        {onOpenInSolver && equations2D[0]?.expr.trim() && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                const activeEq = equations2D.find((e) => e.visible && e.expr.trim()) ?? equations2D[0];
                                const raw = activeEq.expr.trim();
                                onOpenInSolver({
                                  kind: 'calculus',
                                  mode: 'curve_analysis',
                                  expression: raw.replace(/^\s*y\s*=\s*/i, ''),
                                });
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-sky-700 dark:text-sky-400 cursor-pointer"
                            >
                              Calculus Analysis
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const activeEq = equations2D.find((e) => e.visible && e.expr.trim()) ?? equations2D[0];
                                const raw = activeEq.expr.trim();
                                const eqText =
                                  activeEq.type === 'explicit' && !raw.includes('=') ? `y = ${raw}` : raw;
                                onOpenInSolver({ kind: 'conic_equation', equation: eqText });
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              Analyze Conic
                            </button>
                          </>
                        )}
                      </div>
                      {inlineSolveError && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400">{inlineSolveError}</div>
                      )}
                      {inlineSolveSummary && (
                        <div
                          data-testid="graph-inline-solve-summary"
                          className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 break-all"
                        >
                          {inlineSolveSummary}
                        </div>
                      )}
                      {syncedSolverTitle && (
                        <div className="text-[11px] text-sky-700 dark:text-sky-400">
                          Synced from Solver: <span className="font-semibold">{syncedSolverTitle}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  )}

                  {/* Snap Critical Points Summary (hidden on mobile unless extras expanded) */}
                  {showSecondarySidebarTools && (
                    <div className="col-span-12 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                        Detected Critical Points ({showCriticalMarkers ? criticalPoints.length : 0})
                      </div>
                      <div className="max-h-24 overflow-y-auto precision-scroll space-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {showCriticalMarkers &&
                          criticalPoints.slice(0, 10).map((cp, i) => (
                            <div key={i}>
                              {cp.label}: ({cp.x.toFixed(4)}, {cp.y.toFixed(4)})
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </>
            ) : (
              /* 3D Surface Controls */
              <div className="col-span-12 space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  3D Surface &amp; Parametric Plotter
                </h2>

                {showSecondarySidebarTools && (
                  <div className="flex flex-wrap gap-1.5">
                    {PRESETS_3D.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => updateActiveSurface(p.patch)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <label htmlFor="plot3d-type" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Coordinate System
                  </label>
                  <select
                    id="plot3d-type"
                    value={activeSurface.type}
                    onChange={(e) => updateActiveSurface({ type: e.target.value as Plot3DType })}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-medium"
                  >
                    <option value="surface">Cartesian Surface z = f(x, y)</option>
                    <option value="parametric">Parametric Surface (x(u,v), y(u,v), z(u,v))</option>
                    <option value="curve">3D Space Curve (x(t), y(t), z(t))</option>
                    <option value="spherical">Spherical r = f(theta, phi)</option>
                    <option value="cylindrical">Cylindrical z = f(r, theta)</option>
                  </select>
                </div>

                {(activeSurface.type === 'parametric' || activeSurface.type === 'curve') && (
                  <>
                    <div>
                      <label htmlFor="plot3d-x" className="block text-xs text-slate-500 mb-1">
                        {activeSurface.type === 'curve' ? 'x(t)' : 'x(u, v)'}
                      </label>
                      <input
                        id="plot3d-x"
                        type="text"
                        value={activeSurface.exprX ?? ''}
                        onChange={(e) => updateActiveSurface({ exprX: e.target.value })}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="plot3d-y" className="block text-xs text-slate-500 mb-1">
                        {activeSurface.type === 'curve' ? 'y(t)' : 'y(u, v)'}
                      </label>
                      <input
                        id="plot3d-y"
                        type="text"
                        value={activeSurface.exprY ?? ''}
                        onChange={(e) => updateActiveSurface({ exprY: e.target.value })}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="plot3d-z" className="block text-xs text-slate-500 mb-1">
                    {activeSurface.type === 'surface'
                      ? 'z = f(x, y)'
                      : activeSurface.type === 'spherical'
                        ? 'r(theta, phi)'
                        : activeSurface.type === 'cylindrical'
                          ? 'z(r, theta)'
                          : 'z'}
                  </label>
                  <input
                    id="plot3d-z"
                    type="text"
                    value={activeSurface.exprZ}
                    onChange={(e) => updateActiveSurface({ exprZ: e.target.value })}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="plot3d-shading" className="block text-xs text-slate-500 mb-1">
                      Shader Ramp
                    </label>
                    <select
                      id="plot3d-shading"
                      value={activeSurface.shading}
                      onChange={(e) => updateActiveSurface({ shading: e.target.value as Shading3DMode })}
                      className="w-full min-h-[40px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <option value="viridis">Viridis Heatmap</option>
                      <option value="coolwarm">Coolwarm</option>
                      <option value="contour">Contour Bands</option>
                      <option value="wireframe">Wireframe Only</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => updateActiveSurface({ wireframeOverlay: !activeSurface.wireframeOverlay })}
                      className={`w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                        activeSurface.wireframeOverlay
                          ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Grid Mesh: {activeSurface.wireframeOverlay ? 'On' : 'Off'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Plot Canvas Viewport (switches cleanly to full-viewport Full Screen mode) */}
        <div
          ref={stageContainerRef}
          data-testid="graph-stage-container"
          data-fullscreen={isFullscreen ? 'true' : 'false'}
          className={
            isFullscreen
              ? 'fixed inset-0 z-50 w-screen h-[100dvh] bg-white dark:bg-slate-950 flex flex-col overflow-hidden'
              : `${
                  isMobile
                    ? 'order-1 min-h-[300px]'
                    : `${isSidebarVisible ? 'md:col-span-8' : 'md:col-span-12'} h-[calc(100vh-185px)] min-h-[420px] max-h-[560px]`
                } relative bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col`
          }
        >
          {/* Full Screen Top HUD Bar */}
          {isFullscreen && (
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
                  <button
                    type="button"
                    onClick={() => setMode('2d')}
                    className={`min-h-[34px] px-3 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      mode === '2d'
                        ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    2D
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('3d')}
                    className={`min-h-[34px] px-3 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      mode === '3d'
                        ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    3D
                  </button>
                </div>

                {/* Active Equation / Surface Legend Chips */}
                {mode === '2d' ? (
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    {equations2D.slice(0, isMobile ? 2 : 4).map((eq) => (
                      <button
                        key={eq.id}
                        type="button"
                        onClick={() =>
                          setEquations2D((prev) =>
                            prev.map((it) => (it.id === eq.id ? { ...it, visible: !it.visible } : it)),
                          )
                        }
                        title="Toggle curve visibility"
                        className={`min-h-[30px] px-2.5 py-0.5 rounded-lg border text-[11px] font-mono flex items-center gap-1.5 cursor-pointer transition-opacity ${
                          eq.visible
                            ? 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                            : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-400 line-through opacity-60'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: eq.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate max-w-[140px]">
                          {eq.type === 'explicit' ? `y=${eq.expr}` : eq.expr}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate max-w-[260px]">
                    {activeSurface.type === 'surface'
                      ? `z = ${activeSurface.exprZ}`
                      : activeSurface.type === 'spherical'
                        ? `r = ${activeSurface.exprZ}`
                        : activeSurface.exprZ}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-pressed={showGraphLabels}
                  onClick={() => setShowGraphLabels((s) => !s)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1 border cursor-pointer ${
                    showGraphLabels
                      ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isMobile ? 'Labels' : showGraphLabels ? 'Labels: On' : 'Labels: Off'}</span>
                </button>

                {mode === '2d' && (
                  <button
                    type="button"
                    aria-pressed={showPointCoordinates}
                    onClick={() => {
                      const next = !showPointCoordinates;
                      setShowPointCoordinates(next);
                      if (next) setShowCriticalMarkers(true);
                    }}
                    className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1 border cursor-pointer ${
                      showPointCoordinates
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {showPointCoordinates ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>Points</span>
                  </button>
                )}

                <button
                  type="button"
                  aria-expanded={fsDrawerOpen}
                  onClick={() => setFsDrawerOpen((o) => !o)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1 border cursor-pointer ${
                    fsDrawerOpen
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isMobile ? 'Edit' : 'Equations'}</span>
                </button>

                <button
                  type="button"
                  data-testid="graph-exit-fullscreen-btn"
                  onClick={() => {
                    setIsFullscreen(false);
                    setFsDrawerOpen(false);
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Exit Full Screen</span>
                </button>
              </div>
            </div>
          )}

          <div className="relative flex-1 min-h-0 flex overflow-hidden">
            {/* Quick Equations Drawer inside Full Screen */}
            {isFullscreen && fsDrawerOpen && (
              <div className="w-72 sm:w-80 h-full overflow-y-auto precision-scroll bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 p-3 space-y-2.5 shrink-0 z-10">
                {mode === '2d' ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        2D Curves ({equations2D.length})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEquations2D((prev) => [
                            ...prev,
                            {
                              id: `eq_${Date.now()}`,
                              type: 'explicit',
                              expr: 'cos(x)',
                              color: PALETTE[prev.length % PALETTE.length],
                              visible: true,
                            },
                          ])
                        }
                        className="min-h-[32px] px-2.5 rounded-lg bg-sky-600 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add</span>
                      </button>
                    </div>
                    <div className="space-y-2">
                      {equations2D.map((eq, idx) => (
                        <div
                          key={eq.id}
                          className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: eq.color }}
                              aria-hidden="true"
                            />
                            <input
                              type="text"
                              aria-label={`Fullscreen equation ${idx + 1}`}
                              value={eq.expr}
                              onChange={(e) =>
                                setEquations2D((prev) =>
                                  prev.map((it) => (it.id === eq.id ? { ...it, expr: e.target.value } : it)),
                                )
                              }
                              className="flex-1 min-w-0 min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-xs"
                            />
                            <button
                              type="button"
                              aria-label={eq.visible ? 'Hide curve' : 'Show curve'}
                              onClick={() =>
                                setEquations2D((prev) =>
                                  prev.map((it) => (it.id === eq.id ? { ...it, visible: !it.visible } : it)),
                                )
                              }
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {eq.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="space-y-2.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                      3D Surface Formula
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {PRESETS_3D.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => updateActiveSurface(p.patch)}
                          className="min-h-[30px] px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      aria-label="Fullscreen 3D z expression"
                      value={activeSurface.exprZ}
                      onChange={(e) => updateActiveSurface({ exprZ: e.target.value })}
                      className="w-full min-h-[38px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            {mode === '2d' ? (
              <div className="relative flex-1 min-w-0 min-h-0 flex flex-col">
                <canvas
                  ref={canvas2DRef}
                  data-testid="canvas-2d"
                  onPointerDown={handle2DPointerDown}
                  onPointerMove={handle2DPointerMove}
                  onPointerUp={handle2DPointerUp}
                  onPointerCancel={handle2DPointerUp}
                  onPointerLeave={() => setHover2D(null)}
                  onWheel={(e) => {
                    e.preventDefault();
                    zoom2D(e.deltaY > 0 ? 1.12 : 0.89);
                  }}
                  className={`w-full flex-1 ${isFullscreen ? 'h-full' : isMobile ? 'min-h-[300px]' : 'min-h-[420px]'} block touch-canvas cursor-crosshair`}
                />

                {/* Solid HUD overlays (no backdrop-blur over canvas) */}
                <div className="absolute top-3 right-3 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => zoom2D(0.75)}
                    aria-label="Zoom in 2D graph"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shadow-xs cursor-pointer"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoom2D(1.33)}
                    aria-label="Zoom out 2D graph"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shadow-xs cursor-pointer"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={resetView2D}
                    aria-label="Reset 2D viewport"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shadow-xs cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                  {!isFullscreen && (
                    <button
                      type="button"
                      data-testid="canvas-fullscreen-btn"
                      onClick={() => setIsFullscreen(true)}
                      aria-label="Enter full screen 2D graph"
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shadow-xs cursor-pointer"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {hover2D ? (
                  <div className="absolute bottom-3 left-3 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums shadow-xs">
                    {hover2D.snappedPlotPoint?.label
                      ? `${hover2D.snappedPlotPoint.label}: `
                      : hover2D.snappedPoint
                        ? `${hover2D.snappedPoint.label}: `
                        : hover2D.isImaginary
                          ? 'Im(ⁿ√x): '
                          : ''}
                    ({hover2D.x.toFixed(4)}, {hover2D.y.toFixed(4)}{hover2D.isImaginary ? 'i' : ''})
                  </div>
                ) : isFullscreen ? (
                  <div className="absolute bottom-3 left-3 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums shadow-xs">
                    x: [{formatCoordValue(viewport.xMin)}, {formatCoordValue(viewport.xMax)}] · y: [{formatCoordValue(viewport.yMin)}, {formatCoordValue(viewport.yMax)}]
                  </div>
                ) : null}
              </div>
            ) : (
              <div className={`relative flex-1 min-w-0 min-h-0 ${isFullscreen ? 'h-full' : isMobile ? 'min-h-[300px]' : 'min-h-[420px]'}`}>
                {/* Isolated empty mount ref for Three.js WebGLRenderer */}
                <div ref={mount3DRef} data-testid="canvas-3d-mount" className="w-full h-full touch-canvas" />
                <div className="absolute top-3 right-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => plotter3DRef.current?.resetCamera()}
                    className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reset Camera</span>
                  </button>
                  {!isFullscreen && (
                    <button
                      type="button"
                      data-testid="canvas-fullscreen-btn"
                      onClick={() => setIsFullscreen(true)}
                      aria-label="Enter full screen 3D graph"
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shadow-xs cursor-pointer"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="absolute bottom-3 left-3 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  Drag to orbit · Scroll or pinch to zoom · Red=X, Green=Y, Blue=Z
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
