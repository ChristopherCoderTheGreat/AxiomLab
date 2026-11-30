import { Check, Copy, FileCode2, Play, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFormatMode } from '../context/LayoutModeContext';
import { isValidVariableName, resolveTrackedVariables } from '../engines/variables/VariableStore';
import { solveBatchScript } from '../solvers/BatchSolver';
import { AngleMode, BatchSolveReport } from '../types/math';
import { MathTex } from './MathTex';

interface BatchAndVariablesPanelProps {
  angleMode?: AngleMode;
  precisionDigits?: number;
  trackedVariables: Array<{ name: string; expression: string; updatedAt: number }>;
  onUpsertVariable: (name: string, expression: string) => void;
  onDeleteVariable: (name: string) => void;
  onClearVariables: () => void;
  onReplaceVariables?: (entries: Array<{ name: string; expression: string; updatedAt: number }>) => void;
  onEvaluateExpression?: (expr: string) => void;
}

const BATCH_PRESETS: Array<{ label: string; script: string }> = [
  {
    label: 'Limits (n→0, n→2, ∞) & Integrals',
    script: `# Calculus limits and integrals in one batch
lim(n->0, sin(n)/n)
lim(n->2, (n^2 - 4)/(n - 2))
lim(n->inf, (1 + 1/n)^n)
int(1/n^2, n, 1, inf)
int(sin(t), t, 0, pi)`,
  },
  {
    label: 'Variable Dependency Chain',
    script: `# Tracked variables and derived formulas
a := 3
b := 4
hyp := sqrt(a^2 + b^2)
perim := a + b + hyp
area := 0.5 * a * b`,
  },
  {
    label: 'Equations, Roots & Derivatives',
    script: `# Combined algebra and calculus workflow
k := 5
x^2 - k*x + 6 = 0
diff(x^3 - k*x, x)
series(1/2^n, n, 1)`,
  },
];

export function BatchAndVariablesPanel({
  angleMode = 'rad',
  precisionDigits = 50,
  trackedVariables,
  onUpsertVariable,
  onDeleteVariable,
  onClearVariables,
  onReplaceVariables,
  onEvaluateExpression,
}: BatchAndVariablesPanelProps) {
  const { isMobile } = useFormatMode();
  const [varName, setVarName] = useState('a');
  const [varExpr, setVarExpr] = useState('3');
  const [varError, setVarError] = useState<string | null>(null);

  const [script, setScript] = useState<string>(BATCH_PRESETS[0].script);
  const [report, setReport] = useState<BatchSolveReport | null>(() =>
    solveBatchScript(BATCH_PRESETS[0].script, trackedVariables, angleMode, precisionDigits),
  );
  const [copiedLatex, setCopiedLatex] = useState(false);
  const [copiedLineIdx, setCopiedLineIdx] = useState<number | null>(null);
  const [syncedNotice, setSyncedNotice] = useState(false);
  const [showMobileVars, setShowMobileVars] = useState(false);

  const resolvedVarsBundle = useMemo(
    () => resolveTrackedVariables(trackedVariables, angleMode, Math.min(precisionDigits, 60)),
    [trackedVariables, angleMode, precisionDigits],
  );

  const handleAddVariable = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = varName.trim();
    const cleanExpr = varExpr.trim();
    if (!isValidVariableName(cleanName)) {
      setVarError('Use 1–16 letters/digits starting with a letter (not a reserved function or fixed constant like pi, e, i).');
      return;
    }
    if (!cleanExpr) {
      setVarError('Enter a numeric or symbolic expression for the variable.');
      return;
    }
    setVarError(null);
    onUpsertVariable(cleanName, cleanExpr);
  };

  const handleRunBatch = (scriptOverride?: string) => {
    const target = scriptOverride ?? script;
    const out = solveBatchScript(target, trackedVariables, angleMode, precisionDigits);
    setReport(out);
  };

  const handleSyncVarsFromBatch = () => {
    if (!report || !onReplaceVariables) return;
    const nextEntries = Object.values(report.finalVariables).map((v) => ({
      name: v.name,
      expression: v.expression,
      updatedAt: v.updatedAt,
    }));
    onReplaceVariables(nextEntries);
    setSyncedNotice(true);
    setTimeout(() => setSyncedNotice(false), 1800);
  };

  const handleExportBatchLatex = async () => {
    if (!report?.combinedLatex) return;
    try {
      await navigator.clipboard.writeText(report.combinedLatex);
      setCopiedLatex(true);
      setTimeout(() => setCopiedLatex(false), 1800);
    } catch {
      // Clipboard blocked in restricted sandbox
    }
  };

  const handleCopyLineLatex = async (lineNumber: number, latex: string) => {
    if (!latex) return;
    try {
      await navigator.clipboard.writeText(latex);
      setCopiedLineIdx(lineNumber);
      setTimeout(() => setCopiedLineIdx(null), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  const showVarSidebar = isMobile ? showMobileVars : true;

  return (
    <div
      data-testid="batch-variables-panel"
      className={
        isMobile
          ? 'grid grid-cols-1 gap-3'
          : 'grid grid-cols-1 md:grid-cols-12 md:grid-rows-[auto_1fr] gap-4 items-start'
      }
    >
      {/* Left Column: Persistent Variable Tracker Sidebar (dynamically hidden on mobile unless toggled) */}
      {showVarSidebar && (
        <div
          data-testid="variable-tracker-sidebar"
          className={`${
            isMobile
              ? 'order-2 grid grid-cols-1 gap-3'
              : showMobileVars
                ? 'order-2 grid grid-cols-1 gap-3 md:order-none md:col-span-5 md:row-span-2 md:grid-rows-subgrid gap-y-3'
                : 'hidden md:grid md:col-span-5 md:row-span-2 md:grid-rows-subgrid gap-y-3'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Variable Tracker
              </h1>
              {!isMobile && (
                <p className="hidden md:block text-xs text-slate-500 dark:text-slate-400">
                  Define persistent symbols used across the Calculator, Calculus Studio, and Batch Solver.
                </p>
              )}
            </div>
            {trackedVariables.length > 0 && (
              <button
                type="button"
                onClick={onClearVariables}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer whitespace-nowrap"
              >
                Clear All
              </button>
            )}
          </div>

          <div className="space-y-4">
            <form onSubmit={handleAddVariable} className="space-y-2.5">
          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-4">
              <label htmlFor="var-name-input" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Name
              </label>
              <input
                id="var-name-input"
                data-testid="var-name-input"
                type="text"
                value={varName}
                onChange={(e) => setVarName(e.target.value)}
                placeholder="a"
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
              />
            </div>
            <div className="col-span-8">
              <label htmlFor="var-expr-input" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Value or Formula
              </label>
              <input
                id="var-expr-input"
                data-testid="var-expr-input"
                type="text"
                value={varExpr}
                onChange={(e) => setVarExpr(e.target.value)}
                placeholder="e.g. 3, sqrt(a^2 + 4), pi/6"
                className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm"
              />
            </div>
          </div>

          {varError && (
            <div className="text-xs text-rose-600 dark:text-rose-400">{varError}</div>
          )}

          <button
            type="submit"
            data-testid="var-add-btn"
            className="w-full min-h-[42px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Set Tracked Variable</span>
          </button>
        </form>

        {/* Active Variables List */}
        <div data-testid="tracked-variables-list" className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
          {trackedVariables.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No tracked variables yet. Add one above or use <span className="font-mono">x := 5</span> in Calculator or Batch.
            </div>
          ) : (
            trackedVariables.map((v) => {
              const info = resolvedVarsBundle.resolved[v.name];
              return (
                <div key={v.name} className="py-3 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 font-mono text-sm">
                      <span className="font-bold text-sky-700 dark:text-sky-400">{v.name}</span>
                      <span className="text-slate-400">:=</span>
                      <span className="text-slate-800 dark:text-slate-200 truncate">{v.expression}</span>
                    </div>
                    {info?.error ? (
                      <div className="text-xs text-rose-600 dark:text-rose-400">{info.error}</div>
                    ) : (
                      <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400 tabular-nums break-all">
                        = {info?.numericValue ?? '—'}
                      </div>
                    )}
                    {info && info.dependencies.length > 0 && (
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Depends on: {info.dependencies.join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {onEvaluateExpression && (
                      <button
                        type="button"
                        onClick={() => onEvaluateExpression(v.name)}
                        className="min-h-[34px] px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Eval
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteVariable(v.name)}
                      aria-label={`Delete variable ${v.name}`}
                      className="min-h-[34px] min-w-[34px] rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
            )}
          </div>
          </div>
        </div>
      )}

      {/* Right Column: Multi-Line Batch Solver (prioritized first on mobile) */}
      <div
        className={`${
          isMobile
            ? 'order-1 grid grid-cols-1 gap-3'
            : 'md:col-span-7 md:row-span-2 md:grid md:grid-rows-subgrid gap-y-3'
        } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Multi-Line Batch Solver
            </h2>
            {!isMobile && (
              <p className="hidden md:block text-xs text-slate-500 dark:text-slate-400">
                Execute variable assignments, calculus commands (<span className="font-mono">lim</span>, <span className="font-mono">int</span>, <span className="font-mono">diff</span>, <span className="font-mono">series</span>), equations, and expressions sequentially.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="mobile-toggle-vars-btn"
              aria-expanded={showMobileVars}
              onClick={() => setShowMobileVars((s) => !s)}
              className={`${isMobile ? 'inline-flex' : 'inline-flex md:hidden'} items-center min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                showMobileVars
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              {showMobileVars ? 'Hide Vars' : `Vars (${trackedVariables.length})`}
            </button>
            {report?.combinedLatex && (
              <button
                type="button"
                data-testid="batch-export-latex-btn"
                onClick={handleExportBatchLatex}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedLatex ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <FileCode2 className="w-3.5 h-3.5" />}
                <span>{isMobile ? (copiedLatex ? 'Exported' : 'LaTeX') : (copiedLatex ? 'Exported LaTeX' : 'Export to LaTeX')}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="batch-run-btn"
              onClick={() => handleRunBatch()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Run Batch</span>
            </button>
          </div>
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="batch-script-textarea" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Batch Script (one command or expression per line)
            </label>
            <textarea
              id="batch-script-textarea"
              data-testid="batch-script-textarea"
              rows={isMobile ? 5 : 7}
              value={script}
              onChange={(e) => setScript(e.target.value)}
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs md:text-sm text-slate-900 dark:text-slate-100 leading-relaxed"
            />
            <div className={`${isMobile ? (showMobileVars ? 'flex flex-wrap' : 'hidden') : showMobileVars ? 'flex flex-wrap' : 'hidden md:flex flex-wrap'} gap-1.5`}>
              {BATCH_PRESETS.map((pr) => (
                <button
                  key={pr.label}
                  type="button"
                  onClick={() => {
                    setScript(pr.script);
                    handleRunBatch(pr.script);
                  }}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {pr.label}
                </button>
              ))}
            </div>
          </div>

        {/* Batch Results */}
        {report && (
          <div data-testid="batch-results-list" className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {report.lines.filter((l) => l.kind !== 'comment').length} executed · {report.totalElapsedMs.toFixed(1)} ms
              </span>
              {onReplaceVariables && Object.keys(report.finalVariables).length > 0 && (
                <button
                  type="button"
                  onClick={handleSyncVarsFromBatch}
                  className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-sky-700 dark:text-sky-400 cursor-pointer"
                >
                  {syncedNotice ? 'Synced to Tracker' : `Save ${Object.keys(report.finalVariables).length} Variables to Tracker`}
                </button>
              )}
            </div>

            <div className="space-y-2">
              {report.lines.map((line) => (
                <div
                  key={`${line.lineNumber}_${line.raw}`}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        Line {line.lineNumber} · {line.label}
                        {line.writesVar ? ` · writes ${line.writesVar}` : ''}
                        {line.readsVars.length > 0 ? ` · reads ${line.readsVars.join(', ')}` : ''}
                      </div>
                      <div className="font-mono text-xs text-slate-700 dark:text-slate-300 truncate mt-0.5">
                        {line.raw}
                      </div>
                    </div>
                    {line.formalLatex && line.kind !== 'comment' && line.kind !== 'error' && (
                      <button
                        type="button"
                        onClick={() => handleCopyLineLatex(line.lineNumber, line.formalLatex)}
                        className="min-h-[30px] px-2 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        {copiedLineIdx === line.lineNumber ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedLineIdx === line.lineNumber ? 'Copied' : 'LaTeX'}</span>
                      </button>
                    )}
                  </div>

                  {line.kind === 'error' ? (
                    <div className="text-xs text-rose-600 dark:text-rose-400 font-medium">{line.error}</div>
                  ) : line.kind === 'comment' ? null : (
                    <div className="space-y-1">
                      <div className="text-sm text-sky-700 dark:text-sky-400 overflow-x-auto">
                        <MathTex latex={line.formalLatex} />
                      </div>
                      <div className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums break-all">
                        {line.resultText}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
