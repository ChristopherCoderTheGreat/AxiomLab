import { BookOpen } from 'lucide-react';
import { useFormatMode } from '../context/LayoutModeContext';
import { WorkspaceTab } from '../types/math';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenDrawer: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'calculate', label: 'Calculate' },
  { id: 'handwrite', label: 'Handwrite' },
  { id: 'graph', label: 'Graph 2D/3D' },
  { id: 'solvers', label: 'Solvers' },
];

export function TopBar({ activeTab, onSelectTab, onOpenDrawer }: TopBarProps) {
  const { isMobile } = useFormatMode();

  return (
    <header
      className={`sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center justify-between gap-8 ${
        isMobile ? 'h-12 px-4' : 'h-14 px-6'
      }`}
    >
      <a
        href="#calculate"
        onClick={(e) => {
          e.preventDefault();
          onSelectTab('calculate');
        }}
        className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
      >
        AxiomLab
      </a>

      {!isMobile && (
        <nav aria-label="Primary workspaces" className="flex items-center gap-6">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[40px] px-1 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                  isActive
                    ? 'border-sky-600 text-sky-700 dark:text-sky-400 dark:border-sky-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}

      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenDrawer}
          className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isMobile ? 'Library' : 'Constants & History'}</span>
        </button>
      </div>
    </header>
  );
}
