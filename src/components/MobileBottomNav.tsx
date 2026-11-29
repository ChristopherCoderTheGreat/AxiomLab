import { Calculator, LineChart, PenTool, Sigma } from 'lucide-react';
import { useFormatMode } from '../context/LayoutModeContext';
import { WorkspaceTab } from '../types/math';

interface MobileBottomNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
}

const TABS: Array<{ id: WorkspaceTab; label: string; Icon: typeof Calculator }> = [
  { id: 'calculate', label: 'Calculate', Icon: Calculator },
  { id: 'handwrite', label: 'Handwrite', Icon: PenTool },
  { id: 'graph', label: 'Graph', Icon: LineChart },
  { id: 'solvers', label: 'Solvers', Icon: Sigma },
];

export function MobileBottomNav({ activeTab, onSelectTab }: MobileBottomNavProps) {
  const { isMobile } = useFormatMode();

  if (!isMobile) return null;

  return (
    <nav
      aria-label="Mobile workspace navigation"
      data-testid="mobile-bottom-nav"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[430px] z-40 h-14 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4"
    >
      {TABS.map(({ id, label, Icon }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            aria-current={active ? 'page' : undefined}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
              active
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Icon className="w-5 h-5" aria-hidden="true" />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
