import { Download } from 'lucide-react';

export type WorkspaceTab = 'preview' | 'metrics' | 'charts' | 'columns' | 'script' | 'import';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  hasDataset: boolean;
  onOpenExport: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'preview', label: 'Preview' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'charts', label: 'Charts' },
  { id: 'columns', label: 'Columns' },
  { id: 'script', label: 'Code & BI' },
];

export function TopBar({ activeTab, onSelectTab, hasDataset, onOpenExport }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-4 sm:gap-8 transition-colors">
      <button
        type="button"
        onClick={() => onSelectTab(hasDataset ? 'preview' : 'import')}
        className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
      >
        TidyFrame
      </button>

      <nav aria-label="Workspace navigation" className="flex items-center gap-3.5 sm:gap-7 overflow-x-auto no-scrollbar">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          const isDisabled = !hasDataset && item.id !== 'import';
          return (
            <button
              key={item.id}
              type="button"
              disabled={isDisabled}
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                isActive
                  ? 'text-slate-900 dark:text-slate-100'
                  : isDisabled
                    ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-700 dark:bg-blue-500" />
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0">
        <button
          type="button"
          disabled={!hasDataset}
          onClick={onOpenExport}
          aria-label="Export data and reports"
          className={`inline-flex items-center gap-2 px-3 sm:px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
            hasDataset
              ? 'bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white'
              : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
          }`}
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Export</span>
        </button>
      </div>
    </header>
  );
}
