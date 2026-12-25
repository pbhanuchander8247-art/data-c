import { useMemo, useState } from 'react';
import { Plus, Trash2, Wand2, X } from 'lucide-react';
import type {
  CleaningStep,
  ColumnStats,
  CustomKpiDefinition,
  CustomKpiMetric,
  PipelineResult,
} from '../engine/types';
import { createStepId, formatBytes, formatNumber } from '../utils/format';

interface MetricsViewProps {
  result: PipelineResult;
  customKpis: CustomKpiDefinition[];
  isRunning: boolean;
  onAddCustomKpi: (kpi: CustomKpiDefinition) => void;
  onRemoveCustomKpi: (id: string) => void;
  onQuickAction: (step: CleaningStep) => void;
}

interface ComputedKpi {
  id: string;
  label: string;
  value: string;
  subtext: string;
  isCustom: boolean;
}

const METRIC_LABELS: Record<CustomKpiMetric, string> = {
  sum: 'Sum',
  mean: 'Mean',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  std: 'Std dev',
  iqr: 'IQR',
  count: 'Non-null count',
  nunique: 'Unique values',
  null_pct: 'Null %',
  mode: 'Mode',
};

function fmtStat(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (Math.abs(val) >= 1000) {
    return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return val.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

function humanizeColumn(name: string): string {
  return name
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function computeCustomKpiValue(
  def: CustomKpiDefinition,
  colMap: Map<string, ColumnStats>,
): ComputedKpi {
  const col = colMap.get(def.column);
  if (!col) {
    return {
      id: def.id,
      label: def.label,
      value: '—',
      subtext: `Column '${def.column}' not found`,
      isCustom: true,
    };
  }

  switch (def.metric) {
    case 'sum':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.sum) : 'N/A',
        subtext: col.numeric ? `Sum · ${col.name}` : `Not numeric · ${col.name}`,
        isCustom: true,
      };
    case 'mean':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.mean) : 'N/A',
        subtext: col.numeric ? `Mean · ${col.name}` : `Not numeric · ${col.name}`,
        isCustom: true,
      };
    case 'median':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.median) : 'N/A',
        subtext: col.numeric ? `Median · ${col.name}` : `Not numeric · ${col.name}`,
        isCustom: true,
      };
    case 'min':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.min) : (col.dateRange?.min ?? 'N/A'),
        subtext: `Min · ${col.name}`,
        isCustom: true,
      };
    case 'max':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.max) : (col.dateRange?.max ?? 'N/A'),
        subtext: `Max · ${col.name}`,
        isCustom: true,
      };
    case 'std':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.std) : 'N/A',
        subtext: col.numeric ? `Std dev · ${col.name}` : `Not numeric · ${col.name}`,
        isCustom: true,
      };
    case 'iqr':
      return {
        id: def.id,
        label: def.label,
        value: col.numeric ? fmtStat(col.numeric.iqr) : 'N/A',
        subtext: col.numeric
          ? `Q1 ${fmtStat(col.numeric.q1)} – Q3 ${fmtStat(col.numeric.q3)}`
          : `Not numeric · ${col.name}`,
        isCustom: true,
      };
    case 'count':
      return {
        id: def.id,
        label: def.label,
        value: formatNumber(col.nonNullCount),
        subtext: `${col.nullCount.toLocaleString()} null · ${col.name}`,
        isCustom: true,
      };
    case 'nunique':
      return {
        id: def.id,
        label: def.label,
        value: formatNumber(col.uniqueCount),
        subtext: `Unique values · ${col.name}`,
        isCustom: true,
      };
    case 'null_pct':
      return {
        id: def.id,
        label: def.label,
        value: `${col.nullPct}%`,
        subtext: `${col.nullCount.toLocaleString()} missing · ${col.name}`,
        isCustom: true,
      };
    case 'mode':
      return {
        id: def.id,
        label: def.label,
        value: col.mode ? col.mode.value : '—',
        subtext: col.mode ? `${col.mode.count} rows (${col.mode.pct}%) · ${col.name}` : col.name,
        isCustom: true,
      };
  }
}

function RangeBar({ numeric }: { numeric: NonNullable<ColumnStats['numeric']> }) {
  const min = numeric.min ?? 0;
  const max = numeric.max ?? 0;
  const span = max - min;
  if (span <= 0) {
    return <div className="h-2 w-24 rounded-full bg-slate-200 dark:bg-slate-700" />;
  }
  const q1Pct = Math.max(0, Math.min(100, (((numeric.q1 ?? min) - min) / span) * 100));
  const q3Pct = Math.max(q1Pct, Math.min(100, (((numeric.q3 ?? max) - min) / span) * 100));
  const medPct = Math.max(0, Math.min(100, (((numeric.median ?? min) - min) / span) * 100));

  return (
    <div
      className="relative h-2.5 w-28 flex items-center"
      title={`Min ${fmtStat(min)} · Q1 ${fmtStat(numeric.q1)} · Median ${fmtStat(numeric.median)} · Q3 ${fmtStat(numeric.q3)} · Max ${fmtStat(max)}`}
    >
      <div className="absolute inset-x-0 h-px bg-slate-300 dark:bg-slate-600" />
      <div
        className="absolute h-2 rounded-sm bg-blue-600/25 dark:bg-blue-400/30 border border-blue-600/70 dark:border-blue-400/70"
        style={{ left: `${q1Pct}%`, width: `${Math.max(3, q3Pct - q1Pct)}%` }}
      />
      <div
        className="absolute w-0.5 h-3 bg-blue-700 dark:bg-blue-300"
        style={{ left: `${medPct}%` }}
      />
    </div>
  );
}

export function MetricsView({
  result,
  customKpis,
  isRunning,
  onAddCustomKpi,
  onRemoveCustomKpi,
  onQuickAction,
}: MetricsViewProps) {
  const [showBuilder, setShowBuilder] = useState(false);
  const [kpiCol, setKpiCol] = useState<string>('');
  const [kpiMetric, setKpiMetric] = useState<CustomKpiMetric>('mean');
  const [kpiLabel, setKpiLabel] = useState<string>('');

  const resolvedKpiCol = kpiCol && result.columns.includes(kpiCol) ? kpiCol : result.columns[0] ?? '';

  const colMap = useMemo(() => {
    const map = new Map<string, ColumnStats>();
    result.columnStats.forEach((c) => map.set(c.name, c));
    return map;
  }, [result.columnStats]);

  const numericCols = useMemo(
    () => result.columnStats.filter((c) => c.numeric !== undefined && c.numeric !== null),
    [result.columnStats],
  );

  const categoricalCols = useMemo(
    () =>
      result.columnStats.filter(
        (c) => (c.role === 'categorical' || c.role === 'boolean') && c.topValues.length > 0,
      ),
    [result.columnStats],
  );

  const pendingNumericHints = useMemo(
    () => result.columnStats.filter((c) => !c.numeric && c.inferredHint === 'numeric'),
    [result.columnStats],
  );

  // Dynamically synthesize up to 6 schema-driven KPI cards from actual detected roles
  const autoKpis = useMemo<ComputedKpi[]>(() => {
    const cards: ComputedKpi[] = [];

    // Up to 2 numeric columns: show Mean (with Sum & IQR subtext)
    numericCols.slice(0, 2).forEach((col) => {
      if (!col.numeric) return;
      cards.push({
        id: `auto_num_${col.name}`,
        label: `Avg ${humanizeColumn(col.name)}`,
        value: fmtStat(col.numeric.mean),
        subtext: `Sum ${fmtStat(col.numeric.sum)} · IQR ${fmtStat(col.numeric.iqr)}`,
        isCustom: false,
      });
    });

    // Boolean column true rate
    const boolCol = result.columnStats.find((c) => c.role === 'boolean' && c.nonNullCount > 0);
    if (boolCol) {
      const trueEntry = boolCol.topValues.find(
        (tv) => ['true', 'yes', '1', 'y', 't'].includes(tv.value.toLowerCase()),
      );
      const pct = trueEntry ? trueEntry.pct : 0;
      cards.push({
        id: `auto_bool_${boolCol.name}`,
        label: `${humanizeColumn(boolCol.name)} rate`,
        value: `${pct}%`,
        subtext: `${trueEntry?.count ?? 0} of ${boolCol.nonNullCount} non-null true`,
        isCustom: false,
      });
    }

    // Datetime column span
    const dateCol = result.columnStats.find((c) => c.dateRange?.min && c.dateRange?.max);
    if (dateCol?.dateRange) {
      cards.push({
        id: `auto_date_${dateCol.name}`,
        label: `${humanizeColumn(dateCol.name)} span`,
        value: `${dateCol.dateRange.min}`,
        subtext: `Through ${dateCol.dateRange.max}`,
        isCustom: false,
      });
    }

    // Fill remaining slots up to 6 with categorical mode / completeness stats
    categoricalCols
      .filter((c) => c.role === 'categorical' && c.mode)
      .slice(0, 3)
      .forEach((col) => {
        if (cards.length >= 6 || !col.mode) return;
        cards.push({
          id: `auto_cat_${col.name}`,
          label: `Top ${humanizeColumn(col.name)}`,
          value: col.mode.value,
          subtext: `${col.mode.pct}% share · ${col.uniqueCount} unique`,
          isCustom: false,
        });
      });

    // If very few typed columns exist yet, include dataset completeness card
    if (cards.length < 4) {
      const completeness = Math.max(0, Math.round((100 - result.cleanedMetrics.missingPct) * 10) / 10);
      cards.push({
        id: 'auto_completeness',
        label: 'Completeness',
        value: `${completeness}%`,
        subtext: `${formatNumber(result.cleanedMetrics.missingCells)} missing cells`,
        isCustom: false,
      });
    }

    return cards.slice(0, 6);
  }, [numericCols, categoricalCols, result.columnStats, result.cleanedMetrics]);

  const computedCustomKpis = useMemo<ComputedKpi[]>(
    () => customKpis.map((def) => computeCustomKpiValue(def, colMap)),
    [customKpis, colMap],
  );

  const handleCreateCustomKpi = () => {
    if (!resolvedKpiCol) return;
    const label = kpiLabel.trim() || `${METRIC_LABELS[kpiMetric]} ${humanizeColumn(resolvedKpiCol)}`;
    onAddCustomKpi({
      id: `kpi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      column: resolvedKpiCol,
      metric: kpiMetric,
    });
    setKpiLabel('');
    setShowBuilder(false);
  };

  const orig = result.originalMetrics;
  const cur = result.cleanedMetrics;

  return (
    <div className="space-y-8">
      {/* 1. Key Dataset Summary Statistics */}
      <section aria-labelledby="overview-metrics-heading">
        <div className="mb-3">
          <h2 id="overview-metrics-heading" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Dataset summary statistics
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Calculated immediately on upload and refreshed after every Pandas transformation.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          {[
            { label: 'Total rows', before: formatNumber(orig.rowCount), after: formatNumber(cur.rowCount), changed: orig.rowCount !== cur.rowCount },
            { label: 'Columns', before: formatNumber(orig.colCount), after: formatNumber(cur.colCount), changed: orig.colCount !== cur.colCount },
            { label: 'Memory usage', before: formatBytes(orig.memoryBytes), after: formatBytes(cur.memoryBytes), changed: orig.memoryBytes !== cur.memoryBytes },
            { label: 'Missing values', before: formatNumber(orig.missingCells), after: formatNumber(cur.missingCells), changed: orig.missingCells !== cur.missingCells, goodIfLower: true, numBefore: orig.missingCells, numAfter: cur.missingCells },
            { label: 'Null percentage', before: `${orig.missingPct}%`, after: `${cur.missingPct}%`, changed: orig.missingPct !== cur.missingPct, goodIfLower: true, numBefore: orig.missingPct, numAfter: cur.missingPct },
            { label: 'Duplicate rows', before: formatNumber(orig.duplicateRows), after: formatNumber(cur.duplicateRows), changed: orig.duplicateRows !== cur.duplicateRows, goodIfLower: true, numBefore: orig.duplicateRows, numAfter: cur.duplicateRows },
          ].map((stat) => {
            const improved = stat.goodIfLower && stat.numAfter !== undefined && stat.numBefore !== undefined && stat.numAfter < stat.numBefore;
            const worsened = stat.goodIfLower && stat.numAfter !== undefined && stat.numBefore !== undefined && stat.numAfter > stat.numBefore;
            return (
              <div key={stat.label} className="px-4 py-3.5">
                <div className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">{stat.label}</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {!stat.changed ? (
                    stat.after
                  ) : (
                    <span>
                      <span className="text-slate-400 font-normal text-xs">{stat.before}</span>
                      <span className="mx-1 text-slate-400 font-normal" aria-hidden="true">→</span>
                      <span className={improved ? 'text-emerald-700 dark:text-emerald-400' : worsened ? 'text-amber-700 dark:text-amber-400' : ''}>
                        {stat.after}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Dynamic Schema-Driven & Custom KPI Cards */}
      <section aria-labelledby="kpi-cards-heading">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 id="kpi-cards-heading" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              KPI metric cards
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Generated automatically from detected column types. Pin custom metrics for any column.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowBuilder((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            {showBuilder ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showBuilder ? 'Close builder' : 'Add custom KPI'}</span>
          </button>
        </div>

        {showBuilder && (
          <div className="mb-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label htmlFor="custom-kpi-col" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Column
              </label>
              <select
                id="custom-kpi-col"
                value={resolvedKpiCol}
                onChange={(e) => setKpiCol(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                {result.columns.map((c) => (
                  <option key={c} value={c}>{c} ({result.dtypes[c] ?? 'object'})</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="custom-kpi-metric" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Statistic
              </label>
              <select
                id="custom-kpi-metric"
                value={kpiMetric}
                onChange={(e) => setKpiMetric(e.target.value as CustomKpiMetric)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                {(Object.keys(METRIC_LABELS) as CustomKpiMetric[]).map((m) => (
                  <option key={m} value={m}>{METRIC_LABELS[m]}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="custom-kpi-label" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Custom label (optional)
              </label>
              <input
                id="custom-kpi-label"
                type="text"
                value={kpiLabel}
                onChange={(e) => setKpiLabel(e.target.value)}
                placeholder={`${METRIC_LABELS[kpiMetric]} ${humanizeColumn(resolvedKpiCol)}`}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              disabled={!resolvedKpiCol}
              onClick={handleCreateCustomKpi}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
            >
              Pin metric card
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...autoKpis, ...computedCustomKpis].map((kpi) => (
            <div
              key={kpi.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 flex flex-col justify-between gap-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                  {kpi.label}
                  {kpi.isCustom && (
                    <span className="text-slate-400 dark:text-slate-500"> · Custom</span>
                  )}
                </div>
                {kpi.isCustom && (
                  <button
                    type="button"
                    onClick={() => onRemoveCustomKpi(kpi.id)}
                    aria-label={`Remove ${kpi.label}`}
                    className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-slate-100 truncate" title={kpi.value}>
                {kpi.value}
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                {kpi.subtext}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Numeric Column Summaries */}
      <section aria-labelledby="numeric-summary-heading">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 id="numeric-summary-heading" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Numeric column summaries
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Mean, median, standard deviation, min, max, interquartile range (IQR), and IQR outlier counts.
            </p>
          </div>

          {pendingNumericHints.length > 0 && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() =>
                onQuickAction({
                  id: createStepId(),
                  type: 'auto_cast',
                  label: 'Auto-cast numeric, boolean & datetime columns',
                  enabled: true,
                  params: {},
                  appliedAt: Date.now(),
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Cast {pendingNumericHints.length} detected numeric column(s)</span>
            </button>
          )}
        </div>

        {numericCols.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-8 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No numeric columns are cast yet.
              {pendingNumericHints.length > 0
                ? ` Detected ${pendingNumericHints.map((c) => c.name).join(', ')} as numeric strings.`
                : ' Cast any numeric column from the left sidebar to unlock distribution stats.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 clean-scroll">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold">
                <tr>
                  <th className="px-4 py-3">Column</th>
                  <th className="px-3 py-3 text-right">Mean</th>
                  <th className="px-3 py-3 text-right">Median</th>
                  <th className="px-3 py-3 text-right">Std dev</th>
                  <th className="px-3 py-3 text-right">Min</th>
                  <th className="px-3 py-3 text-right">Max</th>
                  <th className="px-3 py-3 text-right">IQR (Q3−Q1)</th>
                  <th className="px-3 py-3 text-right">Outliers</th>
                  <th className="px-4 py-3">Spread</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                {numericCols.map((col) => {
                  const n = col.numeric!;
                  return (
                    <tr key={col.name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{col.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {col.dtype} · {col.nullPct}% null
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right text-slate-900 dark:text-slate-100">{fmtStat(n.mean)}</td>
                      <td className="px-3 py-3 text-right text-slate-800 dark:text-slate-200">{fmtStat(n.median)}</td>
                      <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-400">{fmtStat(n.std)}</td>
                      <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-400">{fmtStat(n.min)}</td>
                      <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-400">{fmtStat(n.max)}</td>
                      <td className="px-3 py-3 text-right text-slate-900 dark:text-slate-100">{fmtStat(n.iqr)}</td>
                      <td className="px-3 py-3 text-right">
                        <span className={n.outlierCount > 0 ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-slate-400'}>
                          {n.outlierCount}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <RangeBar numeric={n} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4. Categorical Column Summaries */}
      <section aria-labelledby="categorical-summary-heading">
        <div className="mb-3">
          <h2 id="categorical-summary-heading" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Categorical column summaries
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Unique value counts, mode distributions, and top frequency breakdowns.
          </p>
        </div>

        {categoricalCols.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No categorical or boolean columns detected in the current schema.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {categoricalCols.map((col) => (
              <div
                key={col.name}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                  <div className="min-w-0">
                    <h3 className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {col.name}
                    </h3>
                    <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {col.uniqueCount.toLocaleString()} unique · {col.nullPct}% null
                    </div>
                  </div>
                  {col.mode && (
                    <div className="text-right shrink-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Mode</div>
                      <div className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate max-w-[110px]" title={col.mode.value}>
                        {col.mode.value} ({col.mode.pct}%)
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {col.topValues.slice(0, 5).map((tv, idx) => (
                    <div key={tv.value} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs font-mono">
                        <span className={`truncate ${idx === 0 ? 'font-medium text-slate-900 dark:text-slate-100' : 'text-slate-700 dark:text-slate-300'}`} title={tv.value}>
                          {tv.value}
                        </span>
                        <span className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {tv.count.toLocaleString()} ({tv.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${idx === 0 ? 'bg-blue-700 dark:bg-blue-500' : 'bg-slate-400 dark:bg-slate-500'}`}
                          style={{ width: `${Math.min(100, Math.max(2, tv.pct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
