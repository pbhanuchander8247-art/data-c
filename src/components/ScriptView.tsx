import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { PipelineResult, StepExecutionLog } from '../engine/types';
import type { ChartConfig } from '../engine/chartAggregations';
import { downloadTextFile, stripExtension } from '../engine/fileIO';
import { PowerBiView } from './PowerBiView';

interface ScriptViewProps {
  datasetName: string;
  script: string;
  stepLogs: StepExecutionLog[];
  result: PipelineResult;
  darkMode: boolean;
  pinnedCharts: ChartConfig[];
}

export function ScriptView({ datasetName, script, stepLogs, result, darkMode, pinnedCharts }: ScriptViewProps) {
  const [subTab, setSubTab] = useState<'python' | 'powerbi'>('powerbi');
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(script);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    downloadTextFile(script, `${stripExtension(datasetName)}_clean.py`, 'text/x-python;charset=utf-8;');
  };

  return (
    <div className="space-y-6">
      {/* Sub-view segmented switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="tablist" aria-label="Code and BI output">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'powerbi'}
            onClick={() => setSubTab('powerbi')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              subTab === 'powerbi'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Power BI (M &amp; DAX)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'python'}
            onClick={() => setSubTab('python')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              subTab === 'python'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Python Pandas script
          </button>
        </div>
      </div>

      {subTab === 'powerbi' ? (
        <PowerBiView
          datasetName={datasetName}
          result={result}
          darkMode={darkMode}
          pinnedCharts={pinnedCharts}
        />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Reproducible Python Pandas script
              </h2>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Generated automatically from your enabled cleaning steps. Copy or download to run in any Python environment.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy script'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .py</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-800 text-xs font-mono text-slate-400">
              {stripExtension(datasetName)}_clean.py
            </div>
            <pre className="p-4 text-xs sm:text-[13px] font-mono leading-relaxed overflow-x-auto clean-scroll">
              <code>{script}</code>
            </pre>
          </div>

          {stepLogs.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Execution log
              </h3>
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">Step</th>
                      <th className="px-4 py-2.5 text-right">Rows</th>
                      <th className="px-4 py-2.5 text-right">Affected cells</th>
                      <th className="px-4 py-2.5 text-right">Coerced to NaN</th>
                      <th className="px-4 py-2.5">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                    {stepLogs.map((log, idx) => (
                      <tr key={`${log.stepId}_${idx}`}>
                        <td className="px-4 py-2.5 font-sans font-medium text-slate-900 dark:text-slate-100">
                          {log.label}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {log.rowsBefore === log.rowsAfter
                            ? log.rowsAfter.toLocaleString()
                            : `${log.rowsBefore.toLocaleString()} → ${log.rowsAfter.toLocaleString()}`}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300">
                          {log.affectedCells.toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <span className={log.coercedToNull > 0 ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-slate-400'}>
                            {log.coercedToNull.toLocaleString()}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-sans text-slate-600 dark:text-slate-400">
                          {log.notes.join(' ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
