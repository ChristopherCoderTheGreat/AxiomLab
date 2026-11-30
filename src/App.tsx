import { Monitor, Moon, Smartphone, Sun, SunMoon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CalculatorWorkspace } from './components/CalculatorWorkspace';
import { GraphingWorkspace } from './components/GraphingWorkspace';
import { HandwritingWorkspace } from './components/HandwritingWorkspace';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ReferenceDrawer } from './components/ReferenceDrawer';
import { SolversWorkspace } from './components/SolversWorkspace';
import { TopBar } from './components/TopBar';
import { LayoutModeProvider, useFormatMode } from './context/LayoutModeContext';
import { ThemePreference, ThemeProvider, useThemeMode } from './context/ThemeContext';
import { loadTrackedVariables, saveTrackedVariables } from './engines/variables/VariableStore';
import { AngleMode, HistoryEntry, SolverGraphPayload, SolverIncomingRequest, WorkspaceTab } from './types/math';

const STORAGE_HISTORY_KEY = 'axiomlab_history_v1';

function AppShell() {
  const { formatMode, isMobile, setFormatMode } = useFormatMode();
  const { themePreference, isDark, setThemePreference } = useThemeMode();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('calculate');
  const [expression, setExpression] = useState<string>('sin(pi/6) + sqrt(2)');
  const [angleMode, setAngleMode] = useState<AngleMode>('rad');
  const [precisionDigits, setPrecisionDigits] = useState<number>(50);
  const [autoEvalToken, setAutoEvalToken] = useState<number>(0);
  const [externalPlotExpr, setExternalPlotExpr] = useState<string | null>(null);
  const [solverGraphPayload, setSolverGraphPayload] = useState<SolverGraphPayload | null>(null);
  const [incomingSolverRequest, setIncomingSolverRequest] = useState<SolverIncomingRequest | null>(null);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
      return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
    } catch {
      return [];
    }
  });

  const [trackedVariables, setTrackedVariables] = useState<
    Array<{ name: string; expression: string; updatedAt: number }>
  >(() => loadTrackedVariables());

  useEffect(() => {
    saveTrackedVariables(trackedVariables);
  }, [trackedVariables]);

  const handleUpsertVariable = (name: string, varExpr: string) => {
    const cleanName = name.trim();
    const cleanExpr = varExpr.trim();
    if (!cleanName || !cleanExpr) return;
    setTrackedVariables((prev) => {
      const filtered = prev.filter((item) => item.name !== cleanName);
      return [...filtered, { name: cleanName, expression: cleanExpr, updatedAt: Date.now() }];
    });
  };

  const handleDeleteVariable = (name: string) => {
    setTrackedVariables((prev) => prev.filter((item) => item.name !== name));
  };

  const handleClearVariables = () => {
    setTrackedVariables([]);
  };

  const handleReplaceVariables = (entries: Array<{ name: string; expression: string; updatedAt: number }>) => {
    setTrackedVariables(entries);
  };

  const handleRecordHistory = (entry: Omit<HistoryEntry, 'id' | 'timestamp'>) => {
    setHistory((prev) => {
      const next: HistoryEntry[] = [
        { ...entry, id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, timestamp: Date.now() },
        ...prev.filter((p) => p.input !== entry.input),
      ].slice(0, 40);
      try {
        localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage failure
      }
      return next;
    });
  };

  const handleClearHistory = () => {
    setHistory([]);
    try {
      localStorage.removeItem(STORAGE_HISTORY_KEY);
    } catch {
      // Ignore
    }
  };

  const handleEvaluateFromExternal = (expr: string) => {
    setExpression(expr);
    setActiveTab('calculate');
    setAutoEvalToken((t) => t + 1);
  };

  const handlePlotExpression = (expr: string) => {
    setExternalPlotExpr(expr);
    setActiveTab('graph');
  };

  const handlePlotSolverPayload = (payload: SolverGraphPayload) => {
    setSolverGraphPayload(payload);
    setActiveTab('graph');
  };

  const handleOpenInSolver = (req: SolverIncomingRequest) => {
    setIncomingSolverRequest(req);
    setActiveTab('solvers');
  };

  const handleInsertConstantOrHistory = (val: string) => {
    if (/^[a-zA-Z0-9_]+$/.test(val) && expression.trim() && /[+\-*/^(=]$/.test(expression.trim())) {
      setExpression((prev) => `${prev}${val}`);
    } else if (/^[a-zA-Z0-9_]+$/.test(val) && expression.trim()) {
      setExpression((prev) => `${prev} * ${val}`);
    } else {
      setExpression(val);
      setAutoEvalToken((t) => t + 1);
    }
    setActiveTab('calculate');
  };

  const themeOptions: Array<{ id: ThemePreference; label: string; title: string }> = [
    { id: 'auto', label: 'Auto', title: `Smart Auto (${isDark ? 'Dark' : 'Light'} via system)` },
    { id: 'light', label: 'Light', title: 'Force Light theme' },
    { id: 'dark', label: 'Dark', title: 'Force Dark theme' },
  ];

  const appFrame = (
    <div
      data-testid="app-format-shell"
      data-format-mode={formatMode}
      className={
        isMobile
          ? 'w-full max-w-[430px] mx-auto min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-16 overflow-x-hidden transition-colors duration-200 sm:border-x sm:border-slate-200 dark:sm:border-slate-800'
          : 'w-full min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-auto transition-colors duration-200'
      }
    >
      <div className={isMobile ? 'flex-1 flex flex-col min-w-0' : 'flex-1 flex flex-col min-w-[960px] lg:min-w-0'}>
        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenDrawer={() => setDrawerOpen(true)}
        />

        {/* Workspace Format & Smart Theme Strip (non-sticky so mobile sticky budget stays <= 15%) */}
        <div className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/50">
          <div
            className={
              isMobile
                ? 'px-3 py-1 flex items-center justify-between gap-2 min-w-0'
                : 'max-w-7xl mx-auto px-6 py-1.5 flex items-center justify-between gap-4'
            }
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {!isMobile && (
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Layout
                </span>
              )}
              <div
                role="group"
                aria-label="Layout format mode"
                className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0"
              >
                <button
                  type="button"
                  data-testid="format-mode-desktop"
                  aria-pressed={formatMode === 'desktop'}
                  onClick={() => setFormatMode('desktop')}
                  className={`min-h-[34px] ${isMobile ? 'px-2' : 'px-2.5'} py-1 rounded-md text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    formatMode === 'desktop'
                      ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Desktop</span>
                </button>
                <button
                  type="button"
                  data-testid="format-mode-mobile"
                  aria-pressed={formatMode === 'mobile'}
                  onClick={() => setFormatMode('mobile')}
                  className={`min-h-[34px] ${isMobile ? 'px-2' : 'px-2.5'} py-1 rounded-md text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    formatMode === 'mobile'
                      ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mobile</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {!isMobile && (
                <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Theme · {themePreference === 'auto' ? `Auto (${isDark ? 'Dark' : 'Light'})` : themePreference === 'dark' ? 'Dark' : 'Light'}
                </span>
              )}
              <div
                role="group"
                aria-label="Smart theme mode"
                className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0"
              >
                {themeOptions.map((opt) => {
                  const active = themePreference === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`theme-mode-${opt.id}`}
                      aria-pressed={active}
                      aria-label={opt.title}
                      title={opt.title}
                      onClick={() => setThemePreference(opt.id)}
                      className={`min-h-[34px] ${isMobile ? 'px-2' : 'px-2.5'} py-1 rounded-md text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-400 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.id === 'auto' ? (
                        <SunMoon className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : opt.id === 'light' ? (
                        <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {(!isMobile || opt.id === 'auto') && <span>{opt.label}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <main className="flex-1">
          {activeTab === 'calculate' && (
            <CalculatorWorkspace
              expression={expression}
              onChangeExpression={setExpression}
              angleMode={angleMode}
              onChangeAngleMode={setAngleMode}
              precisionDigits={precisionDigits}
              onChangePrecisionDigits={setPrecisionDigits}
              trackedVariables={trackedVariables}
              onUpsertVariable={handleUpsertVariable}
              onRecordHistory={handleRecordHistory}
              onPlotExpression={handlePlotExpression}
              onOpenInCalculus={(expr, variable) =>
                handleOpenInSolver({ kind: 'calculus', mode: 'derivative', expression: expr, variable })
              }
              autoEvaluateToken={autoEvalToken}
            />
          )}

          {activeTab === 'handwrite' && (
            <HandwritingWorkspace
              onEvaluateExpression={handleEvaluateFromExternal}
              onPlotExpression={handlePlotExpression}
              isDark={isDark}
            />
          )}

          {activeTab === 'graph' && (
            <GraphingWorkspace
              angleMode={angleMode}
              isDark={isDark}
              externalPlotExpr={externalPlotExpr}
              onConsumedExternalPlot={() => setExternalPlotExpr(null)}
              solverGraphPayload={solverGraphPayload}
              onConsumedSolverPayload={() => setSolverGraphPayload(null)}
              onOpenInSolver={handleOpenInSolver}
            />
          )}

          {activeTab === 'solvers' && (
            <SolversWorkspace
              onPlotExpression={handlePlotExpression}
              onPlotSolverPayload={handlePlotSolverPayload}
              onEvaluateExpression={handleEvaluateFromExternal}
              incomingSolverRequest={incomingSolverRequest}
              onConsumedIncomingSolver={() => setIncomingSolverRequest(null)}
              isDark={isDark}
              angleMode={angleMode}
              onChangeAngleMode={setAngleMode}
              precisionDigits={precisionDigits}
              trackedVariables={trackedVariables}
              onUpsertVariable={handleUpsertVariable}
              onDeleteVariable={handleDeleteVariable}
              onClearVariables={handleClearVariables}
              onReplaceVariables={handleReplaceVariables}
            />
          )}
        </main>
      </div>

      <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} />

      <ReferenceDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        history={history}
        onClearHistory={handleClearHistory}
        trackedVariables={trackedVariables}
        onDeleteVariable={handleDeleteVariable}
        onSelectExpression={handleInsertConstantOrHistory}
      />
    </div>
  );

  if (isMobile) {
    return (
      <div className="min-h-screen bg-slate-200/70 dark:bg-slate-950 transition-colors duration-200">
        {appFrame}
      </div>
    );
  }

  return appFrame;
}

export default function App() {
  return (
    <ThemeProvider>
      <LayoutModeProvider>
        <AppShell />
      </LayoutModeProvider>
    </ThemeProvider>
  );
}
