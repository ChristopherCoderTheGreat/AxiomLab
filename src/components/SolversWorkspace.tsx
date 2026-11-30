import { Check, ChevronDown, ChevronUp, FileCode2, SlidersHorizontal, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useFormatMode } from '../context/LayoutModeContext';
import { computeViewportForPoints } from '../graphing/Plotter2D';
import { analyzeConic, extractConicCoefficients, solveParabolaFromThreePoints } from '../solvers/ConicsSolver';
import {
  computeDescriptiveStats,
  computeRegression,
  convertUnit,
  findPolynomialRoots,
  RegressionResult,
  solveLinearSystem,
  solveNonlinearSystem,
  solveTriangle,
  UNIT_CATEGORIES,
} from '../solvers/EquationsAndStats';
import {
  convertScientificNotation,
  solveFractionSimplification,
  solveRadicalSimplification,
} from '../solvers/FractionAndRadicalSolver';
import { AngleMode, CalculusOperation, PlotPoint2D, SolverGraphPayload, SolverIncomingRequest } from '../types/math';
import { BatchAndVariablesPanel } from './BatchAndVariablesPanel';
import { CalculusPanel } from './CalculusPanel';
import { MathTex } from './MathTex';
import { SolverGraphPanel } from './SolverGraphPanel';

type SolverTab = 'calculus' | 'batch' | 'conics' | 'simplifier' | 'systems' | 'polynomial' | 'triangle' | 'units' | 'stats';

interface SolversWorkspaceProps {
  onPlotExpression?: (expr: string) => void;
  onPlotSolverPayload?: (payload: SolverGraphPayload) => void;
  onEvaluateExpression?: (expr: string) => void;
  incomingSolverRequest?: SolverIncomingRequest | null;
  onConsumedIncomingSolver?: () => void;
  isDark?: boolean;
  angleMode?: AngleMode;
  onChangeAngleMode?: (mode: AngleMode) => void;
  precisionDigits?: number;
  trackedVariables?: Array<{ name: string; expression: string; updatedAt: number }>;
  onUpsertVariable?: (name: string, expression: string) => void;
  onDeleteVariable?: (name: string) => void;
  onClearVariables?: () => void;
  onReplaceVariables?: (entries: Array<{ name: string; expression: string; updatedAt: number }>) => void;
}

function ExportLatexButton({ latex, testId = 'solver-export-latex-btn' }: { latex: string; testId?: string }) {
  const [exported, setExported] = useState(false);
  if (!latex.trim()) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(latex);
      setExported(true);
      setTimeout(() => setExported(false), 1800);
    } catch {
      // Clipboard blocked in sandboxed context
    }
  };

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={handleCopy}
      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
    >
      {exported ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <FileCode2 className="w-3.5 h-3.5" />}
      <span>{exported ? 'Exported LaTeX' : 'Export to LaTeX'}</span>
    </button>
  );
}

const CONIC_PRESETS = [
  { label: 'Parabola: y = 2x² - 8x + 6', eq: 'y = 2*x^2 - 8*x + 6' },
  { label: 'Horizontal Parabola: x = y² - 4y + 3', eq: 'x = y^2 - 4*y + 3' },
  { label: 'Ellipse: x²/9 + y²/4 = 1', eq: 'x^2/9 + y^2/4 = 1' },
  { label: 'Hyperbola: x²/16 - y²/9 = 1', eq: 'x^2/16 - y^2/9 = 1' },
  { label: 'Circle: (x-2)² + (y+1)² = 25', eq: '(x - 2)^2 + (y + 1)^2 = 25' },
];

const THREE_POINT_PRESETS: Array<{
  label: string;
  orientation: 'auto' | 'vertical' | 'horizontal';
  pts: [{ x: string; y: string }, { x: string; y: string }, { x: string; y: string }];
}> = [
  {
    label: '(1, 6), (2, 3), (3, 4)',
    orientation: 'auto',
    pts: [{ x: '1', y: '6' }, { x: '2', y: '3' }, { x: '3', y: '4' }],
  },
  {
    label: '(-1, 0), (1, 0), (0, -1)',
    orientation: 'auto',
    pts: [{ x: '-1', y: '0' }, { x: '1', y: '0' }, { x: '0', y: '-1' }],
  },
  {
    label: '(0, 1), (2, 2), (4, 5)',
    orientation: 'auto',
    pts: [{ x: '0', y: '1' }, { x: '2', y: '2' }, { x: '4', y: '5' }],
  },
  {
    label: 'Horiz: (3, -1), (0, 2), (3, 5)',
    orientation: 'auto',
    pts: [{ x: '3', y: '-1' }, { x: '0', y: '2' }, { x: '3', y: '5' }],
  },
];

const RADICAL_PRESETS = ['sqrt(72)', 'sqrt(48) + sqrt(27)', '1/(1 + sqrt(2))', 'sqrt(8/27)', 'cbrt(54)', '¹⁰⁰√(2^103)'];
const FRACTION_PRESETS = ['84/126', '2 3/4', '0.375', '0.(3)', '(3/4 + 5/6) / (7/8)', '-48/36'];
const SCINOT_PRESETS = ['0.0000452', '299792458', '6.02214076e23', '2^100', 'h*c/(k_B*300)'];

export function SolversWorkspace({
  onPlotExpression,
  onPlotSolverPayload,
  onEvaluateExpression,
  incomingSolverRequest,
  onConsumedIncomingSolver,
  isDark = false,
  angleMode = 'rad',
  onChangeAngleMode,
  precisionDigits = 50,
  trackedVariables = [],
  onUpsertVariable = () => {},
  onDeleteVariable = () => {},
  onClearVariables = () => {},
  onReplaceVariables,
}: SolversWorkspaceProps = {}) {
  const { isMobile } = useFormatMode();
  const [tab, setTab] = useState<SolverTab>('calculus');
  const [showMobileSolverExtras, setShowMobileSolverExtras] = useState(false);
  const [showMobileSteps, setShowMobileSteps] = useState(false);
  const [calculusIncoming, setCalculusIncoming] = useState<{
    mode?: CalculusOperation;
    expression: string;
    variable?: string;
    approach?: string;
  } | null>(null);

  /* ---------------- Conics & 3-Points Parabola State ---------------- */
  const [conicMode, setConicMode] = useState<'equation' | 'three_points'>('equation');
  const [conicInput, setConicInput] = useState('y = 2*x^2 - 8*x + 6');
  const [pt1, setPt1] = useState({ x: '1', y: '6' });
  const [pt2, setPt2] = useState({ x: '2', y: '3' });
  const [pt3, setPt3] = useState({ x: '3', y: '4' });
  const [paraOrient, setParaOrient] = useState<'auto' | 'vertical' | 'horizontal'>('auto');

  useEffect(() => {
    if (!incomingSolverRequest) return;
    if (incomingSolverRequest.kind === 'calculus') {
      setTab('calculus');
      setCalculusIncoming({
        mode: incomingSolverRequest.mode,
        expression: incomingSolverRequest.expression,
        variable: incomingSolverRequest.variable,
        approach: incomingSolverRequest.approach,
      });
    } else if (incomingSolverRequest.kind === 'three_points' && incomingSolverRequest.points.length >= 3) {
      setTab('conics');
      setConicMode('three_points');
      setPt1(incomingSolverRequest.points[0]);
      setPt2(incomingSolverRequest.points[1]);
      setPt3(incomingSolverRequest.points[2]);
      setParaOrient('auto');
    } else if (incomingSolverRequest.kind === 'conic_equation') {
      setTab('conics');
      setConicMode('equation');
      setConicInput(incomingSolverRequest.equation);
    } else if (incomingSolverRequest.kind === 'regression') {
      setTab('stats');
      setStatsText(incomingSolverRequest.points.map((p) => `${p.x}, ${p.y}`).join('\n'));
    }
    onConsumedIncomingSolver?.();
  }, [incomingSolverRequest, onConsumedIncomingSolver]);

  const conicResult = useMemo(() => {
    try {
      const coeffs = extractConicCoefficients(conicInput);
      return { data: analyzeConic(coeffs), error: null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid conic equation' };
    }
  }, [conicInput]);

  const threePointResult = useMemo(() => {
    try {
      return {
        data: solveParabolaFromThreePoints([pt1, pt2, pt3], paraOrient),
        error: null,
      };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid 3-point inputs' };
    }
  }, [pt1, pt2, pt3, paraOrient]);

  const conicGraphPayload = useMemo<SolverGraphPayload | null>(() => {
    if (!conicResult.data) return null;
    const d = conicResult.data;
    const raw = conicInput.trim();
    const isExplicit = /^\s*y\s*=/i.test(raw) && !raw.includes('y^2');
    const pts: PlotPoint2D[] = [];
    if (d.vertex) {
      pts.push({ id: 'conic_vertex', x: d.vertex.x, y: d.vertex.y, label: 'Vertex', color: '#10B981', source: 'solver' });
    }
    if (d.center) {
      pts.push({ id: 'conic_center', x: d.center.x, y: d.center.y, label: 'Center', color: '#10B981', source: 'solver' });
    }
    d.foci.forEach((f, idx) => {
      pts.push({
        id: `conic_focus_${idx}`,
        x: f.x,
        y: f.y,
        label: d.foci.length > 1 ? `F${idx + 1}` : 'Focus',
        color: '#F59E0B',
        source: 'solver',
      });
    });
    d.xIntercepts.forEach((p, idx) => {
      pts.push({
        id: `conic_xint_${idx}`,
        x: p.x,
        y: p.y,
        label: `x-int${d.xIntercepts.length > 1 ? idx + 1 : ''}`,
        color: '#0284C7',
        source: 'solver',
      });
    });
    d.yIntercepts.forEach((p, idx) => {
      if (!pts.some((ex) => Math.hypot(ex.x - p.x, ex.y - p.y) < 1e-6)) {
        pts.push({
          id: `conic_yint_${idx}`,
          x: p.x,
          y: p.y,
          label: `y-int${d.yIntercepts.length > 1 ? idx + 1 : ''}`,
          color: '#7C3AED',
          source: 'solver',
        });
      }
    });

    return {
      id: `conic_${raw}`,
      title: `${d.orientation} ${d.conicType}`,
      equations: [{ expr: raw, type: isExplicit ? 'explicit' : 'implicit', color: '#0284C7' }],
      points: pts,
      viewport: computeViewportForPoints(pts, 4),
      replaceExisting: true,
    };
  }, [conicInput, conicResult.data]);

  const threePointGraphPayload = useMemo<SolverGraphPayload | null>(() => {
    if (!threePointResult.data) return null;
    const d = threePointResult.data;
    const pts: PlotPoint2D[] = d.points.map((p, idx) => ({
      id: `3pt_p${idx + 1}`,
      x: p.x,
      y: p.y,
      label: `P${idx + 1}`,
      color: '#0EA5E9',
      source: 'solver',
    }));
    if (d.analysis?.vertex) {
      pts.push({
        id: '3pt_vertex',
        x: d.analysis.vertex.x,
        y: d.analysis.vertex.y,
        label: 'Vertex',
        color: '#10B981',
        source: 'solver',
      });
    }
    if (d.analysis?.foci[0]) {
      pts.push({
        id: '3pt_focus',
        x: d.analysis.foci[0].x,
        y: d.analysis.foci[0].y,
        label: 'Focus',
        color: '#F59E0B',
        source: 'solver',
      });
    }
    const isImplicit = d.orientation === 'horizontal' && d.plotExpression.includes('y');
    return {
      id: `3pt_${d.plotExpression}`,
      title: '3-Points Parabola',
      equations: [{ expr: d.plotExpression, type: isImplicit ? 'implicit' : 'explicit', color: '#0284C7' }],
      points: pts,
      viewport: computeViewportForPoints(pts, 3.5),
      replaceExisting: true,
    };
  }, [threePointResult.data]);

  /* ---------------- Radicals, Fractions & Scientific Notation State ---------------- */
  const [simpSubTab, setSimpSubTab] = useState<'radical' | 'fraction' | 'scientific'>('radical');
  const [radicalInput, setRadicalInput] = useState('sqrt(72)');
  const [fractionInput, setFractionInput] = useState('84/126');
  const [sciInput, setSciInput] = useState('0.0000452');
  const [sciDigits, setSciDigits] = useState(20);

  const radicalResult = useMemo(() => {
    try {
      return { data: solveRadicalSimplification(radicalInput, 25), error: null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid radical expression' };
    }
  }, [radicalInput]);

  const fractionResult = useMemo(() => {
    try {
      return { data: solveFractionSimplification(fractionInput), error: null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid fraction expression' };
    }
  }, [fractionInput]);

  const sciResult = useMemo(() => {
    try {
      return { data: convertScientificNotation(sciInput, sciDigits), error: null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid number or expression' };
    }
  }, [sciInput, sciDigits]);

  /* ---------------- Systems State ---------------- */
  const [sysMode, setSysMode] = useState<'linear' | 'nonlinear'>('linear');
  const [linMatrixText, setLinMatrixText] = useState('2, 1, -1\n-3, -1, 2\n-2, 1, 2');
  const [linRhsText, setLinRhsText] = useState('8, -11, -3');
  const [nlEq1, setNlEq1] = useState('x^2 + y^2 - 25');
  const [nlEq2, setNlEq2] = useState('y - x^2 + 5');

  const linearSolution = useMemo(() => {
    try {
      const rows = linMatrixText
        .trim()
        .split('\n')
        .map((line) => line.split(/[,\s]+/).filter(Boolean).map(Number));
      const rhs = linRhsText.split(/[,\s]+/).filter(Boolean).map(Number);
      if (rows.length === 0 || rows.some((r) => r.length !== rows[0].length || r.some(Number.isNaN))) {
        throw new Error('Matrix rows must have equal numeric columns');
      }
      if (rhs.length !== rows.length || rhs.some(Number.isNaN)) {
        throw new Error('RHS vector length must match matrix row count');
      }
      return { data: solveLinearSystem(rows, rhs), error: null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid linear system' };
    }
  }, [linMatrixText, linRhsText]);

  const nonlinearSolution = useMemo(() => {
    try {
      return { data: solveNonlinearSystem([nlEq1, nlEq2], ['x', 'y'], { x: 2.1, y: 2.5 }), error: null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Invalid nonlinear system' };
    }
  }, [nlEq1, nlEq2]);

  /* ---------------- Polynomial State ---------------- */
  const [polyCoeffsText, setPolyCoeffsText] = useState('1, -6, 11, -6');
  const polyRoots = useMemo(() => {
    try {
      const coeffs = polyCoeffsText
        .split(/[,\s]+/)
        .filter(Boolean)
        .map(Number);
      if (coeffs.length < 2 || coeffs.some(Number.isNaN)) {
        throw new Error('Enter comma-separated coefficients (highest degree first)');
      }
      return { roots: findPolynomialRoots(coeffs), error: null };
    } catch (err) {
      return { roots: [], error: err instanceof Error ? err.message : 'Invalid polynomial' };
    }
  }, [polyCoeffsText]);

  /* ---------------- Triangle State ---------------- */
  const [triSides, setTriSides] = useState({ a: '5', b: '7', c: '8', A: '', B: '', C: '' });
  const triangleResult = useMemo(() => {
    try {
      const num = (v: string) => (v.trim() ? Number(v) : undefined);
      const res = solveTriangle({
        a: num(triSides.a),
        b: num(triSides.b),
        c: num(triSides.c),
        A: num(triSides.A),
        B: num(triSides.B),
        C: num(triSides.C),
      });
      return { solutions: res, error: null };
    } catch (err) {
      return { solutions: [], error: err instanceof Error ? err.message : 'Invalid triangle inputs' };
    }
  }, [triSides]);

  /* ---------------- Unit Converter State ---------------- */
  const [unitCatId, setUnitCatId] = useState('length');
  const activeUnitCat = UNIT_CATEGORIES.find((c) => c.id === unitCatId) ?? UNIT_CATEGORIES[0];
  const [fromUnit, setFromUnit] = useState(activeUnitCat.units[0].id);
  const [toUnit, setToUnit] = useState(activeUnitCat.units[1].id);
  const [unitValue, setUnitValue] = useState('1000');

  const convertedValue = useMemo(() => {
    const val = Number(unitValue);
    if (!Number.isFinite(val)) return '—';
    try {
      const res = convertUnit(unitCatId, fromUnit, toUnit, val);
      return Number(res.toPrecision(10)).toString();
    } catch {
      return '—';
    }
  }, [unitCatId, fromUnit, toUnit, unitValue]);

  /* ---------------- Statistics & Regression State ---------------- */
  const [statsText, setStatsText] = useState('1, 2.1\n2, 3.9\n3, 6.2\n4, 7.8\n5, 10.3\n6, 12.1');
  const [regModel, setRegModel] = useState<RegressionResult['model']>('linear');

  const statsBundle = useMemo(() => {
    try {
      const lines = statsText.trim().split('\n').filter(Boolean);
      const pairs = lines.map((l) => l.split(/[,\s]+/).filter(Boolean).map(Number));
      const isPaired = pairs.every((p) => p.length >= 2 && !Number.isNaN(p[0]) && !Number.isNaN(p[1]));
      if (isPaired && pairs.length >= 2) {
        const pts = pairs.map((p) => ({ x: p[0], y: p[1] }));
        const summary = computeDescriptiveStats(pts.map((p) => p.y));
        const reg = computeRegression(pts, regModel);
        return { summary, reg, error: null };
      }
      const nums = statsText.split(/[,\s\n]+/).filter(Boolean).map(Number);
      if (nums.some(Number.isNaN) || nums.length === 0) throw new Error('Enter numbers or x, y pairs');
      return { summary: computeDescriptiveStats(nums), reg: null, error: null };
    } catch (err) {
      return { summary: null, reg: null, error: err instanceof Error ? err.message : 'Invalid dataset' };
    }
  }, [statsText, regModel]);

  /* ---------------- Derived Graph Payloads for Systems, Polynomials, Stats ---------------- */
  const systemsGraphPayload = useMemo<SolverGraphPayload | null>(() => {
    if (sysMode === 'linear') {
      try {
        const rows = linMatrixText
          .trim()
          .split('\n')
          .map((line) => line.split(/[,\s]+/).filter(Boolean).map(Number));
        const rhs = linRhsText.split(/[,\s]+/).filter(Boolean).map(Number);
        if (rows.length !== 2 || rows[0].length !== 2 || rows[1].length !== 2 || rhs.length !== 2) return null;
        if (rows.some((r) => r.some(Number.isNaN)) || rhs.some(Number.isNaN)) return null;
        const eqs = rows.map((r, i) => ({
          expr: `${r[0]}*x + (${r[1]})*y = ${rhs[i]}`,
          type: 'implicit' as const,
          color: i === 0 ? '#0284C7' : '#D97706',
        }));
        const pts: PlotPoint2D[] = [];
        if (linearSolution.data?.status === 'unique') {
          const sx = parseFloat(linearSolution.data.values[0]);
          const sy = parseFloat(linearSolution.data.values[1]);
          if (Number.isFinite(sx) && Number.isFinite(sy)) {
            pts.push({ id: 'lin_sol', x: sx, y: sy, label: 'Solution', color: '#10B981', source: 'solver' });
          }
        }
        return {
          id: `lin2x2_${linMatrixText}_${linRhsText}`,
          title: '2×2 Linear System',
          equations: eqs,
          points: pts,
          viewport: computeViewportForPoints(pts, 4),
          replaceExisting: true,
        };
      } catch {
        return null;
      }
    }
    if (!nonlinearSolution.data) return null;
    const sx = nonlinearSolution.data.values.x;
    const sy = nonlinearSolution.data.values.y;
    const pts: PlotPoint2D[] =
      Number.isFinite(sx) && Number.isFinite(sy)
        ? [{ id: 'nl_sol', x: sx, y: sy, label: 'Solution', color: '#10B981', source: 'solver' }]
        : [];
    return {
      id: `nl_${nlEq1}_${nlEq2}`,
      title: 'Nonlinear System (x, y)',
      equations: [
        { expr: nlEq1, type: 'implicit', color: '#0284C7' },
        { expr: nlEq2, type: 'implicit', color: '#D97706' },
      ],
      points: pts,
      viewport: computeViewportForPoints(pts, 5),
      replaceExisting: true,
    };
  }, [sysMode, linMatrixText, linRhsText, linearSolution.data, nlEq1, nlEq2, nonlinearSolution.data]);

  const polynomialGraphPayload = useMemo<SolverGraphPayload | null>(() => {
    if (polyRoots.error || polyRoots.roots.length === 0) return null;
    const coeffs = polyCoeffsText
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number);
    if (coeffs.length < 2 || coeffs.some(Number.isNaN)) return null;
    const deg = coeffs.length - 1;
    const terms = coeffs
      .map((c, idx) => {
        const p = deg - idx;
        if (Math.abs(c) < 1e-14) return null;
        if (p === 0) return `(${c})`;
        if (p === 1) return `(${c})*x`;
        return `(${c})*x^${p}`;
      })
      .filter(Boolean);
    const expr = terms.length ? terms.join(' + ') : '0';
    const realRoots = polyRoots.roots.filter((r) => r.isReal);
    const pts: PlotPoint2D[] = realRoots.map((r, i) => ({
      id: `poly_r_${i}`,
      x: r.re,
      y: 0,
      label: `r${i + 1}`,
      color: '#0284C7',
      source: 'solver',
    }));
    return {
      id: `poly_${polyCoeffsText}`,
      title: 'Polynomial Roots',
      equations: [{ expr, type: 'explicit', color: '#0284C7' }],
      points: pts,
      viewport: computeViewportForPoints(pts, 4),
      replaceExisting: true,
    };
  }, [polyCoeffsText, polyRoots]);

  const statsGraphPayload = useMemo<SolverGraphPayload | null>(() => {
    if (statsBundle.error || !statsBundle.reg) return null;
    const lines = statsText.trim().split('\n').filter(Boolean);
    const pairs = lines.map((l) => l.split(/[,\s]+/).filter(Boolean).map(Number));
    const pts: PlotPoint2D[] = pairs
      .filter((p) => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map((p, idx) => ({
        id: `stat_pt_${idx}`,
        x: p[0],
        y: p[1],
        label: `D${idx + 1}`,
        color: '#0EA5E9',
        source: 'solver',
      }));
    const regExpr = statsBundle.reg.equation.replace(/^\s*y\s*=\s*/i, '').replace(/x²/g, 'x^2');
    return {
      id: `stats_${regModel}_${statsText}`,
      title: `${statsBundle.reg.model} Regression`,
      equations: [{ expr: regExpr, type: 'explicit', color: '#7C3AED' }],
      points: pts,
      viewport: computeViewportForPoints(pts, 4),
      replaceExisting: true,
    };
  }, [statsBundle, statsText, regModel]);

  return (
    <section
      aria-label="Dedicated Step-by-Step Solvers Suite"
      className={isMobile ? 'px-3 py-2.5 space-y-2.5' : 'max-w-7xl mx-auto px-6 py-3.5 space-y-3'}
    >
      {/* Sub-navigation tabs */}
      <div
        className={`${
          isMobile ? 'flex flex-nowrap overflow-x-auto precision-scroll' : 'flex flex-nowrap overflow-x-auto md:flex-wrap precision-scroll'
        } gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl`}
      >
        {(
          [
            { id: 'calculus', label: 'Calculus' },
            { id: 'batch', label: 'Batch & Variables' },
            { id: 'conics', label: 'Parabola & Conics' },
            { id: 'simplifier', label: 'Radicals, Fractions & Sci' },
            { id: 'systems', label: 'Systems' },
            { id: 'polynomial', label: 'Polynomial Roots' },
            { id: 'triangle', label: 'Triangle / Trig' },
            { id: 'units', label: 'Unit Converter' },
            { id: 'stats', label: 'Stats & Regression' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`solver-tab-${item.id}`}
            onClick={() => setTab(item.id)}
            className={`${isMobile ? 'min-h-[42px] shrink-0' : 'min-h-[38px]'} px-3 py-1 rounded-xl text-xs md:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 0. Step-by-Step Calculus Studio */}
      {tab === 'calculus' && (
        <CalculusPanel
          isDark={isDark}
          angleMode={angleMode}
          onChangeAngleMode={onChangeAngleMode}
          trackedVariables={trackedVariables}
          onPlotSolverPayload={onPlotSolverPayload}
          onEvaluateExpression={onEvaluateExpression}
          incomingRequest={calculusIncoming}
          onConsumedIncoming={() => setCalculusIncoming(null)}
        />
      )}

      {/* 0b. Multi-Line Batch Solver & Variable Tracker */}
      {tab === 'batch' && (
        <BatchAndVariablesPanel
          angleMode={angleMode}
          precisionDigits={precisionDigits}
          trackedVariables={trackedVariables}
          onUpsertVariable={onUpsertVariable}
          onDeleteVariable={onDeleteVariable}
          onClearVariables={onClearVariables}
          onReplaceVariables={onReplaceVariables}
          onEvaluateExpression={onEvaluateExpression}
        />
      )}

      {/* 1. Parabola & Conics Finder (Equation Analyzer + 3-Points Parabola Solver) */}
      {tab === 'conics' && (
        <div className={isMobile ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
          <div className={`${isMobile ? '' : 'md:col-span-5'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-2.5 md:space-y-3`}>
            <div className="flex items-center gap-1.5">
              <div className="flex-1 flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => setConicMode('equation')}
                  className={`flex-1 min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    conicMode === 'equation'
                      ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Equation Analyzer
                </button>
                <button
                  type="button"
                  onClick={() => setConicMode('three_points')}
                  className={`flex-1 min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    conicMode === 'three_points'
                      ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  3-Points Parabola
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileSolverExtras((v) => !v)}
                aria-expanded={showMobileSolverExtras}
                className={`${isMobile ? 'flex' : 'flex md:hidden'} min-h-[40px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold items-center gap-1 shrink-0 cursor-pointer`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showMobileSolverExtras ? 'Hide' : 'Presets'}</span>
              </button>
            </div>

            {conicMode === 'equation' ? (
              <>
                <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Parabola &amp; Conics Finder
                </h1>
                <p className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} text-xs text-slate-500 dark:text-slate-400`}>
                  Analyze any quadratic conic equation in x and y for vertex, focus, directrix, latus rectum, eccentricity, intercepts, and step-by-step derivations.
                </p>
                <div>
                  <label htmlFor="conic-eq-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Conic Equation
                  </label>
                  <input
                    id="conic-eq-input"
                    type="text"
                    value={conicInput}
                    onChange={(e) => setConicInput(e.target.value)}
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>

                <div className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-1`}>
                  <div className="text-xs font-medium text-slate-500">Presets</div>
                  <div className="flex flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5">
                    {CONIC_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setConicInput(p.eq)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  3-Points Parabola Solver
                </h1>
                <p className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} text-xs text-slate-500 dark:text-slate-400`}>
                  Find the exact parabola passing through three points (fractions, decimals, or expressions supported) with vertex, focus, directrix, and graph.
                </p>

                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="Parabola orientation">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'vertical', label: 'y = ax²+bx+c' },
                      { id: 'horizontal', label: 'x = ay²+by+c' },
                    ] as const
                  ).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setParaOrient(o.id)}
                      className={`flex-1 min-h-[34px] px-2 rounded-md text-[11px] font-semibold cursor-pointer ${
                        paraOrient === o.id
                          ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>

                {/* CSS Grid subgrid keeps Point labels and x/y coordinates strictly aligned across rows */}
                <div className="grid grid-cols-12 gap-2 items-center">
                  {(
                    [
                      { label: 'Point 1 (x₁, y₁)', val: pt1, set: setPt1, id: 'p1' },
                      { label: 'Point 2 (x₂, y₂)', val: pt2, set: setPt2, id: 'p2' },
                      { label: 'Point 3 (x₃, y₃)', val: pt3, set: setPt3, id: 'p3' },
                    ] as const
                  ).map((p) => (
                    <div key={p.id} className="col-span-12 grid grid-cols-subgrid items-center">
                      <span className="col-span-4 text-xs font-medium text-slate-600 dark:text-slate-400">{p.label}</span>
                      <div className="col-span-4">
                        <input
                          aria-label={`${p.label} x`}
                          type="text"
                          value={p.val.x}
                          onChange={(e) => p.set({ ...p.val, x: e.target.value })}
                          placeholder="x"
                          className="w-full min-h-[42px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm text-center"
                        />
                      </div>
                      <div className="col-span-4">
                        <input
                          aria-label={`${p.label} y`}
                          type="text"
                          value={p.val.y}
                          onChange={(e) => p.set({ ...p.val, y: e.target.value })}
                          placeholder="y"
                          className="w-full min-h-[42px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm text-center"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-1 pt-1`}>
                  <div className="text-xs font-medium text-slate-500">Presets</div>
                  <div className="flex flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5">
                    {THREE_POINT_PRESETS.map((pr) => (
                      <button
                        key={pr.label}
                        type="button"
                        onClick={() => {
                          setPt1(pr.pts[0]);
                          setPt2(pr.pts[1]);
                          setPt3(pr.pts[2]);
                          setParaOrient(pr.orientation);
                        }}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {pr.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <div className={isMobile ? 'space-y-3' : 'md:col-span-7 space-y-4'}>
            {conicMode === 'equation' && conicResult.error && (
              <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-200">
                {conicResult.error}
              </div>
            )}

            {conicMode === 'three_points' && threePointResult.error && (
              <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-200">
                {threePointResult.error}
              </div>
            )}

            {conicMode === 'three_points' && threePointResult.data && (
              <div data-testid="three-points-parabola-output" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h2 className="text-base font-bold capitalize text-slate-900 dark:text-slate-100">
                      {threePointResult.data.isCollinear
                        ? 'Collinear Points (Degenerate Line)'
                        : `${threePointResult.data.orientation} Parabola from 3 Points`}
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      a = {threePointResult.data.coefficients.aExact ?? threePointResult.data.coefficients.a.toPrecision(6)} · b ={' '}
                      {threePointResult.data.coefficients.bExact ?? threePointResult.data.coefficients.b.toPrecision(6)} · c ={' '}
                      {threePointResult.data.coefficients.cExact ?? threePointResult.data.coefficients.c.toPrecision(6)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ExportLatexButton
                      latex={
                        threePointResult.data.vertexFormLatex
                          ? `\\begin{aligned}\n  & ${threePointResult.data.standardFormLatex} \\\\\n  & ${threePointResult.data.vertexFormLatex}\n\\end{aligned}`
                          : threePointResult.data.standardFormLatex
                      }
                    />
                    {(onPlotSolverPayload || onPlotExpression) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (onPlotSolverPayload && threePointGraphPayload) {
                            onPlotSolverPayload(threePointGraphPayload);
                          } else {
                            onPlotExpression?.(threePointResult.data!.plotExpression);
                          }
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Solve &amp; Show in Graph</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Standard & Vertex Forms */}
                <div className="space-y-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto">
                  <div className="text-xs text-slate-500">Exact Standard Form</div>
                  <div className="text-base text-slate-900 dark:text-slate-100">
                    <MathTex latex={threePointResult.data.standardFormLatex} />
                  </div>
                  {threePointResult.data.vertexFormLatex && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500">Vertex Form</div>
                      <div className="text-base text-sky-700 dark:text-sky-400">
                        <MathTex latex={threePointResult.data.vertexFormLatex} />
                      </div>
                    </div>
                  )}
                </div>

                <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between pt-1`}>
                  <button
                    type="button"
                    onClick={() => setShowMobileSteps((v) => !v)}
                    aria-expanded={showMobileSteps}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    <span>{showMobileSteps ? 'Hide Graph & Steps' : `Graph & Derivation (${threePointResult.data.steps.length} steps)`}</span>
                  </button>
                </div>

                {/* Interactive Live Graph of Parabola, 3 Points, Vertex & Focus */}
                {threePointGraphPayload && (
                  <div className={showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'}>
                    <SolverGraphPanel
                      payload={threePointGraphPayload}
                      isDark={isDark}
                      onOpenInGrapher={onPlotSolverPayload}
                    />
                  </div>
                )}

                {threePointResult.data.analysis && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 md:gap-3 text-xs font-mono tabular-nums">
                    {threePointResult.data.analysis.vertex && (
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="text-slate-500 font-sans">Vertex</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          ({threePointResult.data.analysis.vertex.x}, {threePointResult.data.analysis.vertex.y})
                        </div>
                      </div>
                    )}
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">Focus</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {threePointResult.data.analysis.foci.map((f) => `(${f.x.toPrecision(5)}, ${f.y.toPrecision(5)})`).join(', ')}
                      </div>
                    </div>
                    {threePointResult.data.analysis.directrix && (
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="text-slate-500 font-sans">Directrix</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{threePointResult.data.analysis.directrix}</div>
                      </div>
                    )}
                    {threePointResult.data.analysis.axisOfSymmetry && (
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="text-slate-500 font-sans">Axis of Symmetry</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{threePointResult.data.analysis.axisOfSymmetry}</div>
                      </div>
                    )}
                    {threePointResult.data.analysis.latusRectum !== undefined && (
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="text-slate-500 font-sans">Latus Rectum</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{threePointResult.data.analysis.latusRectum}</div>
                      </div>
                    )}
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">x-Intercepts</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {threePointResult.data.analysis.xIntercepts.map((p) => `(${p.x.toPrecision(4)}, 0)`).join(', ') || 'None'}
                      </div>
                    </div>
                  </div>
                )}

                <div className={`${showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800`}>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Step-by-Step Derivation
                  </h3>
                  {threePointResult.data.steps.map((st, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {idx + 1}. {st.title}
                      </div>
                      <div className="text-sm text-slate-900 dark:text-slate-100 overflow-x-auto">
                        <MathTex latex={st.latex} />
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{st.explanation}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {conicMode === 'equation' && conicResult.data && (
              <div data-testid="conics-output" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h2 className="text-base font-bold capitalize text-slate-900 dark:text-slate-100">
                      {conicResult.data.orientation} {conicResult.data.conicType}
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Discriminant Δ = {conicResult.data.discriminant} · Eccentricity e = {conicResult.data.eccentricity.toPrecision(6)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ExportLatexButton
                      latex={
                        conicResult.data.vertexFormLatex
                          ? `\\begin{aligned}\n  & ${conicResult.data.standardFormLatex} \\\\\n  & ${conicResult.data.vertexFormLatex}\n\\end{aligned}`
                          : conicResult.data.standardFormLatex
                      }
                    />
                    {(onPlotSolverPayload || onPlotExpression) && conicGraphPayload && (
                      <button
                        type="button"
                        onClick={() => {
                          if (onPlotSolverPayload) onPlotSolverPayload(conicGraphPayload);
                          else onPlotExpression?.(conicInput);
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Solve &amp; Show in Graph</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Forms in KaTeX */}
                <div className="space-y-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-xs text-slate-500">Standard Form</div>
                  <div className="text-base text-slate-900 dark:text-slate-100">
                    <MathTex latex={conicResult.data.standardFormLatex} />
                  </div>
                  {conicResult.data.vertexFormLatex && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500">Vertex Form</div>
                      <div className="text-base text-sky-700 dark:text-sky-400">
                        <MathTex latex={conicResult.data.vertexFormLatex} />
                      </div>
                    </div>
                  )}
                  {conicResult.data.interceptFormLatex && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500">Intercept Form</div>
                      <div className="text-base text-slate-900 dark:text-slate-100">
                        <MathTex latex={conicResult.data.interceptFormLatex} />
                      </div>
                    </div>
                  )}
                </div>

                <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between pt-1`}>
                  <button
                    type="button"
                    onClick={() => setShowMobileSteps((v) => !v)}
                    aria-expanded={showMobileSteps}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    <span>{showMobileSteps ? 'Hide Graph & Steps' : `Graph & Derivation (${conicResult.data.steps.length} steps)`}</span>
                  </button>
                </div>

                {/* Live Interactive Graph for Analyzed Conic */}
                {conicGraphPayload && (
                  <div className={showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'}>
                    <SolverGraphPanel
                      payload={conicGraphPayload}
                      isDark={isDark}
                      onOpenInGrapher={onPlotSolverPayload}
                    />
                  </div>
                )}

                {/* Key Geometric Properties */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 md:gap-3 text-xs font-mono tabular-nums">
                  {conicResult.data.vertex && (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">Vertex</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        ({conicResult.data.vertex.x}, {conicResult.data.vertex.y})
                      </div>
                    </div>
                  )}
                  {conicResult.data.center && (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">Center</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        ({conicResult.data.center.x}, {conicResult.data.center.y})
                      </div>
                    </div>
                  )}
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500 font-sans">Focus / Foci</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {conicResult.data.foci.map((f) => `(${f.x.toPrecision(5)}, ${f.y.toPrecision(5)})`).join(', ') || '—'}
                    </div>
                  </div>
                  {conicResult.data.directrix && (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">Directrix</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{conicResult.data.directrix}</div>
                    </div>
                  )}
                  {conicResult.data.axisOfSymmetry && (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">Axis of Symmetry</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{conicResult.data.axisOfSymmetry}</div>
                    </div>
                  )}
                  {conicResult.data.latusRectum !== undefined && (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500 font-sans">Latus Rectum</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{conicResult.data.latusRectum}</div>
                    </div>
                  )}
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500 font-sans">x-Intercepts</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {conicResult.data.xIntercepts.map((p) => `(${p.x.toPrecision(4)}, 0)`).join(', ') || 'None'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500 font-sans">y-Intercepts</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {conicResult.data.yIntercepts.map((p) => `(0, ${p.y.toPrecision(4)})`).join(', ') || 'None'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500 font-sans">Domain &amp; Range</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      D: {conicResult.data.domain} · R: {conicResult.data.range}
                    </div>
                  </div>
                </div>

                {/* Step-by-Step Derivations */}
                <div className={`${showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800`}>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Step-by-Step Derivation
                  </h3>
                  {conicResult.data.steps.map((st, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {idx + 1}. {st.title}
                      </div>
                      <div className="text-sm text-slate-900 dark:text-slate-100 overflow-x-auto">
                        <MathTex latex={st.latex} />
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{st.explanation}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1b. Auto Radical Simplifier, Fraction Simplifier & Scientific Notation Suite */}
      {tab === 'simplifier' && (
        <div className="space-y-3 md:space-y-4">
          <div className="flex flex-nowrap overflow-x-auto md:flex-wrap precision-scroll items-center justify-between gap-1.5 p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
            <div className="flex flex-nowrap items-center gap-1.5 shrink-0">
              {(
                [
                  { id: 'radical', label: 'Auto Radical Simplifier' },
                  { id: 'fraction', label: 'Fraction Simplifier' },
                  { id: 'scientific', label: 'Scientific Notation' },
                ] as const
              ).map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setSimpSubTab(sub.id)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    simpSubTab === sub.id
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowMobileSolverExtras((v) => !v)}
              aria-expanded={showMobileSolverExtras}
              className={`${isMobile ? 'flex' : 'flex md:hidden'} min-h-[38px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold items-center gap-1 shrink-0 cursor-pointer`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showMobileSolverExtras ? 'Hide' : 'Presets'}</span>
            </button>
          </div>

          {simpSubTab === 'radical' && (
            <div className={isMobile ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
              <div className={`${isMobile ? '' : 'md:col-span-5'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-2.5 md:space-y-3`}>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Auto Radical Simplifier</h2>
                <p className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} text-xs text-slate-500 dark:text-slate-400`}>
                  Automatically extracts perfect squares/nth-powers, merges radical products, combines like surds, and rationalizes monomial or conjugate denominators.
                </p>
                <div>
                  <label htmlFor="rad-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Radical Expression
                  </label>
                  <input
                    id="rad-input"
                    type="text"
                    value={radicalInput}
                    onChange={(e) => setRadicalInput(e.target.value)}
                    placeholder="e.g. sqrt(72), 1/(1 + sqrt(2)), cbrt(54)"
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
                <div className={`${showMobileSolverExtras ? 'flex' : isMobile ? 'hidden' : 'hidden md:flex'} flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5`}>
                  {RADICAL_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setRadicalInput(p)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {p}
                    </button>
                  ))}
                </div>
                {onEvaluateExpression && radicalInput.trim() && (
                  <button
                    type="button"
                    onClick={() => onEvaluateExpression(radicalInput)}
                    className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} w-full min-h-[42px] px-3 rounded-xl bg-slate-900 dark:bg-sky-600 text-white text-xs font-semibold cursor-pointer`}
                  >
                    Evaluate in 1,000-Digit Calculator
                  </button>
                )}
              </div>

              <div className={isMobile ? 'space-y-3' : 'md:col-span-7 space-y-4'}>
                {radicalResult.error ? (
                  <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-200">
                    {radicalResult.error}
                  </div>
                ) : (
                  radicalResult.data && (
                    <div data-testid="radical-simplifier-output" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 overflow-x-auto">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Simplified Exact Form</div>
                          <ExportLatexButton latex={`${radicalResult.data.inputLatex} = ${radicalResult.data.simplifiedLatex}`} />
                        </div>
                        <div className="text-lg text-sky-700 dark:text-sky-400">
                          <MathTex latex={`${radicalResult.data.inputLatex} = ${radicalResult.data.simplifiedLatex}`} displayMode />
                        </div>
                        <div className="text-xs font-mono text-slate-600 dark:text-slate-400">
                          Plain Text: <span className="font-semibold text-slate-900 dark:text-slate-100">{radicalResult.data.simplifiedText}</span>
                        </div>
                      </div>

                      {radicalResult.data.numericValue && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 break-all">
                            <div className="font-sans text-slate-500 mb-0.5">Decimal Value</div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">{radicalResult.data.numericValue}</div>
                          </div>
                          {radicalResult.data.scientificNotation && (
                            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 break-all">
                              <div className="font-sans text-slate-500 mb-0.5">Scientific Notation</div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{radicalResult.data.scientificNotation}</div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between`}>
                        <button
                          type="button"
                          onClick={() => setShowMobileSteps((v) => !v)}
                          aria-expanded={showMobileSteps}
                          className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          <span>{showMobileSteps ? 'Hide Steps' : `Show Steps (${radicalResult.data.steps.length})`}</span>
                        </button>
                      </div>

                      <div className={`${showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800`}>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Simplification Steps</h3>
                        {radicalResult.data.steps.map((st, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">{idx + 1}. {st.title}</div>
                            <div className="text-sm text-slate-900 dark:text-slate-100 overflow-x-auto"><MathTex latex={st.latex} /></div>
                            <p className="text-xs text-slate-600 dark:text-slate-400">{st.explanation}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {simpSubTab === 'fraction' && (
            <div className={isMobile ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
              <div className={`${isMobile ? '' : 'md:col-span-5'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-2.5 md:space-y-3`}>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Fraction Simplifier</h2>
                <p className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} text-xs text-slate-500 dark:text-slate-400`}>
                  Reduces fractions via exact BigInt GCD, converts mixed numbers, terminating or repeating decimals like 0.(3), and evaluates rational arithmetic.
                </p>
                <div>
                  <label htmlFor="frac-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Fraction, Mixed Number, Decimal, or Expression
                  </label>
                  <input
                    id="frac-input"
                    type="text"
                    value={fractionInput}
                    onChange={(e) => setFractionInput(e.target.value)}
                    placeholder="e.g. 84/126, 2 3/4, 0.375, 0.(3)"
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
                <div className={`${showMobileSolverExtras ? 'flex' : isMobile ? 'hidden' : 'hidden md:flex'} flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5`}>
                  {FRACTION_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setFractionInput(p)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className={isMobile ? 'space-y-3' : 'md:col-span-7 space-y-4'}>
                {fractionResult.error ? (
                  <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-200">
                    {fractionResult.error}
                  </div>
                ) : (
                  fractionResult.data && (
                    <div data-testid="fraction-simplifier-output" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 overflow-x-auto">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="font-semibold uppercase tracking-wider">Reduced Exact Fraction</span>
                          <div className="flex items-center gap-2">
                            {fractionResult.data.gcdUsed && (
                              <span className="font-mono text-emerald-700 dark:text-emerald-400">GCD = {fractionResult.data.gcdUsed}</span>
                            )}
                            <ExportLatexButton latex={`${fractionResult.data.inputLatex} = ${fractionResult.data.simplifiedLatex}`} />
                          </div>
                        </div>
                        <div className="text-lg text-sky-700 dark:text-sky-400">
                          <MathTex latex={`${fractionResult.data.inputLatex} = ${fractionResult.data.simplifiedLatex}`} displayMode />
                        </div>
                      </div>

                      <div className={`grid ${isMobile ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-3'} gap-2.5 text-xs font-mono tabular-nums`}>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Lowest Terms</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{fractionResult.data.simplifiedText}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Mixed Number</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                            {fractionResult.data.mixedNumberText ?? 'Proper / Integer'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Decimal</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate" title={fractionResult.data.decimalText}>
                            {fractionResult.data.repeatingDecimalText ?? fractionResult.data.decimalText}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Percentage</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{fractionResult.data.percentageText}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Scientific Notation</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{fractionResult.data.scientificText}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Reciprocal</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{fractionResult.data.reciprocalText ?? 'Undefined'}</div>
                        </div>
                      </div>

                      <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between`}>
                        <button
                          type="button"
                          onClick={() => setShowMobileSteps((v) => !v)}
                          aria-expanded={showMobileSteps}
                          className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          <span>{showMobileSteps ? 'Hide Steps' : `Show Steps (${fractionResult.data.steps.length})`}</span>
                        </button>
                      </div>

                      <div className={`${showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800`}>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Step-by-Step Reduction</h3>
                        {fractionResult.data.steps.map((st, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">{idx + 1}. {st.title}</div>
                            <div className="text-sm text-slate-900 dark:text-slate-100 overflow-x-auto"><MathTex latex={st.latex} /></div>
                            <p className="text-xs text-slate-600 dark:text-slate-400">{st.explanation}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {simpSubTab === 'scientific' && (
            <div className={isMobile ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
              <div className={`${isMobile ? '' : 'md:col-span-5'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-2.5 md:space-y-3`}>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Scientific Notation Converter</h2>
                <p className={`${showMobileSolverExtras ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} text-xs text-slate-500 dark:text-slate-400`}>
                  Converts any decimal, E-notation, physical constant expression, or huge power into normalized scientific notation (a × 10^b), engineering notation, and standard decimal.
                </p>
                <div>
                  <label htmlFor="sci-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Number or Expression
                  </label>
                  <input
                    id="sci-input"
                    type="text"
                    value={sciInput}
                    onChange={(e) => setSciInput(e.target.value)}
                    placeholder="e.g. 0.0000452, 6.022e23, 2^100"
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="sci-digits" className="text-slate-500">Significant Digits:</label>
                  <select
                    id="sci-digits"
                    value={sciDigits}
                    onChange={(e) => setSciDigits(Number(e.target.value))}
                    className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-xs font-semibold"
                  >
                    {[6, 12, 20, 40, 80].map((d) => (
                      <option key={d} value={d}>{d} digits</option>
                    ))}
                  </select>
                </div>
                <div className={`${showMobileSolverExtras ? 'flex' : isMobile ? 'hidden' : 'hidden md:flex'} flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5`}>
                  {SCINOT_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSciInput(p)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className={isMobile ? 'space-y-3' : 'md:col-span-7 space-y-4'}>
                {sciResult.error ? (
                  <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-200">
                    {sciResult.error}
                  </div>
                ) : (
                  sciResult.data && (
                    <div data-testid="scinot-output" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 overflow-x-auto">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Normalized Scientific Notation</div>
                          <ExportLatexButton latex={`${sciInput} = ${sciResult.data.scientificLatex}`} />
                        </div>
                        <div className="text-lg text-sky-700 dark:text-sky-400">
                          <MathTex latex={sciResult.data.scientificLatex} displayMode />
                        </div>
                        <div className="text-xs font-mono text-slate-600 dark:text-slate-400">
                          {sciResult.data.scientificText} · E-notation: <span className="font-semibold text-slate-900 dark:text-slate-100">{sciResult.data.eNotation}</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Engineering Notation (× 10^3k)</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">{sciResult.data.engineeringText}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Standard Expanded Decimal</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">{sciResult.data.standardGrouped}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Mantissa (a) &amp; Exponent (b)</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                            a = {sciResult.data.mantissa} · b = {sciResult.data.exponent}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <div className="font-sans text-slate-500">Order &amp; Sig Figs</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                            10^{sciResult.data.orderOfMagnitude} · {sciResult.data.significantDigits} sig digits
                          </div>
                        </div>
                      </div>

                      <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between`}>
                        <button
                          type="button"
                          onClick={() => setShowMobileSteps((v) => !v)}
                          aria-expanded={showMobileSteps}
                          className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          <span>{showMobileSteps ? 'Hide Steps' : `Show Steps (${sciResult.data.steps.length})`}</span>
                        </button>
                      </div>

                      <div className={`${showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'} space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800`}>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Conversion Steps</h3>
                        {sciResult.data.steps.map((st, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">{idx + 1}. {st.title}</div>
                            <div className="text-sm text-slate-900 dark:text-slate-100 overflow-x-auto"><MathTex latex={st.latex} /></div>
                            <p className="text-xs text-slate-600 dark:text-slate-400">{st.explanation}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Systems of Equations */}
      {tab === 'systems' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSysMode('linear')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                  sysMode === 'linear' ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Exact Linear System (Ax = b)
              </button>
              <button
                type="button"
                onClick={() => setSysMode('nonlinear')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                  sysMode === 'nonlinear' ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Nonlinear Newton-Raphson (x, y)
              </button>
            </div>
            <ExportLatexButton
              latex={
                sysMode === 'linear' && linearSolution.data
                  ? `\\begin{aligned}\n${linearSolution.data.values
                      .map((v, i) => `  & ${linearSolution.data!.variables[i]} = ${v}`)
                      .join(' \\\\\n')}\n\\end{aligned}`
                  : sysMode === 'nonlinear' && nonlinearSolution.data
                    ? `\\begin{aligned}\n${Object.entries(nonlinearSolution.data.values)
                        .map(([k, v]) => `  & ${k} = ${v}`)
                        .join(' \\\\\n')}\n\\end{aligned}`
                    : ''
              }
            />
          </div>

          {sysMode === 'linear' ? (
            <div className={`grid ${isMobile ? 'grid-cols-1 gap-3' : 'grid-cols-1 md:grid-cols-12 gap-4 items-stretch'}`}>
              <div className={`${isMobile ? '' : 'md:col-span-6'} space-y-3`}>
                <div>
                  <label htmlFor="lin-mat" className="block text-xs font-medium text-slate-500 mb-1">
                    Coefficient Matrix A (rows on lines)
                  </label>
                  <textarea
                    id="lin-mat"
                    rows={4}
                    value={linMatrixText}
                    onChange={(e) => setLinMatrixText(e.target.value)}
                    className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="lin-rhs" className="block text-xs font-medium text-slate-500 mb-1">
                    Right-Hand Side Vector b
                  </label>
                  <input
                    id="lin-rhs"
                    type="text"
                    value={linRhsText}
                    onChange={(e) => setLinRhsText(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
              </div>
              <div className={`${isMobile ? '' : 'md:col-span-6'} p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2`}>
                {linearSolution.error ? (
                  <div className="text-sm text-rose-600">{linearSolution.error}</div>
                ) : (
                  linearSolution.data && (
                    <>
                      <div className="text-xs font-semibold uppercase text-slate-500">
                        Status: {linearSolution.data.status}
                      </div>
                      <div className="space-y-1 font-mono text-sm tabular-nums">
                        {linearSolution.data.values.map((val, i) => (
                          <div key={i}>
                            {linearSolution.data!.variables[i]} ={' '}
                            <span className="font-bold text-sky-700 dark:text-sky-400">{val}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )
                )}
              </div>
            </div>
          ) : (
            <div className={`grid ${isMobile ? 'grid-cols-1 gap-3' : 'grid-cols-1 md:grid-cols-12 gap-4 items-stretch'}`}>
              <div className={`${isMobile ? '' : 'md:col-span-6'} space-y-3`}>
                <div>
                  <label htmlFor="nl-eq1" className="block text-xs text-slate-500 mb-1">Equation 1 (= 0)</label>
                  <input
                    id="nl-eq1"
                    type="text"
                    value={nlEq1}
                    onChange={(e) => setNlEq1(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="nl-eq2" className="block text-xs text-slate-500 mb-1">Equation 2 (= 0)</label>
                  <input
                    id="nl-eq2"
                    type="text"
                    value={nlEq2}
                    onChange={(e) => setNlEq2(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
              </div>
              <div className={`${isMobile ? '' : 'md:col-span-6'} p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm`}>
                {nonlinearSolution.error ? (
                  <div className="text-rose-600">{nonlinearSolution.error}</div>
                ) : (
                  nonlinearSolution.data && (
                    <div className="space-y-1 tabular-nums">
                      <div className="text-xs text-slate-500 font-sans">
                        {nonlinearSolution.data.converged ? 'Converged' : 'Did not converge'} in {nonlinearSolution.data.iterations} iterations
                      </div>
                      {Object.entries(nonlinearSolution.data.values).map(([k, v]) => (
                        <div key={k}>
                          {k} = <span className="font-bold text-sky-700 dark:text-sky-400">{v}</span>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </div>
            </div>
          )}
          {systemsGraphPayload && (
            <>
              <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between`}>
                <button
                  type="button"
                  onClick={() => setShowMobileSteps((v) => !v)}
                  aria-expanded={showMobileSteps}
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span>{showMobileSteps ? 'Hide System Plot' : 'Show System Plot'}</span>
                </button>
              </div>
              <div className={showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'}>
                <SolverGraphPanel
                  payload={systemsGraphPayload}
                  isDark={isDark}
                  onOpenInGrapher={onPlotSolverPayload}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* 3. Polynomial Root Finder */}
      {tab === 'polynomial' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Arbitrary-Degree Polynomial Root Finder (Aberth-Ehrlich)
            </h2>
            <ExportLatexButton
              latex={
                polyRoots.roots.length > 0
                  ? `\\left\\{ ${polyRoots.roots.map((r, i) => `x_{${i + 1}} = ${r.formatted}`).join(',\\; ')} \\right\\}`
                  : ''
              }
            />
          </div>
          <div>
            <label htmlFor="poly-coeffs" className="block text-xs text-slate-500 mb-1">
              Coefficients (highest degree to constant, comma-separated)
            </label>
            <input
              id="poly-coeffs"
              type="text"
              value={polyCoeffsText}
              onChange={(e) => setPolyCoeffsText(e.target.value)}
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
            />
          </div>
          {polyRoots.error ? (
            <div className="text-sm text-rose-600">{polyRoots.error}</div>
          ) : (
            <>
              <div className={`grid ${isMobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3'} gap-2.5`}>
                {polyRoots.roots.map((r, i) => (
                  <div key={i} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm tabular-nums">
                    <span className="text-xs text-slate-500 mr-2">x_{i + 1} =</span>
                    <span className="font-semibold text-sky-700 dark:text-sky-400">{r.formatted}</span>
                  </div>
                ))}
              </div>
              {polynomialGraphPayload && (
                <>
                  <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between`}>
                    <button
                      type="button"
                      onClick={() => setShowMobileSteps((v) => !v)}
                      aria-expanded={showMobileSteps}
                      className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      <span>{showMobileSteps ? 'Hide Polynomial Plot' : 'Show Polynomial Plot'}</span>
                    </button>
                  </div>
                  <div className={showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'}>
                    <SolverGraphPanel
                      payload={polynomialGraphPayload}
                      isDark={isDark}
                      onOpenInGrapher={onPlotSolverPayload}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* 4. Triangle & Trigonometry Solver */}
      {tab === 'triangle' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Triangle Solver (SSS, SAS, ASA, AAS &amp; SSA Ambiguous Case)
            </h2>
            <ExportLatexButton
              latex={
                triangleResult.solutions.length > 0
                  ? `\\begin{aligned}\n${triangleResult.solutions
                      .map(
                        (s, idx) =>
                          `  & \\text{Sol ${idx + 1}: } a=${s.a.toPrecision(5)},\\; b=${s.b.toPrecision(5)},\\; c=${s.c.toPrecision(5)},\\; A=${s.A.toPrecision(5)}^\\circ,\\; B=${s.B.toPrecision(5)}^\\circ,\\; C=${s.C.toPrecision(5)}^\\circ`,
                      )
                      .join(' \\\\\n')}\n\\end{aligned}`
                  : ''
              }
            />
          </div>
          {/* 12-col CSS Grid arranges 6 fields as 3-up on mobile and 6-up on desktop */}
          <div className="grid grid-cols-12 gap-2.5">
            {(['a', 'b', 'c', 'A', 'B', 'C'] as const).map((field) => (
              <div key={field} className={isMobile ? 'col-span-4' : 'col-span-4 md:col-span-2'}>
                <label htmlFor={`tri-${field}`} className="block text-xs font-mono text-slate-500 mb-1">
                  {field === field.toUpperCase() ? `Angle ${field} (°)` : `Side ${field}`}
                </label>
                <input
                  id={`tri-${field}`}
                  type="number"
                  value={triSides[field]}
                  onChange={(e) => setTriSides((prev) => ({ ...prev, [field]: e.target.value }))}
                  className="w-full min-h-[42px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
            ))}
          </div>

          {triangleResult.error ? (
            <div className="text-sm text-rose-600">{triangleResult.error}</div>
          ) : (
            <div className={`grid ${isMobile ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'} gap-3`}>
              {triangleResult.solutions.map((sol, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 font-mono text-xs tabular-nums">
                  <div className="font-sans text-xs font-semibold text-sky-700 dark:text-sky-400">
                    Solution {idx + 1} · {sol.classification}
                  </div>
                  <div>Sides: a={sol.a.toPrecision(6)}, b={sol.b.toPrecision(6)}, c={sol.c.toPrecision(6)}</div>
                  <div>Angles: A={sol.A.toPrecision(6)}°, B={sol.B.toPrecision(6)}°, C={sol.C.toPrecision(6)}°</div>
                  <div>Area: {sol.area.toPrecision(6)} · Perimeter: {sol.perimeter.toPrecision(6)}</div>
                  <div>Inradius: {sol.inradius.toPrecision(5)} · Circumradius: {sol.circumradius.toPrecision(5)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. Unit Converter */}
      {tab === 'units' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4">
          <div className={`${isMobile ? 'flex flex-nowrap overflow-x-auto precision-scroll' : 'flex flex-nowrap overflow-x-auto md:flex-wrap precision-scroll'} gap-1.5 pb-0.5`}>
            {UNIT_CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setUnitCatId(c.id);
                  setFromUnit(c.units[0].id);
                  setToUnit(c.units[1].id);
                }}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  unitCatId === c.id ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-12 gap-2.5 md:gap-3 items-end">
            <div className={isMobile ? 'col-span-12' : 'col-span-12 md:col-span-4'}>
              <label htmlFor="unit-val" className="block text-xs text-slate-500 mb-1">Value</label>
              <input
                id="unit-val"
                type="number"
                value={unitValue}
                onChange={(e) => setUnitValue(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
              />
            </div>
            <div className={isMobile ? 'col-span-6' : 'col-span-6 md:col-span-4'}>
              <label htmlFor="unit-from" className="block text-xs text-slate-500 mb-1">From</label>
              <select
                id="unit-from"
                value={fromUnit}
                onChange={(e) => setFromUnit(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm"
              >
                {activeUnitCat.units.map((u) => (
                  <option key={u.id} value={u.id}>{u.label}</option>
                ))}
              </select>
            </div>
            <div className={isMobile ? 'col-span-6' : 'col-span-6 md:col-span-4'}>
              <label htmlFor="unit-to" className="block text-xs text-slate-500 mb-1">To</label>
              <select
                id="unit-to"
                value={toUnit}
                onChange={(e) => setToUnit(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm"
              >
                {activeUnitCat.units.map((u) => (
                  <option key={u.id} value={u.id}>{u.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-xl font-bold text-sky-700 dark:text-sky-400 tabular-nums">
              {convertedValue} <span className="text-xs font-normal text-slate-500">{toUnit}</span>
            </div>
            <ExportLatexButton latex={`${unitValue}\\,\\text{${fromUnit}} = ${convertedValue}\\,\\text{${toUnit}}`} />
          </div>
        </div>
      )}

      {/* 6. Statistics & Regression Suite */}
      {tab === 'stats' && (
        <div className={isMobile ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
          <div className={`${isMobile ? '' : 'md:col-span-5'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-2.5 md:space-y-3`}>
            <label htmlFor="stats-input" className="block text-sm font-bold text-slate-900 dark:text-slate-100">
              Dataset (x, y pairs per line or 1D list)
            </label>
            <textarea
              id="stats-input"
              rows={isMobile ? 4 : 6}
              value={statsText}
              onChange={(e) => setStatsText(e.target.value)}
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
            />
            <div className={`${isMobile ? 'flex flex-nowrap overflow-x-auto precision-scroll' : 'flex flex-nowrap overflow-x-auto md:flex-wrap precision-scroll'} gap-1.5 pb-0.5`}>
              {(['linear', 'quadratic', 'exponential', 'logarithmic', 'power'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setRegModel(m)}
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                    regModel === m ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className={`${isMobile ? '' : 'md:col-span-7'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 md:p-4 space-y-3 md:space-y-4`}>
            {statsBundle.error ? (
              <div className="text-sm text-rose-600">{statsBundle.error}</div>
            ) : (
              <>
                {statsBundle.reg && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold uppercase text-slate-500">
                        {statsBundle.reg.model} Regression · R² = {statsBundle.reg.rSquared.toFixed(6)} · RMSE = {statsBundle.reg.rmse.toFixed(5)}
                      </div>
                      <ExportLatexButton latex={`${statsBundle.reg.latex} \\quad (R^2 = ${statsBundle.reg.rSquared.toFixed(5)})`} />
                    </div>
                    <div className="text-base text-slate-900 dark:text-slate-100">
                      <MathTex latex={statsBundle.reg.latex} />
                    </div>
                  </div>
                )}

                {statsBundle.summary && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
                    {[
                      ['Count', statsBundle.summary.count],
                      ['Mean', statsBundle.summary.mean.toPrecision(6)],
                      ['Median', statsBundle.summary.median.toPrecision(6)],
                      ['Std Dev (s)', statsBundle.summary.stdDevSample.toPrecision(6)],
                      ['Q1 / Q3', `${statsBundle.summary.q1.toPrecision(4)} / ${statsBundle.summary.q3.toPrecision(4)}`],
                      ['Min / Max', `${statsBundle.summary.min} / ${statsBundle.summary.max}`],
                    ].map(([k, v]) => (
                      <div key={String(k)} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="font-sans text-slate-500">{k}</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{v}</div>
                      </div>
                    ))}
                  </div>
                )}

                {statsGraphPayload && (
                  <>
                    <div className={`${isMobile ? 'flex' : 'flex md:hidden'} items-center justify-between`}>
                      <button
                        type="button"
                        onClick={() => setShowMobileSteps((v) => !v)}
                        aria-expanded={showMobileSteps}
                        className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        {showMobileSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        <span>{showMobileSteps ? 'Hide Regression Plot' : 'Show Regression Plot'}</span>
                      </button>
                    </div>
                    <div className={showMobileSteps ? 'block' : isMobile ? 'hidden' : 'hidden md:block'}>
                      <SolverGraphPanel
                        payload={statsGraphPayload}
                        isDark={isDark}
                        onOpenInGrapher={onPlotSolverPayload}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

