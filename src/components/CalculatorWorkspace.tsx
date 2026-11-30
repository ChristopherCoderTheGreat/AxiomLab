import { BookmarkPlus, Check, Copy, Delete, FileCode2, Play, RotateCcw, SlidersHorizontal, Square, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFormatMode } from '../context/LayoutModeContext';
import { astToLatex, astToText, collectVariables, parseExpression } from '../engines/parser/Parser';
import { nodeToRational, simplifyAst } from '../engines/symbolic/Simplify';
import { isValidVariableName, parseVariableAssignment, resolveTrackedVariables } from '../engines/variables/VariableStore';
import { parseCalculusShorthand } from '../solvers/CalculusSolver';
import { AngleMode, DualEngineResponse, NotationMode } from '../types/math';
import { mathWorkerPool } from '../workers/WorkerClient';
import { MathTex } from './MathTex';

interface CalculatorWorkspaceProps {
  expression: string;
  onChangeExpression: (val: string) => void;
  angleMode: AngleMode;
  onChangeAngleMode: (mode: AngleMode) => void;
  precisionDigits: number;
  onChangePrecisionDigits: (digits: number) => void;
  trackedVariables?: Array<{ name: string; expression: string; updatedAt: number }>;
  onUpsertVariable?: (name: string, expression: string) => void;
  onRecordHistory: (entry: {
    input: string;
    inputLatex: string;
    resultPreview: string;
    symbolicLatex?: string;
    precisionDigits: number;
    source: 'keypad' | 'handwriting' | 'solver';
  }) => void;
  onPlotExpression: (expr: string) => void;
  onOpenInCalculus?: (expr: string, variable?: string) => void;
  autoEvaluateToken?: number;
}

const PRECISION_PRESETS = [15, 50, 100, 250, 500, 1000];

const KEYPAD_ROWS: Array<Array<{ label: string; insert: string; kind?: 'op' | 'fn' | 'const' | 'num' }>> = [
  [
    { label: '¹⁰⁰√', insert: '¹⁰⁰√(', kind: 'fn' },
    { label: 'ⁿ√', insert: 'root(', kind: 'fn' },
    { label: '∛', insert: '∛(', kind: 'fn' },
    { label: 'i', insert: 'i', kind: 'const' },
    { label: ',', insert: ',', kind: 'op' },
    { label: 'nCr', insert: 'nCr(', kind: 'fn' },
  ],
  [
    { label: 'sin', insert: 'sin(', kind: 'fn' },
    { label: 'cos', insert: 'cos(', kind: 'fn' },
    { label: 'tan', insert: 'tan(', kind: 'fn' },
    { label: 'ln', insert: 'ln(', kind: 'fn' },
    { label: 'log', insert: 'log10(', kind: 'fn' },
    { label: 'eˣ', insert: 'exp(', kind: 'fn' },
  ],
  [
    { label: '√', insert: 'sqrt(', kind: 'fn' },
    { label: 'x²', insert: '^2', kind: 'op' },
    { label: 'xʸ', insert: '^', kind: 'op' },
    { label: '(', insert: '(', kind: 'op' },
    { label: ')', insert: ')', kind: 'op' },
    { label: 'n!', insert: '!', kind: 'op' },
  ],
  [
    { label: 'π', insert: 'pi', kind: 'const' },
    { label: '7', insert: '7', kind: 'num' },
    { label: '8', insert: '8', kind: 'num' },
    { label: '9', insert: '9', kind: 'num' },
    { label: '÷', insert: '/', kind: 'op' },
    { label: 'Γ', insert: 'gamma(', kind: 'fn' },
  ],
  [
    { label: 'e', insert: 'e', kind: 'const' },
    { label: '4', insert: '4', kind: 'num' },
    { label: '5', insert: '5', kind: 'num' },
    { label: '6', insert: '6', kind: 'num' },
    { label: '×', insert: '*', kind: 'op' },
    { label: 'φ', insert: 'phi', kind: 'const' },
  ],
  [
    { label: 'x', insert: 'x', kind: 'const' },
    { label: '1', insert: '1', kind: 'num' },
    { label: '2', insert: '2', kind: 'num' },
    { label: '3', insert: '3', kind: 'num' },
    { label: '−', insert: '-', kind: 'op' },
    { label: '=', insert: '=', kind: 'op' },
  ],
  [
    { label: 'k_B', insert: 'k_B', kind: 'const' },
    { label: '0', insert: '0', kind: 'num' },
    { label: '.', insert: '.', kind: 'num' },
    { label: '10ˣ', insert: '*10^', kind: 'op' },
    { label: '+', insert: '+', kind: 'op' },
    { label: 'abs', insert: 'abs(', kind: 'fn' },
  ],
];

const QUICK_EXAMPLES = [
  { label: '¹⁰⁰√(2^100)', expr: '¹⁰⁰√(2^100)' },
  { label: '¹⁰⁰√1000', expr: '¹⁰⁰√1000' },
  { label: '¹⁰⁰√(-16)', expr: '¹⁰⁰√(-16)' },
  { label: '√72 + √8', expr: 'sqrt(72) + sqrt(8)' },
  { label: '1/(1 + √2)', expr: '1/(1 + sqrt(2))' },
  { label: '84/126', expr: '84/126' },
  { label: 'sin(π/6) + √2', expr: 'sin(pi/6) + sqrt(2)' },
  { label: 'cos(x) = x', expr: 'cos(x) = x' },
  { label: '2^100', expr: '2^100' },
  { label: 'π (Chudnovsky)', expr: 'pi' },
  { label: 'x^3 - 6x^2 + 11x - 6 = 0', expr: 'x^3 - 6*x^2 + 11*x - 6 = 0' },
  { label: 'h*c/(k_B*300)', expr: 'h*c/(k_B*300)' },
];

export function CalculatorWorkspace({
  expression,
  onChangeExpression,
  angleMode,
  onChangeAngleMode,
  precisionDigits,
  onChangePrecisionDigits,
  trackedVariables = [],
  onUpsertVariable,
  onRecordHistory,
  onPlotExpression,
  onOpenInCalculus,
  autoEvaluateToken = 0,
}: CalculatorWorkspaceProps) {
  const { isMobile } = useFormatMode();
  const [response, setResponse] = useState<DualEngineResponse | null>(null);
  const [isComputing, setIsComputing] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [groupDigits, setGroupDigits] = useState(true);
  const [notationMode, setNotationMode] = useState<NotationMode>('auto');
  const [copied, setCopied] = useState(false);
  const [exportedLatex, setExportedLatex] = useState(false);
  const [saveVarOpen, setSaveVarOpen] = useState(false);
  const [saveVarName, setSaveVarName] = useState('v1');
  const [varBanner, setVarBanner] = useState<string | null>(null);
  const [solveMin, setSolveMin] = useState(-10);
  const [solveMax, setSolveMax] = useState(10);
  const [casTab, setCasTab] = useState<'simplified' | 'derivative' | 'integral' | 'taylor'>('simplified');
  const [showCasSteps, setShowCasSteps] = useState(false);
  const [showMobileExtras, setShowMobileExtras] = useState(false);
  const activeJobId = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const trackedVarRecord = useMemo(() => {
    const rec: Record<string, string> = {};
    for (const v of trackedVariables) {
      rec[v.name] = v.expression;
    }
    return rec;
  }, [trackedVariables]);

  const resolvedTracked = useMemo(
    () => resolveTrackedVariables(trackedVariables, angleMode, Math.min(precisionDigits, 40)),
    [trackedVariables, angleMode, precisionDigits],
  );

  const livePreview = useMemo(() => {
    const trimmed = expression.trim();
    if (!trimmed) return { latex: '', autoSimplifiedLatex: '', calcVar: null as string | null, isCalcCmd: false };
    const shorthand = parseCalculusShorthand(trimmed);
    if (shorthand) {
      return { latex: '', autoSimplifiedLatex: '', calcVar: shorthand.variable, isCalcCmd: true };
    }
    try {
      const parsed = parseExpression(trimmed);
      const latex = astToLatex(parsed);
      const simplified = simplifyAst(parsed);
      const changed = astToText(simplified) !== astToText(parsed);
      const syms = Array.from(collectVariables(parsed)).filter((s) => !(s in trackedVarRecord));
      const calcVar = syms.length === 1 && !trimmed.includes('=') ? syms[0] : null;
      return {
        latex,
        autoSimplifiedLatex: changed ? astToLatex(simplified) : '',
        calcVar,
        isCalcCmd: false,
      };
    } catch {
      return { latex: '', autoSimplifiedLatex: '', calcVar: null as string | null, isCalcCmd: false };
    }
  }, [expression, trackedVarRecord]);

  const previewLatex = livePreview.latex;

  const runEvaluation = async (exprOverride?: string) => {
    const rawTarget = (exprOverride ?? expression).trim();
    if (!rawTarget) return;

    const assign = parseVariableAssignment(rawTarget, { allowBareEquals: false });
    let targetExpr = rawTarget;
    let savedVarName: string | null = null;
    if (assign && onUpsertVariable) {
      onUpsertVariable(assign.name, assign.expression);
      targetExpr = assign.expression;
      savedVarName = assign.name;
      setVarBanner(`Tracked variable ${assign.name} := ${assign.expression}`);
    } else {
      setVarBanner(null);
    }

    if (activeJobId.current) {
      mathWorkerPool.cancel(activeJobId.current);
    }

    const jobId = mathWorkerPool.nextId();
    activeJobId.current = jobId;
    setIsComputing(true);
    setProgressMsg('Running Engine A (BigDec) & Engine B (Symbolic CAS)...');

    try {
      const nextVars = savedVarName
        ? { ...trackedVarRecord, [savedVarName]: targetExpr }
        : trackedVarRecord;

      const res = await mathWorkerPool.evaluateDual(
        targetExpr,
        precisionDigits,
        angleMode,
        { min: solveMin, max: solveMax },
        (p, stage) => {
          setProgressMsg(`${stage} (${Math.round(p * 100)}%)`);
        },
        jobId,
        nextVars,
      );
      if (activeJobId.current !== jobId) return;
      setResponse(res);
      const preview =
        res.bigDec?.formatted ??
        res.bruteForce?.roots.map((r) => r.x).join(', ') ??
        res.symbolic?.simplifiedText ??
        res.error ??
        '';
      if (preview && !res.error) {
        onRecordHistory({
          input: rawTarget,
          inputLatex: savedVarName ? `${savedVarName} := ${res.inputLatex}` : res.inputLatex,
          resultPreview: preview.slice(0, 80),
          symbolicLatex: res.symbolic?.simplifiedLatex,
          precisionDigits,
          source: 'keypad',
        });
      }
    } catch (err) {
      setResponse({
        id: jobId,
        input: targetExpr,
        inputLatex: targetExpr,
        isEquation: targetExpr.includes('='),
        angleMode,
        precisionDigits,
        bigDec: null,
        symbolic: null,
        verification: {
          status: 'numeric_only',
          agreementDigits: 0,
          maxErrorBound: 'N/A',
          summary: err instanceof Error ? err.message : 'Computation failed',
        },
        bruteForce: null,
        error: err instanceof Error ? err.message : 'Computation failed',
      });
    } finally {
      if (activeJobId.current === jobId) {
        activeJobId.current = null;
        setIsComputing(false);
        setProgressMsg('');
      }
    }
  };

  useEffect(() => {
    runEvaluation(expression);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoEvaluateToken]);

  const handleInsert = (token: string) => {
    const el = inputRef.current;
    if (!el) {
      onChangeExpression(expression + token);
      return;
    }
    const start = el.selectionStart ?? expression.length;
    const end = el.selectionEnd ?? expression.length;
    const next = expression.slice(0, start) + token + expression.slice(end);
    onChangeExpression(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleBackspace = () => {
    const el = inputRef.current;
    if (!el) {
      onChangeExpression(expression.slice(0, -1));
      return;
    }
    const start = el.selectionStart ?? expression.length;
    const end = el.selectionEnd ?? expression.length;
    if (start !== end) {
      const next = expression.slice(0, start) + expression.slice(end);
      onChangeExpression(next);
      requestAnimationFrame(() => el.setSelectionRange(start, start));
    } else if (start > 0) {
      const next = expression.slice(0, start - 1) + expression.slice(start);
      onChangeExpression(next);
      requestAnimationFrame(() => el.setSelectionRange(start - 1, start - 1));
    }
  };

  const handleCopyFullPrecision = async () => {
    const txt = response?.bigDec?.fullDigits;
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted sandbox
    }
  };

  const handleExportLatex = async () => {
    if (!response || response.error) return;
    let formalLatex = '';
    if (response.isEquation && response.bruteForce) {
      const roots = response.bruteForce.roots;
      formalLatex =
        roots.length > 0
          ? `${response.inputLatex} \\implies ${roots.map((r, i) => `x_{${i + 1}} \\approx ${r.x}`).join(',\\; ')}`
          : response.inputLatex;
    } else if (response.symbolic && casTab !== 'simplified') {
      if (casTab === 'derivative') {
        formalLatex = `\\frac{d}{dx}\\left[${response.inputLatex}\\right] = ${response.symbolic.derivativeLatex ?? response.symbolic.simplifiedLatex}`;
      } else if (casTab === 'integral') {
        formalLatex = `\\int \\left(${response.inputLatex}\\right)\\,dx = ${response.symbolic.integralLatex ?? response.symbolic.simplifiedLatex}`;
      } else {
        formalLatex = `T_{5}\\left(${response.inputLatex}\\right) = ${response.symbolic.taylorLatex ?? response.symbolic.simplifiedLatex}`;
      }
    } else {
      const symL = response.symbolic?.simplifiedLatex;
      const numVal =
        notationMode === 'scientific' && response.bigDec?.scientificLatex
          ? response.bigDec.scientificLatex
          : response.bigDec?.formatted;
      if (symL && numVal && symL !== numVal && symL !== response.inputLatex && !symL.includes('\\text')) {
        formalLatex = `${response.inputLatex} = ${symL} \\approx ${numVal}`;
      } else if (numVal) {
        formalLatex = `${response.inputLatex} = ${numVal}`;
      } else if (symL) {
        formalLatex = `${response.inputLatex} = ${symL}`;
      } else {
        formalLatex = response.inputLatex;
      }
    }
    try {
      await navigator.clipboard.writeText(formalLatex);
      setExportedLatex(true);
      setTimeout(() => setExportedLatex(false), 1800);
    } catch {
      // Clipboard blocked in sandbox
    }
  };

  const handleSaveAsVariable = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpsertVariable || !response) return;
    const clean = saveVarName.trim();
    if (!isValidVariableName(clean)) {
      setVarBanner('Invalid variable name (use letters/digits starting with a letter, excluding reserved constants).');
      return;
    }
    const targetExpr = response.input;
    onUpsertVariable(clean, targetExpr);
    setSaveVarOpen(false);
    setVarBanner(`Saved ${clean} := ${targetExpr}`);
  };

  const showSecondaryOnCurrentViewport = !isMobile || showMobileExtras;

  return (
    <section
      aria-label="Scientific and Arbitrary Precision Calculator"
      className={isMobile ? 'px-3 py-2' : 'max-w-7xl mx-auto px-6 py-3.5'}
    >
      <div className={isMobile ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 md:grid-cols-12 gap-4 items-start'}>
        {/* Left Column: Input + Core Action Subgrid + Touch Keypad */}
        <div className={isMobile ? 'grid grid-cols-6 gap-2.5 min-w-0' : 'md:col-span-5 grid grid-cols-6 gap-3 min-w-0'}>
          <div className="col-span-6 grid grid-cols-subgrid gap-y-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3">
            {/* Toolbar: Angle Mode & Precision Selector (flex-wrap priority ordering) */}
            <div className="col-span-6 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg order-1" role="group" aria-label="Angle unit">
                {(['rad', 'deg', 'grad'] as AngleMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeAngleMode(mode)}
                    className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold uppercase rounded-md transition-colors cursor-pointer ${
                      angleMode === mode
                        ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 order-2">
                <SlidersHorizontal className="w-3.5 h-3.5 max-md:hidden" aria-hidden="true" />
                <label htmlFor="precision-select" className={`font-medium ${isMobile ? 'sr-only' : 'max-md:sr-only'}`}>
                  Precision:
                </label>
                <select
                  id="precision-select"
                  value={precisionDigits}
                  onChange={(e) => onChangePrecisionDigits(Number(e.target.value))}
                  className="min-h-[36px] px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono text-xs font-semibold border border-slate-200 dark:border-slate-700"
                >
                  {PRECISION_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {p}d
                    </option>
                  ))}
                  {!PRECISION_PRESETS.includes(precisionDigits) && (
                    <option value={precisionDigits}>{precisionDigits}d</option>
                  )}
                </select>
                {isMobile && (
                  <button
                    type="button"
                    data-testid="calc-mobile-extras-toggle"
                    aria-expanded={showMobileExtras}
                    onClick={() => setShowMobileExtras((s) => !s)}
                    className={`min-h-[36px] px-2 py-1 rounded-md text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                      showMobileExtras
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {showMobileExtras ? 'Less' : 'Vars & More'}
                  </button>
                )}
              </div>
            </div>

            {/* Core Expression Input (always prioritized) */}
            <div className="col-span-6">
              <label htmlFor="calc-expr-input" className="sr-only">
                Mathematical expression or equation
              </label>
              <div className="relative flex items-center gap-2">
                <input
                  id="calc-expr-input"
                  ref={inputRef}
                  type="text"
                  value={expression}
                  onChange={(e) => onChangeExpression(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      runEvaluation();
                    }
                  }}
                  placeholder="Enter expression, e.g. sin(pi/6) + sqrt(2) or cos(x) = x"
                  className="w-full min-h-[46px] px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm md:text-base text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              {/* Compact Live KaTeX Preview + Auto Radical/Fraction Simplifier */}
              {(previewLatex || expression.trim()) && (
                <div className="mt-1.5 min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-2 overflow-x-auto">
                  <div className="text-sm text-slate-800 dark:text-slate-200 flex items-center gap-2 flex-wrap">
                    {previewLatex ? (
                      <MathTex latex={previewLatex} />
                    ) : (
                      <span className="text-xs text-slate-400">Live KaTeX math preview</span>
                    )}
                    {livePreview.autoSimplifiedLatex && (
                      <span
                        data-testid="live-auto-simplified"
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-xs font-medium"
                      >
                        <span className="font-sans text-[10px] uppercase tracking-wider opacity-80">Simplified</span>
                        <MathTex latex={`= ${livePreview.autoSimplifiedLatex}`} />
                      </span>
                    )}
                  </div>
                  {expression.trim() && (
                    <div className="flex items-center gap-1 shrink-0">
                      {onOpenInCalculus && (livePreview.isCalcCmd || livePreview.calcVar) && (
                        <button
                          type="button"
                          onClick={() => onOpenInCalculus(expression, livePreview.calcVar ?? undefined)}
                          className="min-h-[32px] px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-md whitespace-nowrap cursor-pointer"
                        >
                          Calculus
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onPlotExpression(expression)}
                        className="min-h-[32px] px-2 py-1 text-xs font-medium text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-md flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Plot</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Secondary UI: Tracked Variable Quick-Insert Bar (dynamically hidden on mobile unless expanded) */}
              {trackedVariables.length > 0 && showSecondaryOnCurrentViewport && (
                <div
                  data-testid="calc-vars-bar"
                  className={`mt-2 flex-wrap items-center gap-1.5 text-xs ${
                    isMobile
                      ? (showMobileExtras ? 'flex' : 'hidden')
                      : 'hidden md:flex'
                  }`}
                >
                  <span className="text-slate-500 dark:text-slate-400 font-medium">Vars:</span>
                  {trackedVariables.map((tv) => {
                    const info = resolvedTracked.resolved[tv.name];
                    return (
                      <button
                        key={tv.name}
                        type="button"
                        onClick={() => handleInsert(tv.name)}
                        title={`${tv.name} := ${tv.expression}`}
                        className="min-h-[28px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-mono text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {tv.name}={info?.numericValue ? info.numericValue.slice(0, 10) : tv.expression}
                      </button>
                    );
                  })}
                </div>
              )}

              {varBanner && (
                <div className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-mono text-emerald-800 dark:text-emerald-200">
                  {varBanner}
                </div>
              )}
            </div>

            {/* Secondary UI: Precision Slider (15..1000) — hidden on mobile to avoid vertical scroll bloat */}
            {showSecondaryOnCurrentViewport && (
              <div className={`col-span-6 space-y-0.5 ${isMobile ? (showMobileExtras ? 'block' : 'hidden') : 'hidden md:block'}`}>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Arbitrary Precision Target</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                    {precisionDigits} digits
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Arbitrary precision digits"
                  min={15}
                  max={1000}
                  step={5}
                  value={precisionDigits}
                  onChange={(e) => onChangePrecisionDigits(Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </div>
            )}

            {/* Primary Action Row aligned to 6-column subgrid */}
            <div className="col-span-6 grid grid-cols-subgrid gap-1.5 items-center">
              {isComputing ? (
                <button
                  type="button"
                  onClick={() => activeJobId.current && mathWorkerPool.cancel(activeJobId.current)}
                  className="col-span-4 min-h-[44px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs md:text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Square className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Cancel</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => runEvaluation()}
                  className="col-span-4 min-h-[44px] px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs md:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{isMobile ? 'Evaluate' : 'Evaluate Dual-Engine'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleBackspace}
                aria-label="Backspace"
                className="col-span-1 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
              >
                <Delete className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onChangeExpression('')}
                aria-label="Clear expression"
                className="col-span-1 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile-mode compact live answer banner above the keypad */}
            {isMobile && (isComputing || response) && (
              <div
                data-testid="mobile-calc-banner"
                className="col-span-6 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {isComputing
                      ? 'Computing...'
                      : response?.error
                        ? 'Error'
                        : response?.verification.status === 'verified'
                          ? '✓ Verified Output'
                          : 'Result Preview'}
                  </div>
                  <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate tabular-nums">
                    {isComputing
                      ? progressMsg || 'Evaluating...'
                      : response?.error
                        ? response.error
                        : response?.bigDec
                          ? response.bigDec.formatted
                          : response?.bruteForce?.roots.length
                            ? response.bruteForce.roots.map((r) => `x ≈ ${r.x}`).join(', ')
                            : response?.symbolic?.simplifiedText ?? '—'}
                  </div>
                </div>
                {!isComputing && response && (
                  <a
                    href="#calc-results"
                    className="shrink-0 min-h-[36px] px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 text-xs font-semibold flex items-center"
                  >
                    Steps ↓
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Touch-Friendly Scientific Keypad sharing 6-column subgrid */}
          <div className="col-span-6 grid grid-cols-subgrid bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2.5">
            <div className="col-span-6 grid grid-cols-subgrid gap-1">
              {KEYPAD_ROWS.flat().map((k, idx) => {
                const style =
                  k.kind === 'num'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold hover:bg-slate-200 dark:hover:bg-slate-700'
                    : k.kind === 'const'
                      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 font-medium hover:bg-sky-100 dark:hover:bg-sky-900/60'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-100 dark:hover:bg-slate-800';
                return (
                  <button
                    key={`${k.label}_${idx}`}
                    type="button"
                    onClick={() => handleInsert(k.insert)}
                    className={`${isMobile ? 'min-h-[44px]' : 'min-h-[40px]'} rounded-xl text-xs md:text-sm font-mono transition-colors flex items-center justify-center cursor-pointer ${style}`}
                  >
                    {k.label}
                  </button>
                );
              })}
            </div>

            {/* Secondary UI: Quick Example Expressions (dynamically hidden on mobile unless expanded) */}
            {showSecondaryOnCurrentViewport && (
              <div
                className={`col-span-6 mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex-nowrap overflow-x-auto precision-scroll gap-1.5 pb-0.5 ${
                  isMobile ? (showMobileExtras ? 'flex' : 'hidden') : 'hidden md:flex'
                }`}
              >
                {QUICK_EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      onChangeExpression(ex.expr);
                      runEvaluation(ex.expr);
                    }}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Dual-Engine Output, Symbolic CAS & Brute-Force Solver */}
        <div id="calc-results" className={isMobile ? 'space-y-2.5 min-w-0' : 'md:col-span-7 space-y-3 min-w-0'}>
          {isComputing && (
            <div className="bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-2xl p-4 text-sm text-sky-800 dark:text-sky-300 font-medium">
              {progressMsg || 'Evaluating in background Web Worker...'}
            </div>
          )}

          {response?.error && (
            <div role="alert" className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-4 text-sm text-rose-800 dark:text-rose-200">
              <strong className="font-semibold">Evaluation Error:</strong> {response.error}
            </div>
          )}

          {response && !response.error && (
            <>
              {response.bareRootNotice && (
                <div
                  data-testid="bare-root-notice"
                  className="bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-2xl px-4 py-3 text-xs font-medium text-amber-900 dark:text-amber-200"
                >
                  {response.bareRootNotice}
                </div>
              )}

              {/* Cross-Verification Banner */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Dual-Engine Cross-Verification
                    </h2>
                    <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                      {response.verification.summary}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                      {response.verification.status === 'verified' ? '✓ Verified' : response.verification.status.replace('_', ' ')} · Bound {response.verification.maxErrorBound}
                    </span>
                    <button
                      type="button"
                      data-testid="calculator-export-latex-btn"
                      onClick={handleExportLatex}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {exportedLatex ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <FileCode2 className="w-3.5 h-3.5" />}
                      <span>{exportedLatex ? 'Exported LaTeX' : 'Export to LaTeX'}</span>
                    </button>
                    {onUpsertVariable && !response.isEquation && (
                      <button
                        type="button"
                        data-testid="calculator-save-var-btn"
                        onClick={() => setSaveVarOpen((o) => !o)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Save Var</span>
                      </button>
                    )}
                  </div>
                </div>

                {saveVarOpen && onUpsertVariable && (
                  <form onSubmit={handleSaveAsVariable} className="pt-3 flex flex-wrap items-center gap-2">
                    <label htmlFor="calc-save-var-name" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Store expression as:
                    </label>
                    <input
                      id="calc-save-var-name"
                      type="text"
                      value={saveVarName}
                      onChange={(e) => setSaveVarName(e.target.value)}
                      className="w-24 min-h-[34px] px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
                    />
                    <button
                      type="submit"
                      className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Save
                    </button>
                  </form>
                )}

                {/* Engine A: 1,000-Digit BigDec Numeric Output */}
                {response.bigDec && (
                  <div className="pt-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Engine A (BigDec Fixed-Point) · {response.bigDec.precisionDigits} digits · {response.bigDec.elapsedMs.toFixed(1)} ms
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="Numeric notation mode">
                          {(
                            [
                              { id: 'auto', label: 'Auto' },
                              { id: 'scientific', label: 'Sci' },
                              { id: 'engineering', label: 'Eng' },
                              { id: 'standard', label: 'Std' },
                            ] as const
                          ).map((nm) => (
                            <button
                              key={nm.id}
                              type="button"
                              onClick={() => setNotationMode(nm.id)}
                              className={`min-h-[32px] px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                notationMode === nm.id
                                  ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {nm.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setGroupDigits((g) => !g)}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          {groupDigits ? 'Ungroup' : 'Group Digits'}
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyFullPrecision}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer"
                        >
                          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copied ? 'Copied' : 'Copy Full'}</span>
                        </button>
                      </div>
                    </div>

                    <div
                      data-testid="bigdec-result"
                      className="max-h-40 overflow-y-auto precision-scroll rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 font-mono text-sm md:text-base text-slate-900 dark:text-slate-100 break-all leading-relaxed tabular-nums select-all"
                    >
                      {notationMode === 'scientific'
                        ? (groupDigits
                            ? response.bigDec.scientificGrouped ?? response.bigDec.scientificFormatted ?? response.bigDec.grouped
                            : response.bigDec.scientificFormatted ?? response.bigDec.formatted)
                        : notationMode === 'engineering'
                          ? (response.bigDec.engineeringFormatted ?? response.bigDec.formatted)
                          : notationMode === 'standard'
                            ? (groupDigits
                                ? response.bigDec.standardGrouped ?? response.bigDec.grouped
                                : response.bigDec.standardFormatted ?? response.bigDec.formatted)
                            : (groupDigits ? response.bigDec.grouped : response.bigDec.formatted)}
                    </div>

                    {/* Scientific Notation & Exact Fraction quick bar (hidden on mobile unless expanded) */}
                    {(response.bigDec.scientificLatex || response.symbolic?.simplifiedAst) && showSecondaryOnCurrentViewport && (
                      <div className={`flex-wrap items-center gap-2 text-xs ${isMobile ? (showMobileExtras ? 'flex' : 'hidden') : 'hidden md:flex'}`}>
                        {response.bigDec.scientificLatex && (
                          <div
                            data-testid="calc-sci-badge"
                            className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-300 max-w-full overflow-x-auto"
                          >
                            <span className="font-semibold text-slate-500 dark:text-slate-400 shrink-0">Sci:</span>
                            <span className="truncate max-w-[260px]">
                              <MathTex latex={response.bigDec.scientificLatex} />
                            </span>
                            {response.bigDec.scientificE && (
                              <span className="font-mono text-[11px] text-slate-500 shrink-0">({response.bigDec.scientificE})</span>
                            )}
                          </div>
                        )}
                        {(() => {
                          const rat = response.symbolic?.simplifiedAst ? nodeToRational(response.symbolic.simplifiedAst) : null;
                          if (!rat || rat.den === 1n) return null;
                          const absN = rat.num < 0n ? -rat.num : rat.num;
                          const mixed =
                            absN > rat.den
                              ? `${rat.num < 0n ? '-' : ''}${absN / rat.den} ${absN % rat.den}/${rat.den}`
                              : null;
                          return (
                            <div
                              data-testid="calc-fraction-badge"
                              className="px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 flex items-center gap-2 text-sky-900 dark:text-sky-200"
                            >
                              <span className="font-semibold shrink-0">Fraction:</span>
                              <MathTex latex={response.symbolic!.simplifiedLatex} />
                              {mixed && <span className="font-mono text-[11px] opacity-80">(mixed: {mixed})</span>}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {response.bigDec.complex && (
                      <div
                        data-testid="complex-root-panel"
                        className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                            {response.bigDec.complex.rootKind === 'real_and_complex'
                              ? 'Real Root + Complex Principal Branch (a + bi)'
                              : 'Imaginary / Complex Root (a + bi)'}
                          </span>
                          {response.bigDec.complex.verificationPowered && (
                            <span className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                              (root)ⁿ ≈ {response.bigDec.complex.verificationPowered}
                            </span>
                          )}
                        </div>

                        <div className={`grid grid-cols-1 ${isMobile ? '' : 'md:grid-cols-2'} gap-2 font-mono tabular-nums text-slate-800 dark:text-slate-200`}>
                          <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 break-all">
                            <div className="text-[11px] font-sans font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                              {response.bigDec.complex.rootKind === 'real_and_complex' ? 'Principal Complex Branch' : 'Rectangular (a + bi)'}
                            </div>
                            {groupDigits ? response.bigDec.complex.rectangularGrouped : response.bigDec.complex.rectangularFormatted}
                          </div>
                          <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 break-all">
                            <div className="text-[11px] font-sans font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                              Polar Form (r ∠ θ)
                            </div>
                            r = {response.bigDec.complex.polarMagnitude} · θ = {response.bigDec.complex.polarAngleDeg}° ({response.bigDec.complex.polarAngleRad} rad)
                          </div>
                        </div>

                        {response.bigDec.complex.sampleCircleRoots && response.bigDec.complex.sampleCircleRoots.length > 0 && (
                          <div className="pt-1 space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                            <div className="font-sans font-semibold text-slate-600 dark:text-slate-300">
                              Complex Circle Roots ({response.bigDec.complex.totalRootCount} total, Δθ = {response.bigDec.complex.angularStepDeg}°):
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                              {response.bigDec.complex.sampleCircleRoots.map((cr) => (
                                <div key={cr.k} className="truncate">
                                  k={cr.k} ({cr.angleDeg}°): {cr.formatted}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Engine B: Symbolic CAS */}
              {response.symbolic && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Engine B · Symbolic CAS
                    </h2>
                    <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'simplified', label: 'Simplified' },
                          { id: 'derivative', label: 'd/dx' },
                          { id: 'integral', label: '∫ dx' },
                          { id: 'taylor', label: 'Taylor' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setCasTab(t.id)}
                          className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                            casTab === t.id
                              ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div data-testid="symbolic-result" className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto">
                    {casTab === 'simplified' && (
                      <div className="space-y-1.5">
                        <div className="text-lg text-slate-900 dark:text-slate-100">
                          <MathTex latex={response.symbolic.simplifiedLatex} displayMode />
                        </div>
                        {response.symbolic.factoredLatex &&
                          response.symbolic.factoredLatex !== response.symbolic.simplifiedLatex && (
                            <div className="text-xs text-slate-600 dark:text-slate-400 pt-1.5 border-t border-slate-200 dark:border-slate-800">
                              Factored: <MathTex latex={response.symbolic.factoredLatex} />
                            </div>
                          )}
                      </div>
                    )}
                    {casTab === 'derivative' && (
                      <MathTex latex={response.symbolic.derivativeLatex ?? response.symbolic.simplifiedLatex} displayMode />
                    )}
                    {casTab === 'integral' && (
                      <MathTex latex={response.symbolic.integralLatex ?? '\\text{Symbolic antiderivative unavailable}'} displayMode />
                    )}
                    {casTab === 'taylor' && (
                      <MathTex latex={response.symbolic.taylorLatex ?? response.symbolic.simplifiedLatex} displayMode />
                    )}
                  </div>

                  {response.symbolic.steps.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowCasSteps((s) => !s)}
                        className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        {showCasSteps ? 'Hide' : 'Show'} simplification steps ({response.symbolic.steps.length})
                      </button>
                      {showCasSteps && (
                        <ul className="mt-1.5 space-y-1 text-xs font-mono text-slate-600 dark:text-slate-400">
                          {response.symbolic.steps.map((st, idx) => (
                            <li key={idx}>• {st}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Engine C: Brute-Force & High-Precision Numerical Solver */}
              {response.bruteForce && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Engine C · Adaptive Brute-Force Numerical Solver
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Scanned {response.bruteForce.scannedIntervals.toLocaleString()} intervals in {response.bruteForce.elapsedMs.toFixed(1)} ms
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <label htmlFor="bf-min" className="text-slate-500">Bounds:</label>
                      <input
                        id="bf-min"
                        type="number"
                        value={solveMin}
                        onChange={(e) => setSolveMin(Number(e.target.value))}
                        className="w-16 min-h-[36px] px-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-xs text-center"
                      />
                      <span className="text-slate-400">to</span>
                      <input
                        aria-label="Upper bound"
                        type="number"
                        value={solveMax}
                        onChange={(e) => setSolveMax(Number(e.target.value))}
                        className="w-16 min-h-[36px] px-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-xs text-center"
                      />
                      <button
                        type="button"
                        onClick={() => runEvaluation()}
                        className="min-h-[36px] px-2.5 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        Rescan
                      </button>
                    </div>
                  </div>

                  <div data-testid="bruteforce-roots" className={`grid grid-cols-1 ${isMobile ? '' : 'md:grid-cols-2'} gap-3`}>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Real Roots ({response.bruteForce.roots.length})
                      </div>
                      {response.bruteForce.roots.length === 0 ? (
                        <div className="text-xs text-slate-400">No real roots found in [{solveMin}, {solveMax}].</div>
                      ) : (
                        <ul className="space-y-1.5 max-h-48 overflow-y-auto precision-scroll">
                          {response.bruteForce.roots.map((r, idx) => (
                            <li key={idx} className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all tabular-nums">
                              x_{idx + 1} = <span className="text-sky-700 dark:text-sky-400 font-semibold">{r.x}</span>
                              <span className="text-slate-400 ml-2">(|f| ≈ {r.residual})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Extrema, Inflections &amp; Complex Roots
                      </div>
                      <ul className="space-y-1 max-h-48 overflow-y-auto precision-scroll text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {response.bruteForce.extrema.map((e, i) => (
                          <li key={`ex_${i}`}>
                            {e.kind === 'extrema_min' ? 'Local Min' : 'Local Max'}: ({e.x}, {e.y?.toPrecision(6)})
                          </li>
                        ))}
                        {response.bruteForce.inflections.map((inf, i) => (
                          <li key={`inf_${i}`}>Inflection: x = {inf.x}</li>
                        ))}
                        {response.bruteForce.complexRoots.map((cr, i) => (
                          <li key={`cx_${i}`}>
                            Complex: {cr.re} {cr.im >= 0 ? '+' : '-'} {Math.abs(cr.im)}i
                          </li>
                        ))}
                        {response.bruteForce.extrema.length === 0 &&
                          response.bruteForce.inflections.length === 0 &&
                          response.bruteForce.complexRoots.length === 0 && (
                            <li className="text-slate-400">None detected in scan bounds.</li>
                          )}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
