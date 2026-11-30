import { Check, ChevronDown, ChevronRight, Copy, FileCode2, Play, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useFormatMode } from '../context/LayoutModeContext';
import { astToLatex, astToText, collectVariables, parseExpression } from '../engines/parser/Parser';
import { substituteSymbol } from '../engines/symbolic/Calculus';
import { resolveTrackedVariables, substituteTrackedVariables } from '../engines/variables/VariableStore';
import {
  parseCalculusShorthand,
  solveArcLengthStepByStep,
  solveCurveAnalysisStepByStep,
  solveDerivativeStepByStep,
  solveImplicitDiffStepByStep,
  solveIntegralStepByStep,
  solveLimitStepByStep,
  solveRiemannSumStepByStep,
  solveSeriesStepByStep,
  solveTaylorSeriesStepByStep,
} from '../solvers/CalculusSolver';
import {
  AngleMode,
  CalculusOperation,
  CalculusSolveResult,
  CalculusStep,
  SolverGraphPayload,
} from '../types/math';
import { MathTex } from './MathTex';
import { SolverGraphPanel } from './SolverGraphPanel';

interface CalculusPanelProps {
  isDark?: boolean;
  angleMode?: AngleMode;
  onChangeAngleMode?: (mode: AngleMode) => void;
  trackedVariables?: Array<{ name: string; expression: string; updatedAt?: number }>;
  onPlotSolverPayload?: (payload: SolverGraphPayload) => void;
  onEvaluateExpression?: (expr: string) => void;
  incomingRequest?: {
    mode?: CalculusOperation;
    expression: string;
    variable?: string;
    approach?: string;
  } | null;
  onConsumedIncoming?: () => void;
}

const OPERATIONS: Array<{ id: CalculusOperation; label: string }> = [
  { id: 'derivative', label: 'Derivative' },
  { id: 'integral', label: 'Indefinite ∫' },
  { id: 'definite_integral', label: 'Definite / Improper ∫' },
  { id: 'limit', label: 'Limit' },
  { id: 'taylor', label: 'Taylor Series' },
  { id: 'curve_analysis', label: 'Curve Analysis' },
  { id: 'implicit_diff', label: 'Implicit dy/dx' },
  { id: 'arc_length', label: 'Arc Length' },
  { id: 'riemann_sum', label: 'Riemann Sums' },
  { id: 'series', label: 'Infinite Series' },
];

const QUICK_VARS = ['x', 'n', 't', 'u', 'k'];
const LIMIT_TARGET_CHIPS = ['0', '1', '2', '-1', 'pi/2', 'inf', '-inf'];

interface PresetItem {
  label: string;
  expr: string;
  variable?: string;
  order?: number;
  evalAt?: string;
  evalY?: string;
  lower?: string;
  upper?: string;
  approach?: string;
  direction?: 'both' | 'left' | 'right';
  center?: string;
  rangeMin?: string;
  rangeMax?: string;
  partitions?: number;
  riemannRule?: 'left' | 'right' | 'midpoint' | 'trapezoid' | 'simpson';
  seriesStart?: number;
}

const PRESETS: Record<CalculusOperation, PresetItem[]> = {
  derivative: [
    { label: 'x² · sin(x)', expr: 'x^2 * sin(x)', variable: 'x', order: 1, evalAt: '1' },
    { label: 'n³ - 4n (var n)', expr: 'n^3 - 4*n', variable: 'n', order: 1, evalAt: '2' },
    { label: 'sin(t²) (Chain)', expr: 'sin(t^2)', variable: 't', order: 1, evalAt: '1' },
    { label: '(x²+1)/(x-2) (Quotient)', expr: '(x^2 + 1)/(x - 2)', variable: 'x', order: 1, evalAt: '' },
    { label: 'ln(x² + 1) (2nd Order)', expr: 'ln(x^2 + 1)', variable: 'x', order: 2, evalAt: '0' },
  ],
  integral: [
    { label: '2x · cos(x²) (u-Sub)', expr: '2*x*cos(x^2)', variable: 'x' },
    { label: 't · exp(t) (By Parts)', expr: 't * exp(t)', variable: 't' },
    { label: 'x² · sin(x) (Tabular IBP)', expr: 'x^2 * sin(x)', variable: 'x' },
    { label: '1/(x² - 1) (Partial Frac)', expr: '1 / (x^2 - 1)', variable: 'x' },
    { label: '1/(1 + u²) (arctan)', expr: '1 / (1 + u^2)', variable: 'u' },
    { label: 'ln(x) (Parts)', expr: 'ln(x)', variable: 'x' },
  ],
  definite_integral: [
    { label: '∫₀^π sin(x) dx = 2', expr: 'sin(x)', variable: 'x', lower: '0', upper: 'pi' },
    { label: '∫₁^∞ 1/n² dn = 1 (Improper)', expr: '1/n^2', variable: 'n', lower: '1', upper: 'inf' },
    { label: '∫₀^∞ exp(-t) dt = 1', expr: 'exp(-t)', variable: 't', lower: '0', upper: 'inf' },
    { label: '∫₀² (x³ - 2x + 1) dx', expr: 'x^3 - 2*x + 1', variable: 'x', lower: '0', upper: '2' },
    { label: '∫₀¹ exp(-x²) dx (Simpson)', expr: 'exp(-x^2)', variable: 'x', lower: '0', upper: '1' },
  ],
  limit: [
    { label: 'lim (n→0) sin(n)/n', expr: 'sin(n)/n', variable: 'n', approach: '0', direction: 'both' },
    { label: 'lim (n→2) (n²-4)/(n-2)', expr: '(n^2 - 4)/(n - 2)', variable: 'n', approach: '2', direction: 'both' },
    { label: 'lim (n→∞) (1+1/n)ⁿ = e', expr: '(1 + 1/n)^n', variable: 'n', approach: 'inf', direction: 'both' },
    { label: 'lim (x→0) (√(x+4)-2)/x', expr: '(sqrt(x + 4) - 2)/x', variable: 'x', approach: '0', direction: 'both' },
    { label: 'lim (n→∞) (3n²+1)/(2n²-5)', expr: '(3*n^2 + 1)/(2*n^2 - 5)', variable: 'n', approach: 'inf', direction: 'both' },
    { label: 'lim (x→0) abs(x)/x (DNE)', expr: 'abs(x)/x', variable: 'x', approach: '0', direction: 'both' },
  ],
  taylor: [
    { label: 'exp(x) at 0 (deg 5)', expr: 'exp(x)', variable: 'x', center: '0', order: 5 },
    { label: 'sin(t) at 0 (deg 7)', expr: 'sin(t)', variable: 't', center: '0', order: 7 },
    { label: 'cos(n) at 0 (deg 6)', expr: 'cos(n)', variable: 'n', center: '0', order: 6 },
    { label: 'ln(x) at 1 (deg 4)', expr: 'ln(x)', variable: 'x', center: '1', order: 4 },
  ],
  curve_analysis: [
    { label: 'x³ - 3x', expr: 'x^3 - 3*x', variable: 'x', rangeMin: '-4', rangeMax: '4' },
    { label: 'n⁴ - 4n² + 1', expr: 'n^4 - 4*n^2 + 1', variable: 'n', rangeMin: '-3', rangeMax: '3' },
    { label: 'x · exp(-x²/2)', expr: 'x * exp(-x^2 / 2)', variable: 'x', rangeMin: '-4', rangeMax: '4' },
  ],
  implicit_diff: [
    { label: 'Circle x² + y² = 25 at (3, 4)', expr: 'x^2 + y^2 = 25', variable: 'x', evalAt: '3', evalY: '4' },
    { label: 'Folium x³ + y³ = 6xy', expr: 'x^3 + y^3 = 6*x*y', variable: 'x', evalAt: '3', evalY: '3' },
    { label: 'sin(x) + cos(y) = 1', expr: 'sin(x) + cos(y) = 1', variable: 'x', evalAt: '0', evalY: '0' },
  ],
  arc_length: [
    { label: 'y = x^(3/2) on [0, 4]', expr: 'x^(3/2)', variable: 'x', lower: '0', upper: '4' },
    { label: 'y = sin(t) on [0, π]', expr: 'sin(t)', variable: 't', lower: '0', upper: 'pi' },
    { label: 'y = x² on [0, 2]', expr: 'x^2', variable: 'x', lower: '0', upper: '2' },
  ],
  riemann_sum: [
    { label: 'x² on [0, 2] (Midpoint n=6)', expr: 'x^2', variable: 'x', lower: '0', upper: '2', partitions: 6, riemannRule: 'midpoint' },
    { label: 'sin(t) on [0, π] (Trapezoid n=8)', expr: 'sin(t)', variable: 't', lower: '0', upper: 'pi', partitions: 8, riemannRule: 'trapezoid' },
    { label: 'exp(-x²) on [0, 1] (Simpson n=10)', expr: 'exp(-x^2)', variable: 'x', lower: '0', upper: '1', partitions: 10, riemannRule: 'simpson' },
  ],
  series: [
    { label: 'Σ (1/2)ⁿ (Geometric = 1)', expr: '(1/2)^n', variable: 'n', seriesStart: 1 },
    { label: 'Σ 1/n² (p-Series Converges)', expr: '1/n^2', variable: 'n', seriesStart: 1 },
    { label: 'Σ 1/n (Harmonic Diverges)', expr: '1/n', variable: 'n', seriesStart: 1 },
    { label: 'Σ (-1)ⁿ/n (Alternating)', expr: '(-1)^n / n', variable: 'n', seriesStart: 1 },
    { label: 'Σ n / 2ⁿ (Ratio Test)', expr: 'n / 2^n', variable: 'n', seriesStart: 1 },
  ],
};

function rewriteExpressionVariable(rawExpr: string, fromVar: string, toVar: string): string {
  if (!rawExpr.trim() || fromVar === toVar) return rawExpr;
  try {
    const ast = parseExpression(rawExpr);
    const rewritten = substituteSymbol(ast, fromVar, { type: 'symbol', name: toVar });
    return astToText(rewritten);
  } catch {
    const escaped = fromVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return rawExpr.replace(new RegExp(`\\b${escaped}\\b`, 'g'), toVar);
  }
}

function StepCard({
  step,
  indexLabel,
  expandAllToken,
  defaultExpanded,
  depth = 0,
}: {
  step: CalculusStep;
  indexLabel: string;
  expandAllToken: { expanded: boolean; version: number };
  defaultExpanded: boolean;
  depth?: number;
}) {
  const [open, setOpen] = useState<boolean>(defaultExpanded);

  useEffect(() => {
    if (expandAllToken.version > 0) {
      setOpen(expandAllToken.expanded);
    }
  }, [expandAllToken]);

  const hasSub = Boolean(step.subSteps && step.subSteps.length > 0);

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 ${
        depth === 0 ? 'bg-slate-50 dark:bg-slate-950 p-3' : 'bg-white dark:bg-slate-900 p-2.5'
      } space-y-1.5`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 tracking-wide uppercase">
            Step {indexLabel} · {step.rule}
          </div>
          <div className="text-xs md:text-sm font-semibold text-slate-900 dark:text-slate-100">
            {step.title}
          </div>
        </div>
        {hasSub && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 shrink-0 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>{open ? 'Hide Sub-steps' : `${step.subSteps!.length} Sub-steps`}</span>
          </button>
        )}
      </div>

      <div className="text-sm text-slate-900 dark:text-slate-100 overflow-x-auto py-0.5">
        <MathTex latex={step.latex} />
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{step.explanation}</p>

      {hasSub && open && (
        <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
          {step.subSteps!.map((sub, sIdx) => (
            <StepCard
              key={sIdx}
              step={sub}
              indexLabel={`${indexLabel}.${sIdx + 1}`}
              expandAllToken={expandAllToken}
              defaultExpanded={depth < 1}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function CalculusPanel({
  isDark = false,
  angleMode = 'rad',
  onChangeAngleMode,
  trackedVariables = [],
  onPlotSolverPayload,
  onEvaluateExpression,
  incomingRequest,
  onConsumedIncoming,
}: CalculusPanelProps) {
  const { isMobile } = useFormatMode();
  const [operation, setOperation] = useState<CalculusOperation>('limit');
  const [expr, setExpr] = useState<string>('sin(n)/n');
  const [variable, setVariable] = useState<string>('n');
  const [diffOrder, setDiffOrder] = useState<number>(1);
  const [evalAt, setEvalAt] = useState<string>('1');
  const [evalY, setEvalY] = useState<string>('');
  const [lowerBound, setLowerBound] = useState<string>('0');
  const [upperBound, setUpperBound] = useState<string>('pi');
  const [limitApproach, setLimitApproach] = useState<string>('0');
  const [limitDirection, setLimitDirection] = useState<'both' | 'left' | 'right'>('both');
  const [taylorCenter, setTaylorCenter] = useState<string>('0');
  const [taylorOrder, setTaylorOrder] = useState<number>(5);
  const [rangeMin, setRangeMin] = useState<string>('-4');
  const [rangeMax, setRangeMax] = useState<string>('4');
  const [partitions, setPartitions] = useState<number>(6);
  const [riemannRule, setRiemannRule] = useState<'left' | 'right' | 'midpoint' | 'trapezoid' | 'simpson'>('midpoint');
  const [seriesStart, setSeriesStart] = useState<number>(1);
  const [copied, setCopied] = useState<boolean>(false);
  const [copiedLatex, setCopiedLatex] = useState<boolean>(false);
  const [showGraph, setShowGraph] = useState<boolean>(() => !isMobile);
  const [showMobileOptions, setShowMobileOptions] = useState<boolean>(false);
  const [expandAllToken, setExpandAllToken] = useState<{ expanded: boolean; version: number }>({
    expanded: false,
    version: 0,
  });

  useEffect(() => {
    setShowGraph(!isMobile);
  }, [isMobile]);

  useEffect(() => {
    if (!incomingRequest) return;
    const shorthand = incomingRequest.expression ? parseCalculusShorthand(incomingRequest.expression) : null;
    if (shorthand) {
      setOperation(shorthand.mode);
      setExpr(shorthand.expression);
      setVariable(shorthand.variable);
      if (shorthand.approach !== undefined) setLimitApproach(shorthand.approach);
      if (shorthand.direction) setLimitDirection(shorthand.direction);
      if (shorthand.lower !== undefined) setLowerBound(shorthand.lower);
      if (shorthand.upper !== undefined) setUpperBound(shorthand.upper);
      if (shorthand.order !== undefined) {
        if (shorthand.mode === 'taylor') setTaylorOrder(shorthand.order);
        else setDiffOrder(shorthand.order);
      }
      if (shorthand.center !== undefined) setTaylorCenter(shorthand.center);
    } else {
      if (incomingRequest.mode) setOperation(incomingRequest.mode);
      if (incomingRequest.expression) setExpr(incomingRequest.expression);
      if (incomingRequest.variable) setVariable(incomingRequest.variable);
      if (incomingRequest.approach !== undefined) setLimitApproach(incomingRequest.approach);
    }
    onConsumedIncoming?.();
  }, [incomingRequest, onConsumedIncoming]);

  const handleVariableChange = (nextRaw: string) => {
    const clean = nextRaw.replace(/[^a-zA-Z]/g, '');
    if (!clean) {
      setVariable('');
      return;
    }
    const prev = variable.trim() || 'x';
    if (clean !== prev) {
      setExpr((prevExpr) => rewriteExpressionVariable(prevExpr, prev, clean));
      setVariable(clean);
    }
  };

  const quickTokens = useMemo(() => {
    const v = variable.trim() || 'x';
    return [
      { label: `${v}²`, insert: `${v}^2` },
      { label: `${v}³`, insert: `${v}^3` },
      { label: 'sin', insert: `sin(${v})` },
      { label: 'cos', insert: `cos(${v})` },
      { label: 'tan', insert: `tan(${v})` },
      { label: `e^${v}`, insert: `exp(${v})` },
      { label: 'ln', insert: `ln(${v})` },
      { label: `√${v}`, insert: `sqrt(${v})` },
      { label: 'π', insert: 'pi' },
      { label: 'e', insert: 'e' },
    ];
  }, [variable]);

  const resolvedParamBundle = useMemo(() => {
    if (trackedVariables.length === 0) return { astMap: {}, usedParams: [] as string[], values: {} as Record<string, string | null> };
    const { resolved, astMap } = resolveTrackedVariables(trackedVariables, angleMode, 25);
    const v = variable.trim() || 'x';
    const values: Record<string, string | null> = {};
    for (const [k, item] of Object.entries(resolved)) {
      values[k] = item.numericValue;
    }
    let usedParams: string[] = [];
    try {
      const syms = collectVariables(parseExpression(expr));
      usedParams = Array.from(syms).filter(
        (s) => s !== v && !(operation === 'implicit_diff' && s === 'y') && Boolean(astMap[s]),
      );
    } catch {
      // Ignore parse error during typing
    }
    return { astMap, usedParams, values };
  }, [trackedVariables, angleMode, expr, variable, operation]);

  const effectiveExpr = useMemo(() => {
    if (resolvedParamBundle.usedParams.length === 0) return expr;
    try {
      const v = variable.trim() || 'x';
      const protectedSet = new Set([v]);
      if (operation === 'implicit_diff') protectedSet.add('y');
      const subAst = substituteTrackedVariables(parseExpression(expr), resolvedParamBundle.astMap, protectedSet);
      return astToText(subAst);
    } catch {
      return expr;
    }
  }, [expr, variable, operation, resolvedParamBundle]);

  const liveProblemLatex = useMemo(() => {
    try {
      const parsed = parseExpression(expr);
      const latex = astToLatex(parsed);
      const v = variable.trim() || 'x';
      switch (operation) {
        case 'derivative':
          return diffOrder === 1
            ? `\\frac{d}{d${v}}\\left[${latex}\\right]`
            : `\\frac{d^{${diffOrder}}}{d${v}^{${diffOrder}}}\\left[${latex}\\right]`;
        case 'integral':
          return `\\int \\left(${latex}\\right)\\,d${v}`;
        case 'definite_integral':
          return `\\int_{${lowerBound || 'a'}}^{${upperBound || 'b'}} \\left(${latex}\\right)\\,d${v}`;
        case 'limit': {
          const dir = limitDirection === 'left' ? '^-' : limitDirection === 'right' ? '^+' : '';
          const app =
            limitApproach.trim() === 'inf'
              ? '\\infty'
              : limitApproach.trim() === '-inf'
                ? '-\\infty'
                : limitApproach.trim() || '0';
          return `\\lim_{${v} \\to ${app}${dir}} \\left(${latex}\\right)`;
        }
        case 'taylor':
          return `T_{${taylorOrder}}\\left(${latex}\\right)\\; (${v}_0 = ${taylorCenter || '0'})`;
        case 'curve_analysis':
          return `f(${v}) = ${latex}`;
        case 'implicit_diff':
          return `\\frac{dy}{d${v}} \\;\\text{for}\\; ${latex}`;
        case 'arc_length':
          return `L = \\int_{${lowerBound || 'a'}}^{${upperBound || 'b'}} \\sqrt{1 + [f'(${v})]^2}\\,d${v}`;
        case 'riemann_sum':
          return `\\sum_{i=1}^{${partitions}} f(${v}_i^*)\\,\\Delta ${v}`;
        case 'series':
          return `\\sum_{${v}=${seriesStart}}^{\\infty} ${latex}`;
      }
    } catch {
      return '';
    }
  }, [
    expr,
    variable,
    operation,
    diffOrder,
    lowerBound,
    upperBound,
    limitDirection,
    limitApproach,
    taylorOrder,
    taylorCenter,
    partitions,
    seriesStart,
  ]);

  const solveOutcome = useMemo<{ data: CalculusSolveResult | null; error: string | null }>(() => {
    if (!effectiveExpr.trim()) {
      return { data: null, error: 'Enter a mathematical expression to solve.' };
    }
    const v = variable.trim() || 'x';
    try {
      switch (operation) {
        case 'derivative':
          return { data: solveDerivativeStepByStep(effectiveExpr, v, diffOrder, evalAt, angleMode), error: null };
        case 'integral':
          return { data: solveIntegralStepByStep(effectiveExpr, v, undefined, angleMode), error: null };
        case 'definite_integral':
          return {
            data: solveIntegralStepByStep(effectiveExpr, v, { lower: lowerBound, upper: upperBound }, angleMode),
            error: null,
          };
        case 'limit':
          return {
            data: solveLimitStepByStep(effectiveExpr, v, limitApproach, limitDirection, angleMode),
            error: null,
          };
        case 'taylor':
          return {
            data: solveTaylorSeriesStepByStep(effectiveExpr, v, taylorCenter, taylorOrder, angleMode),
            error: null,
          };
        case 'curve_analysis':
          return {
            data: solveCurveAnalysisStepByStep(effectiveExpr, v, Number(rangeMin) || -5, Number(rangeMax) || 5, angleMode),
            error: null,
          };
        case 'implicit_diff':
          return {
            data: solveImplicitDiffStepByStep(effectiveExpr, v, 'y', { x: evalAt, y: evalY }, angleMode),
            error: null,
          };
        case 'arc_length':
          return {
            data: solveArcLengthStepByStep(effectiveExpr, v, lowerBound, upperBound, angleMode),
            error: null,
          };
        case 'riemann_sum':
          return {
            data: solveRiemannSumStepByStep(effectiveExpr, v, lowerBound, upperBound, partitions, riemannRule, angleMode),
            error: null,
          };
        case 'series':
          return {
            data: solveSeriesStepByStep(effectiveExpr, v, seriesStart, angleMode),
            error: null,
          };
      }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unable to evaluate calculus expression.' };
    }
  }, [
    effectiveExpr,
    variable,
    operation,
    diffOrder,
    evalAt,
    evalY,
    lowerBound,
    upperBound,
    limitApproach,
    limitDirection,
    taylorCenter,
    taylorOrder,
    rangeMin,
    rangeMax,
    partitions,
    riemannRule,
    seriesStart,
    angleMode,
  ]);

  const applyPreset = (p: PresetItem, opForOrder: CalculusOperation) => {
    setExpr(p.expr);
    if (p.variable) setVariable(p.variable);
    if (p.order !== undefined) {
      if (opForOrder === 'taylor') setTaylorOrder(p.order);
      else setDiffOrder(p.order);
    }
    if (p.evalAt !== undefined) setEvalAt(p.evalAt);
    if (p.evalY !== undefined) setEvalY(p.evalY);
    if (p.lower !== undefined) setLowerBound(p.lower);
    if (p.upper !== undefined) setUpperBound(p.upper);
    if (p.approach !== undefined) setLimitApproach(p.approach);
    if (p.direction !== undefined) setLimitDirection(p.direction);
    if (p.center !== undefined) setTaylorCenter(p.center);
    if (p.rangeMin !== undefined) setRangeMin(p.rangeMin);
    if (p.rangeMax !== undefined) setRangeMax(p.rangeMax);
    if (p.partitions !== undefined) setPartitions(p.partitions);
    if (p.riemannRule !== undefined) setRiemannRule(p.riemannRule);
    if (p.seriesStart !== undefined) setSeriesStart(p.seriesStart);
  };

  const handleOperationSwitch = (nextOp: CalculusOperation) => {
    setOperation(nextOp);
    const firstPreset = PRESETS[nextOp][0];
    if (firstPreset) {
      applyPreset(firstPreset, nextOp);
    }
  };

  const handleCopyResult = async () => {
    if (!solveOutcome.data) return;
    try {
      await navigator.clipboard.writeText(solveOutcome.data.resultText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked in sandboxed context
    }
  };

  const handleExportLatex = async () => {
    if (!solveOutcome.data) return;
    const formalLatex =
      solveOutcome.data.operation === 'curve_analysis'
        ? `${solveOutcome.data.problemLatex} \\implies ${solveOutcome.data.resultLatex}`
        : `${solveOutcome.data.problemLatex} = ${solveOutcome.data.resultLatex}`;
    try {
      await navigator.clipboard.writeText(formalLatex);
      setCopiedLatex(true);
      setTimeout(() => setCopiedLatex(false), 1800);
    } catch {
      // Clipboard blocked in sandboxed context
    }
  };

  const activePresets = PRESETS[operation];
  const vDisplay = variable.trim() || 'x';
  const showSecondaryCalc = !isMobile || showMobileOptions;

  return (
    <div data-testid="calculus-solver-panel" className="space-y-2.5">
      {/* Operation Mode Selector & Angle Mode Strip (flex-wrap prioritized) */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-1.5">
        <div
          className={`${
            isMobile ? 'flex flex-nowrap overflow-x-auto precision-scroll' : 'flex flex-wrap'
          } gap-1 flex-1 min-w-0`}
        >
          {OPERATIONS.map((op) => (
            <button
              key={op.id}
              type="button"
              data-testid={`calc-mode-${op.id}`}
              onClick={() => handleOperationSwitch(op.id)}
              className={`${isMobile ? 'min-h-[38px] shrink-0' : 'min-h-[36px]'} px-2.5 py-1 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                operation === op.id
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {op.label}
            </button>
          ))}
        </div>

        {onChangeAngleMode && (
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl shrink-0" role="group" aria-label="Calculus Angle Mode">
            {(['rad', 'deg', 'grad'] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-testid={`calc-angle-${m}`}
                onClick={() => onChangeAngleMode(m)}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold uppercase transition-colors cursor-pointer ${
                  angleMode === m
                    ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={isMobile ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
        {/* Left Input & Controls Card using 12-col CSS Grid with subgrid rows */}
        <div
          className={`${
            isMobile ? 'min-w-0' : 'md:col-span-5 min-w-0'
          } grid grid-cols-12 gap-x-2.5 gap-y-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5`}
        >
          <div className="col-span-12 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-sm md:text-base font-bold text-slate-900 dark:text-slate-100">
                Step-by-Step Calculus Studio
              </h1>
              {!isMobile && (
                <p className="hidden md:block text-xs text-slate-500 dark:text-slate-400">
                  Derivatives, integrals, limits, Taylor series, implicit dy/dx, arc length, Riemann sums &amp; series.
                </p>
              )}
            </div>
            <button
              type="button"
              data-testid="calculus-mobile-options-toggle"
              aria-expanded={showMobileOptions}
              onClick={() => setShowMobileOptions((s) => !s)}
              className={`${isMobile ? 'inline-flex' : 'inline-flex md:hidden'} items-center min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                showMobileOptions
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              {showMobileOptions ? 'Hide Extras' : `Var (${vDisplay}) & Examples`}
            </button>
          </div>

          {/* Live KaTeX Problem Banner (compact on mobile) */}
          <div className={`col-span-12 ${isMobile ? 'min-h-[40px] py-1.5' : 'min-h-[48px] py-2'} px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center overflow-x-auto text-slate-900 dark:text-slate-100`}>
            {liveProblemLatex ? (
              <MathTex latex={liveProblemLatex} displayMode />
            ) : (
              <span className="text-xs text-slate-400">Live math notation preview</span>
            )}
          </div>

          {/* Secondary UI: Variable Selector Bar (hidden on mobile unless expanded) */}
          {showSecondaryCalc && (
            <div className={`col-span-12 flex-wrap items-center justify-between gap-2 pb-1 ${showMobileOptions ? 'flex' : isMobile ? 'hidden' : 'hidden md:flex'}`}>
              <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Active calculus variable">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">Variable:</span>
                {QUICK_VARS.map((qv) => (
                  <button
                    key={qv}
                    type="button"
                    data-testid={`calc-var-${qv}`}
                    onClick={() => handleVariableChange(qv)}
                    className={`min-h-[32px] min-w-[32px] px-2 rounded-lg font-mono text-xs font-semibold cursor-pointer ${
                      vDisplay === qv
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {qv}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <label htmlFor="calculus-var-input" className="text-slate-500 dark:text-slate-400">
                  Custom:
                </label>
                <input
                  id="calculus-var-input"
                  data-testid="calculus-var-input"
                  type="text"
                  maxLength={3}
                  value={variable}
                  onChange={(e) => handleVariableChange(e.target.value)}
                  onBlur={() => {
                    if (!variable.trim()) setVariable('x');
                  }}
                  className="w-12 min-h-[32px] px-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-center"
                />
              </div>
            </div>
          )}

          {/* Core Function Input (always prioritized) */}
          <div className="col-span-12">
            <label htmlFor="calculus-expr-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              {operation === 'implicit_diff' ? `Implicit Equation in ${vDisplay} & y` : `Expression f(${vDisplay})`}
            </label>
            <input
              id="calculus-expr-input"
              data-testid="calculus-expr-input"
              type="text"
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              placeholder={`e.g. sin(${vDisplay})/${vDisplay}, ${vDisplay}^2 * cos(${vDisplay})`}
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          {resolvedParamBundle.usedParams.length > 0 && showSecondaryCalc && (
            <div className="col-span-12 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300">
              Active Parameters:{' '}
              {resolvedParamBundle.usedParams
                .map((p) => `${p} = ${resolvedParamBundle.values[p] ?? 'symbolic'}`)
                .join(' · ')}
            </div>
          )}

          {/* Secondary UI: Quick Calculus Math Tokens (hidden on mobile unless expanded) */}
          {showSecondaryCalc && (
            <div className={`col-span-12 flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5 ${showMobileOptions ? 'flex' : isMobile ? 'hidden' : 'hidden md:flex'}`}>
              {quickTokens.map((tok) => (
                <button
                  key={tok.label}
                  type="button"
                  onClick={() => setExpr((prev) => (prev.trim() ? `${prev} + ${tok.insert}` : tok.insert))}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {tok.label}
                </button>
              ))}
            </div>
          )}

          {/* Mode-Specific Controls aligned to 12-column subgrid */}
          {operation === 'derivative' && (
            <div className="col-span-12 grid grid-cols-subgrid gap-2.5 pt-1">
              <div className="col-span-6">
                <label htmlFor="diff-order" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Derivative Order
                </label>
                <select
                  id="diff-order"
                  value={diffOrder}
                  onChange={(e) => setDiffOrder(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono font-semibold"
                >
                  {[1, 2, 3, 4].map((o) => (
                    <option key={o} value={o}>
                      {o === 1 ? "1st (f')" : o === 2 ? "2nd (f'')" : `${o}th Order`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-6">
                <label htmlFor="diff-eval-at" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Tangent at {vDisplay} = (opt.)
                </label>
                <input
                  id="diff-eval-at"
                  type="text"
                  value={evalAt}
                  onChange={(e) => setEvalAt(e.target.value)}
                  placeholder="e.g. 1, 2, pi/4"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
                />
              </div>
            </div>
          )}

          {(operation === 'definite_integral' || operation === 'arc_length') && (
            <div className="col-span-12 grid grid-cols-subgrid gap-y-2 pt-1">
              <div className="col-span-12 grid grid-cols-subgrid gap-2.5">
                <div className="col-span-6">
                  <label htmlFor="def-lower" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Lower Limit ({vDisplay} = a)
                  </label>
                  <input
                    id="def-lower"
                    data-testid="calculus-lower-input"
                    type="text"
                    value={lowerBound}
                    onChange={(e) => setLowerBound(e.target.value)}
                    placeholder={operation === 'definite_integral' ? '0 or -inf' : '0'}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
              <div className="col-span-6">
                  <label htmlFor="def-upper" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Upper Limit ({vDisplay} = b)
                  </label>
                  <input
                    id="def-upper"
                    data-testid="calculus-upper-input"
                    type="text"
                    value={upperBound}
                    onChange={(e) => setUpperBound(e.target.value)}
                    placeholder={operation === 'definite_integral' ? 'pi or inf' : '2'}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
              </div>
              {operation === 'definite_integral' && showSecondaryCalc && (
                <div className={`col-span-12 flex-wrap items-center gap-1.5 text-[11px] ${isMobile ? 'flex' : 'hidden md:flex'}`}>
                  <span className="text-slate-500 dark:text-slate-400">Quick Upper:</span>
                  {['1', '2', 'pi', 'inf'].map((bVal) => (
                    <button
                      key={bVal}
                      type="button"
                      onClick={() => setUpperBound(bVal)}
                      className="min-h-[28px] px-2 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {bVal}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {operation === 'limit' && (
            <div className="col-span-12 grid grid-cols-subgrid gap-y-2 pt-1">
              <div className="col-span-12 grid grid-cols-subgrid gap-2.5">
                <div className="col-span-6">
                  <label htmlFor="lim-approach" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Target ({vDisplay} →)
                  </label>
                  <input
                    id="lim-approach"
                    data-testid="calculus-approach-input"
                    type="text"
                    value={limitApproach}
                    onChange={(e) => setLimitApproach(e.target.value)}
                    placeholder="0, 2, pi/2, inf, -inf"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                  />
                </div>
                <div className="col-span-6">
                  <label htmlFor="lim-dir" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Direction
                  </label>
                  <select
                    id="lim-dir"
                    value={limitDirection}
                    onChange={(e) => setLimitDirection(e.target.value as 'both' | 'left' | 'right')}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold"
                  >
                    <option value="both">Two-Sided</option>
                    <option value="left">Left-Hand (⁻)</option>
                    <option value="right">Right-Hand (⁺)</option>
                  </select>
                </div>
              </div>
              {showSecondaryCalc && (
                <div className={`col-span-12 flex-wrap items-center gap-1 text-[11px] ${isMobile ? 'flex' : 'hidden md:flex'}`}>
                  <span className="text-slate-500 dark:text-slate-400 mr-1">{vDisplay} →</span>
                  {LIMIT_TARGET_CHIPS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      data-testid={`limit-target-${t}`}
                      onClick={() => setLimitApproach(t)}
                      className={`min-h-[28px] px-2 rounded-md font-mono font-semibold cursor-pointer ${
                        limitApproach.trim() === t
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {t === 'inf' ? '∞' : t === '-inf' ? '-∞' : t}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {operation === 'taylor' && (
            <div className="col-span-12 grid grid-cols-subgrid gap-2.5 pt-1">
              <div className="col-span-6">
                <label htmlFor="taylor-center" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Center ({vDisplay}₀ = c)
                </label>
                <input
                  id="taylor-center"
                  type="text"
                  value={taylorCenter}
                  onChange={(e) => setTaylorCenter(e.target.value)}
                  placeholder="0"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
              <div className="col-span-6">
                <label htmlFor="taylor-order" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Degree N
                </label>
                <select
                  id="taylor-order"
                  value={taylorOrder}
                  onChange={(e) => setTaylorOrder(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs font-semibold"
                >
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => (
                    <option key={d} value={d}>
                      Degree {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {operation === 'curve_analysis' && (
            <div className="col-span-12 grid grid-cols-subgrid gap-2.5 pt-1">
              <div className="col-span-6">
                <label htmlFor="ca-min" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Domain Min
                </label>
                <input
                  id="ca-min"
                  type="number"
                  value={rangeMin}
                  onChange={(e) => setRangeMin(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
              <div className="col-span-6">
                <label htmlFor="ca-max" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Domain Max
                </label>
                <input
                  id="ca-max"
                  type="number"
                  value={rangeMax}
                  onChange={(e) => setRangeMax(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
            </div>
          )}

          {operation === 'implicit_diff' && (
            <div className="col-span-12 grid grid-cols-subgrid gap-2.5 pt-1">
              <div className="col-span-6">
                <label htmlFor="imp-eval-x" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Point {vDisplay}₀ (opt.)
                </label>
                <input
                  id="imp-eval-x"
                  type="text"
                  value={evalAt}
                  onChange={(e) => setEvalAt(e.target.value)}
                  placeholder="e.g. 3"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
              <div className="col-span-6">
                <label htmlFor="imp-eval-y" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Point y₀ (opt.)
                </label>
                <input
                  id="imp-eval-y"
                  type="text"
                  value={evalY}
                  onChange={(e) => setEvalY(e.target.value)}
                  placeholder="e.g. 4"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
            </div>
          )}

          {operation === 'riemann_sum' && (
            <div className="col-span-12 grid grid-cols-subgrid gap-2.5 pt-1">
              <div className="col-span-6">
                <label htmlFor="riem-lower" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Lower (a)
                </label>
                <input
                  id="riem-lower"
                  type="text"
                  value={lowerBound}
                  onChange={(e) => setLowerBound(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
              <div className="col-span-6">
                <label htmlFor="riem-upper" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Upper (b)
                </label>
                <input
                  id="riem-upper"
                  type="text"
                  value={upperBound}
                  onChange={(e) => setUpperBound(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
              <div className="col-span-6">
                <label htmlFor="riem-n" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Partitions (n)
                </label>
                <input
                  id="riem-n"
                  type="number"
                  min={1}
                  max={200}
                  value={partitions}
                  onChange={(e) => setPartitions(Math.max(1, Number(e.target.value) || 6))}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
                />
              </div>
              <div className="col-span-6">
                <label htmlFor="riem-rule" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Quadrature Rule
                </label>
                <select
                  id="riem-rule"
                  value={riemannRule}
                  onChange={(e) =>
                    setRiemannRule(e.target.value as 'left' | 'right' | 'midpoint' | 'trapezoid' | 'simpson')
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold"
                >
                  <option value="left">Left Riemann</option>
                  <option value="right">Right Riemann</option>
                  <option value="midpoint">Midpoint</option>
                  <option value="trapezoid">Trapezoidal</option>
                  <option value="simpson">Simpson&apos;s 1/3</option>
                </select>
              </div>
            </div>
          )}

          {operation === 'series' && (
            <div className="col-span-12 pt-1">
              <label htmlFor="series-start" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Start Index ({vDisplay}₀)
              </label>
              <input
                id="series-start"
                type="number"
                min={0}
                value={seriesStart}
                onChange={(e) => setSeriesStart(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
              />
            </div>
          )}

          {/* Secondary UI: Presets & Calculator Launch (dynamically hidden on mobile unless expanded) */}
          {showSecondaryCalc && (
            <div className={`col-span-12 space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800 ${showMobileOptions ? 'block' : isMobile ? 'hidden' : 'hidden md:block'}`}>
              <div className="space-y-1">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Worked Examples</div>
                <div className="flex flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5">
                  {activePresets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => applyPreset(p, operation)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {onEvaluateExpression && effectiveExpr.trim() && !effectiveExpr.includes('=') && (
                <button
                  type="button"
                  onClick={() => onEvaluateExpression(effectiveExpr)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Evaluate in 1,000-Digit Calculator</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right Output & Step-by-Step Solution Stage */}
        <div className={isMobile ? 'space-y-2.5 min-w-0' : 'md:col-span-7 space-y-3 min-w-0'}>
          {solveOutcome.error && (
            <div
              role="alert"
              className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-200"
            >
              {solveOutcome.error}
            </div>
          )}

          {solveOutcome.data && (
            <div
              data-testid="calculus-output"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-3"
            >
              {/* Header & Graph CTA */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {OPERATIONS.find((o) => o.id === solveOutcome.data!.operation)?.label} Solution
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Method: <span className="font-semibold text-slate-700 dark:text-slate-200">{solveOutcome.data.methodBadge}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyResult}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="calculus-export-latex-btn"
                    onClick={handleExportLatex}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copiedLatex ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <FileCode2 className="w-3.5 h-3.5" />}
                    <span>{copiedLatex ? 'Exported LaTeX' : 'Export to LaTeX'}</span>
                  </button>
                  {onPlotSolverPayload && solveOutcome.data.graphPayload && (
                    <button
                      type="button"
                      data-testid="calculus-show-graph-btn"
                      onClick={() => onPlotSolverPayload(solveOutcome.data!.graphPayload!)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Solve &amp; Show in Graph</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Final Answer Display */}
              <div
                data-testid="calculus-final-result"
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 overflow-x-auto"
              >
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Solution
                </div>
                <div className="text-base md:text-lg text-sky-700 dark:text-sky-400">
                  <MathTex
                    latex={
                      solveOutcome.data.operation === 'curve_analysis'
                        ? `${solveOutcome.data.problemLatex} \\implies ${solveOutcome.data.resultLatex}`
                        : `${solveOutcome.data.problemLatex} = ${solveOutcome.data.resultLatex}`
                    }
                    displayMode
                  />
                </div>
                <div className="text-xs font-mono text-slate-600 dark:text-slate-400 break-all tabular-nums">
                  {solveOutcome.data.resultText}
                </div>
              </div>

              {/* Key Computed Values Grid (compact on mobile, 3-col on desktop) */}
              {solveOutcome.data.highlights.length > 0 && showSecondaryCalc && (
                <div className={`grid ${isMobile ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-3'} gap-2 text-xs font-mono tabular-nums`}>
                  {solveOutcome.data.highlights.map((h) => (
                    <div
                      key={h.label}
                      className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <div className="font-sans text-slate-500 dark:text-slate-400">{h.label}</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">
                        {h.value}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Embedded Interactive Solver Graph (collapsible to save scroll height) */}
              {solveOutcome.data.graphPayload && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Interactive Graph
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowGraph((g) => !g)}
                      className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      {showGraph ? 'Hide Graph' : 'Show Graph'}
                    </button>
                  </div>
                  {showGraph && (
                    <SolverGraphPanel
                      payload={solveOutcome.data.graphPayload}
                      isDark={isDark}
                      angleMode={angleMode}
                      onOpenInGrapher={onPlotSolverPayload}
                    />
                  )}
                </div>
              )}

              {/* Expandable Step-by-Step Solving Methods */}
              <div data-testid="calculus-steps-list" className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Step-by-Step Solving Methods ({solveOutcome.data.steps.length})
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setExpandAllToken((t) => ({ expanded: true, version: t.version + 1 }))}
                      className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Expand Sub-steps
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandAllToken((t) => ({ expanded: false, version: t.version + 1 }))}
                      className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Collapse Sub-steps
                    </button>
                  </div>
                </div>

                {solveOutcome.data.steps.map((st, idx) => (
                  <StepCard
                    key={`${solveOutcome.data!.operation}_${idx}_${st.title}`}
                    step={st}
                    indexLabel={String(idx + 1)}
                    expandAllToken={expandAllToken}
                    defaultExpanded={false}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
