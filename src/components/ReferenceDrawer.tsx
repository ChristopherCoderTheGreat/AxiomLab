import { Clock, Monitor, Moon, Smartphone, Sun, SunMoon, Trash2, Variable, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ORDERED_CONSTANT_LIST } from '../constants/physicalConstants';
import { useFormatMode } from '../context/LayoutModeContext';
import { useThemeMode } from '../context/ThemeContext';
import { resolveTrackedVariables } from '../engines/variables/VariableStore';
import { HistoryEntry } from '../types/math';
import { MathTex } from './MathTex';

interface ReferenceDrawerProps {
  open: boolean;
  onClose: () => void;
  history: HistoryEntry[];
  onClearHistory: () => void;
  trackedVariables?: Array<{ name: string; expression: string; updatedAt: number }>;
  onDeleteVariable?: (name: string) => void;
  onSelectExpression: (expr: string) => void;
}

export function ReferenceDrawer({
  open,
  onClose,
  history,
  onClearHistory,
  trackedVariables = [],
  onDeleteVariable,
  onSelectExpression,
}: ReferenceDrawerProps) {
  const { isMobile, toggleFormatMode } = useFormatMode();
  const { themePreference, isDark, cycleTheme } = useThemeMode();
  const [tab, setTab] = useState<'constants' | 'history' | 'variables'>('constants');
  const [filterCat, setFilterCat] = useState<string>('all');

  const resolvedVars = useMemo(
    () => resolveTrackedVariables(trackedVariables, 'rad', 20).resolved,
    [trackedVariables],
  );

  if (!open) return null;

  const filteredConstants =
    filterCat === 'all'
      ? ORDERED_CONSTANT_LIST
      : ORDERED_CONSTANT_LIST.filter((c) => c.category === filterCat);

  return (
    <div
      className={`fixed inset-0 z-50 flex bg-slate-950/45 ${
        isMobile ? 'items-end justify-center' : 'items-stretch justify-end'
      }`}
    >
      <div
        className={`w-full bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden ${
          isMobile
            ? 'max-w-[430px] max-h-[82vh] border-t rounded-t-3xl'
            : 'max-w-md h-full border-l rounded-none'
        }`}
        role="dialog"
        aria-label="Constants, Variables and Calculation History"
      >
        {/* Mobile grab handle */}
        {isMobile && <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mt-2.5 shrink-0" />}

        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto precision-scroll">
            <button
              type="button"
              onClick={() => setTab('constants')}
              className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'constants'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {isMobile ? 'Consts' : 'Constants (16)'}
            </button>
            <button
              type="button"
              onClick={() => setTab('variables')}
              className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'variables'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Vars ({trackedVariables.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'history'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              History ({history.length})
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleFormatMode}
              aria-label={isMobile ? 'Switch to desktop format' : 'Switch to mobile format'}
              title={isMobile ? 'Switch to Desktop format' : 'Switch to Mobile format'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isMobile ? <Monitor className="w-4 h-4" /> : <Smartphone className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Cycle theme mode (currently ${themePreference})`}
              title={`Theme: ${themePreference === 'auto' ? `Auto (${isDark ? 'Dark' : 'Light'})` : themePreference} — click to switch`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {themePreference === 'auto' ? (
                <SunMoon className="w-4 h-4" />
              ) : isDark ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 precision-scroll">
          {tab === 'constants' ? (
            <>
              <div className="flex flex-wrap gap-1.5 pb-1">
                {['all', 'mathematical', 'universal', 'electromagnetic', 'thermodynamic', 'mechanics'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilterCat(cat)}
                    className={`min-h-[36px] px-2.5 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap cursor-pointer ${
                      filterCat === cat
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredConstants.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onSelectExpression(c.id);
                      onClose();
                    }}
                    className="w-full min-h-[56px] py-3 px-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg transition-colors flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-semibold text-sky-700 dark:text-sky-400">
                          <MathTex latex={c.latex} />
                        </span>
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {c.name}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-mono text-slate-600 dark:text-slate-400 truncate tabular-nums">
                        {c.valuePreview}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {c.unit} · {c.exactDefinition}
                      </div>
                    </div>
                    <span className="text-xs font-mono font-semibold text-sky-600 dark:text-sky-400 shrink-0 pt-1">
                      Insert
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : tab === 'variables' ? (
            trackedVariables.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                <Variable className="w-8 h-8 mx-auto mb-2 opacity-40" aria-hidden="true" />
                <p>No tracked variables yet.</p>
                <p className="text-xs mt-1">Assign variables like <span className="font-mono">r := 5</span> in Calculator or Batch &amp; Variables.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {trackedVariables.map((v) => {
                  const info = resolvedVars[v.name];
                  return (
                    <div key={v.name} className="py-3 px-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectExpression(v.name);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="font-mono text-sm font-semibold text-sky-700 dark:text-sky-400">
                          {v.name} := <span className="text-slate-800 dark:text-slate-200 font-normal">{v.expression}</span>
                        </div>
                        <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400 tabular-nums truncate">
                          {info?.error ? info.error : `= ${info?.numericValue ?? '—'}`}
                        </div>
                      </button>
                      {onDeleteVariable && (
                        <button
                          type="button"
                          onClick={() => onDeleteVariable(v.name)}
                          aria-label={`Delete variable ${v.name}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : history.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              <Clock className="w-8 h-8 mx-auto mb-2 opacity-40" aria-hidden="true" />
              <p>No calculations recorded yet.</p>
            </div>
          ) : (
            <>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="min-h-[36px] px-3 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear History</span>
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {history.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      onSelectExpression(h.input);
                      onClose();
                    }}
                    className="w-full min-h-[56px] py-3 px-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg transition-colors cursor-pointer"
                  >
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {h.source} · {h.precisionDigits} digits
                    </div>
                    <div className="mt-1 text-sm font-mono text-slate-900 dark:text-slate-100 truncate">
                      {h.input}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-sky-700 dark:text-sky-400 truncate tabular-nums">
                      = {h.resultPreview}
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

