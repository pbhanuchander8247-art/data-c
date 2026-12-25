import type { CleaningStep, ColumnStats } from '../engine/types';
import { createStepId } from '../utils/format';

interface ColumnSummaryViewProps {
  columnStats: ColumnStats[];
  isRunning: boolean;
  onQuickAction: (step: CleaningStep) => void;
}

export function ColumnSummaryView({
  columnStats,
  isRunning,
  onQuickAction,
}: ColumnSummaryViewProps) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Column summary
        </h2>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          Schema, missing value counts, descriptive statistics, and quick type-casting actions computed from the active DataFrame.
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 clean-scroll">
        <table className="w-full border-collapse text-left">
          <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <tr>
              <th className="px-4 py-3">Column</th>
              <th className="px-4 py-3">Pandas dtype</th>
              <th className="px-4 py-3 text-right">Non-null</th>
              <th className="px-4 py-3 text-right">Missing</th>
              <th className="px-4 py-3 text-right">Unique</th>
              <th className="px-4 py-3">Distribution / stats</th>
              <th className="px-4 py-3 text-right">Quick action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            {columnStats.map((col) => (
              <tr key={col.name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 align-top">
                <td className="px-4 py-3">
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {col.name}
                  </div>
                  {col.sampleValues.length > 0 && (
                    <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[200px]" title={col.sampleValues.join(', ')}>
                      e.g. {col.sampleValues.slice(0, 2).join(', ')}
                    </div>
                  )}
                </td>

                <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  {col.dtype}
                </td>

                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  {col.nonNullCount.toLocaleString()}
                </td>

                <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  <span className={col.nullCount > 0 ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-slate-500 dark:text-slate-400'}>
                    {col.nullCount.toLocaleString()} ({col.nullPct}%)
                  </span>
                </td>

                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  {col.uniqueCount.toLocaleString()}
                </td>

                <td className="px-4 py-3 min-w-[240px]">
                  {col.numeric ? (
                    <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                      <div>
                        min {col.numeric.min} · med {col.numeric.median} · max {col.numeric.max}
                      </div>
                      <div>
                        mean {col.numeric.mean} · std {col.numeric.std} · IQR {col.numeric.iqr}
                        {col.numeric.outlierCount > 0 && (
                          <span className="text-amber-700 dark:text-amber-400"> · {col.numeric.outlierCount} outliers</span>
                        )}
                      </div>
                    </div>
                  ) : col.dateRange ? (
                    <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                      {col.dateRange.min} → {col.dateRange.max}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {col.mode && (
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                          Mode: <span className="text-slate-800 dark:text-slate-200 font-medium">{col.mode.value}</span> ({col.mode.pct}%)
                        </div>
                      )}
                      {col.topValues.slice(0, 3).map((tv) => (
                        <div key={tv.value} className="flex items-center gap-2">
                          <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0">
                            <div
                              className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(4, tv.pct))}%` }}
                            />
                          </div>
                          <span className="truncate max-w-[130px] font-mono text-[11px] text-slate-700 dark:text-slate-300" title={tv.value}>
                            {tv.value}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {tv.pct}%
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </td>

                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <div className="flex flex-col items-end gap-1">
                    {col.inferredHint && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          onQuickAction({
                            id: createStepId(),
                            type: 'cast_type',
                            label: `Cast '${col.name}' to ${col.inferredHint}`,
                            enabled: true,
                            params: {
                              columns: [col.name],
                              targetType: col.inferredHint!,
                              stripSymbols: true,
                            },
                            appliedAt: Date.now(),
                          })
                        }
                        className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-40"
                      >
                        Cast to {col.inferredHint}
                      </button>
                    )}
                    {col.whitespaceCount > 0 && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          onQuickAction({
                            id: createStepId(),
                            type: 'strip_whitespace',
                            label: `Strip whitespace in '${col.name}'`,
                            enabled: true,
                            params: { columns: [col.name], collapseSpaces: true },
                            appliedAt: Date.now(),
                          })
                        }
                        className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:underline disabled:opacity-40"
                      >
                        Trim {col.whitespaceCount} spaces
                      </button>
                    )}
                    {!col.inferredHint && col.whitespaceCount === 0 && (
                      <span className="text-slate-400 dark:text-slate-600">—</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
