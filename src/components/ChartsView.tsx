import { useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { Download, Pin, Trash2 } from 'lucide-react';
import type { PipelineResult } from '../engine/types';
import type { ChartAggregation, ChartConfig, ChartType } from '../engine/chartAggregations';
import { parseNumericLoose } from '../engine/chartAggregations';
import { ChartRenderer } from './ChartRenderer';

interface ChartsViewProps {
  result: PipelineResult;
  darkMode: boolean;
  pinnedCharts: ChartConfig[];
  onPinChart: (chart: ChartConfig) => void;
  onRemovePinnedChart: (id: string) => void;
}

const CHART_TYPES: Array<{ id: ChartType; label: string }> = [
  { id: 'bar', label: 'Bar' },
  { id: 'line', label: 'Line' },
  { id: 'scatter', label: 'Scatter' },
  { id: 'pie', label: 'Pie / Donut' },
  { id: 'histogram', label: 'Histogram' },
  { id: 'boxplot', label: 'Box Plot' },
  { id: 'heatmap', label: 'Heatmap' },
];

const AGG_OPTIONS: Array<{ id: ChartAggregation; label: string }> = [
  { id: 'sum', label: 'Sum' },
  { id: 'avg', label: 'Average' },
  { id: 'count', label: 'Count' },
  { id: 'min', label: 'Min' },
  { id: 'max', label: 'Max' },
];

function buildDefaultTitle(config: ChartConfig): string {
  switch (config.type) {
    case 'heatmap':
      return 'Correlation Heatmap';
    case 'histogram':
      return `Distribution of ${config.xColumn}`;
    case 'boxplot':
      return config.groupColumn
        ? `${config.yColumn} by ${config.groupColumn}`
        : `Box Plot of ${config.yColumn}`;
    case 'scatter':
      return `${config.yColumn} vs ${config.xColumn}`;
    case 'pie':
      return config.aggregation === 'count'
        ? `Count by ${config.xColumn}`
        : `${config.aggregation.toUpperCase()} of ${config.yColumn} by ${config.xColumn}`;
    default: {
      const aggWord = AGG_OPTIONS.find((a) => a.id === config.aggregation)?.label ?? config.aggregation;
      const base =
        config.aggregation === 'count'
          ? `Count by ${config.xColumn}`
          : `${aggWord} of ${config.yColumn} by ${config.xColumn}`;
      return config.groupColumn ? `${base} (grouped by ${config.groupColumn})` : base;
    }
  }
}

function ChartExportButton({
  targetRef,
  fileName,
  darkMode,
}: {
  targetRef: React.RefObject<HTMLDivElement | null>;
  fileName: string;
  darkMode: boolean;
}) {
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    const node = targetRef.current;
    if (!node) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(node, {
        backgroundColor: darkMode ? '#0f172a' : '#ffffff',
        pixelRatio: 2,
        cacheBust: true,
      });
      const link = document.createElement('a');
      link.download = `${fileName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'chart'}.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      type="button"
      disabled={exporting}
      onClick={() => void handleExport()}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap disabled:opacity-50"
    >
      <Download className="w-3.5 h-3.5" />
      <span>{exporting ? 'Exporting…' : 'Export PNG'}</span>
    </button>
  );
}

function PinnedChartCard({
  chart,
  result,
  darkMode,
  onRemove,
}: {
  chart: ChartConfig;
  result: PipelineResult;
  darkMode: boolean;
  onRemove: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {chart.title}
          </h3>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {CHART_TYPES.find((t) => t.id === chart.type)?.label}
            {chart.type !== 'heatmap' && chart.type !== 'histogram' && chart.type !== 'scatter' && chart.type !== 'boxplot' && (
              <> · {chart.aggregation}</>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <ChartExportButton targetRef={cardRef} fileName={chart.title} darkMode={darkMode} />
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${chart.title}`}
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div ref={cardRef} className="p-4">
        <ChartRenderer config={chart} rows={result.rows} allColumns={result.columns} darkMode={darkMode} height={290} />
      </div>
    </div>
  );
}

export function ChartsView({
  result,
  darkMode,
  pinnedCharts,
  onPinChart,
  onRemovePinnedChart,
}: ChartsViewProps) {
  const mainChartRef = useRef<HTMLDivElement | null>(null);

  // Detect best default columns from active dataset schema
  const { numericCandidates, categoricalCandidates } = useMemo(() => {
    const num: string[] = [];
    const cat: string[] = [];

    result.columnStats.forEach((col) => {
      if (col.numeric || col.inferredHint === 'numeric') {
        num.push(col.name);
      } else {
        // Also check loosely if at least 60% of first 60 rows parse as numbers
        const sample = result.rows.slice(0, 60);
        let parsed = 0;
        let seen = 0;
        for (const r of sample) {
          const v = r[col.name];
          if (v === null || v === undefined || v === '') continue;
          seen++;
          if (parseNumericLoose(v) !== null) parsed++;
        }
        if (seen >= 3 && parsed / seen >= 0.7 && col.role !== 'id') {
          num.push(col.name);
        }
      }
      if (col.role === 'categorical' || col.role === 'boolean' || col.role === 'datetime') {
        cat.push(col.name);
      }
    });

    return { numericCandidates: num, categoricalCandidates: cat };
  }, [result.columnStats, result.rows]);

  const [chartType, setChartType] = useState<ChartType>('bar');
  const [xColumn, setXColumn] = useState<string>('');
  const [yColumn, setYColumn] = useState<string>('');
  const [groupColumn, setGroupColumn] = useState<string>('');
  const [aggregation, setAggregation] = useState<ChartAggregation>('sum');
  const [bins, setBins] = useState<number>(12);
  const [topN, setTopN] = useState<number>(10);
  const [donut, setDonut] = useState<boolean>(true);
  const [customTitle, setCustomTitle] = useState<string>('');

  // Keep axis selections valid when columns change / dataset swaps
  useEffect(() => {
    if (!xColumn || !result.columns.includes(xColumn)) {
      const nextX =
        chartType === 'scatter' || chartType === 'histogram'
          ? numericCandidates[0] ?? result.columns[0] ?? ''
          : categoricalCandidates[0] ?? result.columns[0] ?? '';
      setXColumn(nextX);
    }
    if (!yColumn || !result.columns.includes(yColumn)) {
      const nextY =
        chartType === 'scatter'
          ? numericCandidates[1] ?? numericCandidates[0] ?? result.columns[1] ?? result.columns[0] ?? ''
          : numericCandidates[0] ?? result.columns[1] ?? result.columns[0] ?? '';
      setYColumn(nextY);
    }
    if (groupColumn && !result.columns.includes(groupColumn)) {
      setGroupColumn('');
    }
  }, [result.columns, numericCandidates, categoricalCandidates, xColumn, yColumn, groupColumn, chartType]);

  const handleSelectChartType = (nextType: ChartType) => {
    setChartType(nextType);
    if (nextType === 'scatter') {
      if (numericCandidates[0]) setXColumn(numericCandidates[0]);
      if (numericCandidates[1] || numericCandidates[0]) setYColumn(numericCandidates[1] ?? numericCandidates[0]);
    } else if (nextType === 'histogram') {
      if (numericCandidates[0]) setXColumn(numericCandidates[0]);
    } else if (nextType === 'boxplot') {
      if (numericCandidates[0]) setYColumn(numericCandidates[0]);
      if (categoricalCandidates[0]) setGroupColumn(categoricalCandidates[0]);
    } else if (nextType === 'line') {
      const dateCol = result.columnStats.find((c) => c.role === 'datetime' || /date|month|year/i.test(c.name))?.name;
      if (dateCol) setXColumn(dateCol);
      if (numericCandidates[0]) setYColumn(numericCandidates[0]);
    }
  };

  const showX = chartType !== 'heatmap';
  const showY = chartType === 'bar' || chartType === 'line' || chartType === 'scatter' || chartType === 'pie' || chartType === 'boxplot';
  const showGroup = chartType === 'bar' || chartType === 'line' || chartType === 'scatter' || chartType === 'boxplot';
  const showAgg = chartType === 'bar' || chartType === 'line' || chartType === 'pie';

  const activeConfig: ChartConfig = useMemo(() => {
    const base: ChartConfig = {
      id: 'builder_active',
      title: '',
      type: chartType,
      xColumn,
      yColumn,
      groupColumn,
      aggregation,
      bins,
      topN,
      donut,
    };
    return {
      ...base,
      title: customTitle.trim() || buildDefaultTitle(base),
    };
  }, [chartType, xColumn, yColumn, groupColumn, aggregation, bins, topN, donut, customTitle]);

  const handlePin = () => {
    onPinChart({
      ...activeConfig,
      id: `chart_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    });
  };

  const selectClass =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';
  const labelClass = 'block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Interactive chart builder
        </h2>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          Explore cleaned data across seven chart types with live aggregation, grouping, tooltips, and PNG export.
        </p>
      </div>

      {/* Builder Control Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        {/* Chart Type Segmented Picker */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit max-w-full overflow-x-auto">
          {CHART_TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleSelectChartType(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                chartType === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Axis, Grouping, and Aggregation Selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          {showX && chartType !== 'boxplot' && (
            <div>
              <label htmlFor="chart-x" className={labelClass}>
                {chartType === 'histogram' ? 'Value column' : 'X-axis'}
              </label>
              <select id="chart-x" value={xColumn} onChange={(e) => setXColumn(e.target.value)} className={selectClass}>
                {result.columns.map((c) => (
                  <option key={c} value={c}>{c} ({result.dtypes[c] ?? 'object'})</option>
                ))}
              </select>
            </div>
          )}

          {showY && (
            <div>
              <label htmlFor="chart-y" className={labelClass}>
                {chartType === 'boxplot' ? 'Numeric value' : chartType === 'pie' ? 'Value column' : 'Y-axis'}
              </label>
              <select
                id="chart-y"
                value={yColumn}
                disabled={showAgg && aggregation === 'count'}
                onChange={(e) => setYColumn(e.target.value)}
                className={`${selectClass} disabled:opacity-45`}
              >
                {result.columns.map((c) => (
                  <option key={c} value={c}>{c} ({result.dtypes[c] ?? 'object'})</option>
                ))}
              </select>
            </div>
          )}

          {showGroup && (
            <div>
              <label htmlFor="chart-group" className={labelClass}>
                Group / color by
              </label>
              <select id="chart-group" value={groupColumn} onChange={(e) => setGroupColumn(e.target.value)} className={selectClass}>
                <option value="">None</option>
                {result.columns.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          )}

          {showAgg && (
            <div>
              <label htmlFor="chart-agg" className={labelClass}>
                Aggregation
              </label>
              <select id="chart-agg" value={aggregation} onChange={(e) => setAggregation(e.target.value as ChartAggregation)} className={selectClass}>
                {AGG_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>{a.label}</option>
                ))}
              </select>
            </div>
          )}

          {chartType === 'histogram' && (
            <div>
              <label htmlFor="chart-bins" className={labelClass}>
                Bins ({bins})
              </label>
              <input
                id="chart-bins"
                type="range"
                min={4}
                max={30}
                value={bins}
                onChange={(e) => setBins(Number(e.target.value))}
                className="w-full accent-blue-700"
              />
            </div>
          )}

          {(chartType === 'bar' || chartType === 'pie' || chartType === 'line') && (
            <div>
              <label htmlFor="chart-topn" className={labelClass}>
                Max categories
              </label>
              <select id="chart-topn" value={topN} onChange={(e) => setTopN(Number(e.target.value))} className={selectClass}>
                {[6, 8, 10, 15, 25, 50].map((n) => (
                  <option key={n} value={n}>Top {n}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[200px]">
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder={`Title: ${buildDefaultTitle(activeConfig)}`}
              aria-label="Custom chart title"
              className="w-full sm:w-72 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            />
            {chartType === 'pie' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={donut}
                  onChange={(e) => setDonut(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
                />
                <span>Donut style</span>
              </label>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePin}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>Pin chart</span>
            </button>
            <ChartExportButton targetRef={mainChartRef} fileName={activeConfig.title} darkMode={darkMode} />
          </div>
        </div>
      </div>

      {/* Main Active Chart Canvas */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div ref={mainChartRef} className="p-5 sm:p-6">
          <div className="mb-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {activeConfig.title}
            </h3>
            <div className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {CHART_TYPES.find((t) => t.id === chartType)?.label}
              <span aria-hidden="true"> · </span>
              {result.cleanedMetrics.rowCount.toLocaleString()} rows
              {showAgg && (
                <>
                  <span aria-hidden="true"> · </span>
                  {AGG_OPTIONS.find((a) => a.id === aggregation)?.label} aggregation
                </>
              )}
            </div>
          </div>
          <ChartRenderer
            config={activeConfig}
            rows={result.rows}
            allColumns={result.columns}
            darkMode={darkMode}
            height={380}
          />
        </div>
      </div>

      {/* Pinned Charts Dashboard Grid */}
      {pinnedCharts.length > 0 && (
        <section className="space-y-3 pt-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pinned charts ({pinnedCharts.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All pinned visualizations update automatically as you clean the dataset.
            </p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {pinnedCharts.map((chart) => (
              <PinnedChartCard
                key={chart.id}
                chart={chart}
                result={result}
                darkMode={darkMode}
                onRemove={() => onRemovePinnedChart(chart.id)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
