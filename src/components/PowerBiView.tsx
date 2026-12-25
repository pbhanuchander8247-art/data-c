import { useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { Check, Copy, Download, ImageDown, Palette } from 'lucide-react';
import type { PipelineResult } from '../engine/types';
import type { ChartConfig } from '../engine/chartAggregations';
import { downloadTextFile, stripExtension } from '../engine/fileIO';
import {
  formatAllDaxFile,
  generateAllPowerBiVisuals,
  generateDaxMeasures,
  generatePowerBiThemeJson,
  generatePowerQueryM,
  generateSchemaRecommendations,
  getPowerBiFieldMappingForChart,
  suggestPowerBiTableName,
  type PowerBiSourceFormat,
  type PowerBiVisualSpec,
} from '../engine/powerBiGenerator';
import { ChartRenderer } from './ChartRenderer';

interface PowerBiViewProps {
  datasetName: string;
  result: PipelineResult;
  darkMode: boolean;
  pinnedCharts: ChartConfig[];
}

function PowerBiChartCard({
  spec,
  result,
  darkMode,
}: {
  spec: PowerBiVisualSpec;
  result: PipelineResult;
  darkMode: boolean;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [exporting, setExporting] = useState(false);

  const handleExportPng = async () => {
    if (!cardRef.current) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(cardRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: darkMode ? '#0f172a' : '#ffffff',
      });
      const slug = spec.config.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      const link = document.createElement('a');
      link.download = `powerbi_${slug || spec.config.type}.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      ref={cardRef}
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
    >
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {spec.config.title}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Power BI: <span className="font-medium text-slate-700 dark:text-slate-300">{spec.pbiVisualName}</span>
            {spec.isPinned && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="text-blue-700 dark:text-blue-400">Pinned from Charts</span>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExportPng()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
        >
          <ImageDown className="w-3.5 h-3.5" />
          <span>{exporting ? 'Saving...' : 'PNG'}</span>
        </button>
      </div>

      <div className="px-3 pt-3 pb-1">
        <ChartRenderer
          config={spec.config}
          rows={result.rows}
          allColumns={result.columns}
          darkMode={darkMode}
          height={250}
        />
      </div>

      <div className="mt-auto px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2">
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
          {spec.fieldWells.map((fw, idx) => (
            <div key={`${fw.well}_${idx}`} className="min-w-0">
              <dt className="inline text-slate-500 dark:text-slate-400">{fw.well}: </dt>
              <dd className="inline font-mono text-slate-800 dark:text-slate-200 break-words">
                {fw.value}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
          {spec.tip}
        </p>
      </div>
    </div>
  );
}

export function PowerBiView({ datasetName, result, darkMode, pinnedCharts }: PowerBiViewProps) {
  const schema = useMemo(
    () => generateSchemaRecommendations(datasetName, result.columnStats, result.cleanedMetrics.rowCount),
    [datasetName, result.columnStats, result.cleanedMetrics.rowCount],
  );

  const [sourceFormat, setSourceFormat] = useState<PowerBiSourceFormat>('xlsx');
  const [filePath, setFilePath] = useState<string>('');
  const [includeDimDate, setIncludeDimDate] = useState<boolean>(true);
  const [tableName, setTableName] = useState<string>(() => suggestPowerBiTableName(datasetName));
  const [metricCol, setMetricCol] = useState<string>('');
  const [dateCol, setDateCol] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [chartFilter, setChartFilter] = useState<'all' | 'pinned'>('all');

  const resolvedTableName = tableName.trim() || suggestPowerBiTableName(datasetName);

  const resolvedMetricCol =
    metricCol && result.columns.includes(metricCol)
      ? metricCol
      : schema.metricColumns[0] ?? '';

  const resolvedDateCol =
    dateCol && result.columns.includes(dateCol)
      ? dateCol
      : schema.dateColumns[0] ?? '';

  const primaryCategoryCol = schema.dimensionCandidates[0]?.column ?? '';
  const primaryIdCol = schema.idColumns[0] ?? '';

  const autoVisuals = useMemo(
    () => generateAllPowerBiVisuals(result, resolvedTableName),
    [result, resolvedTableName],
  );

  const pinnedVisuals = useMemo<PowerBiVisualSpec[]>(
    () =>
      pinnedCharts.map((config) => ({
        id: `pinned_${config.id}`,
        config,
        ...getPowerBiFieldMappingForChart(config, resolvedTableName),
        isPinned: true,
      })),
    [pinnedCharts, resolvedTableName],
  );

  const displayedVisuals =
    chartFilter === 'pinned' ? pinnedVisuals : [...pinnedVisuals, ...autoVisuals];

  const mCode = useMemo(
    () => generatePowerQueryM(datasetName, result, sourceFormat, filePath, includeDimDate),
    [datasetName, result, sourceFormat, filePath, includeDimDate],
  );

  const daxMeasures = useMemo(
    () =>
      generateDaxMeasures(
        resolvedTableName,
        resolvedMetricCol,
        resolvedDateCol,
        primaryCategoryCol,
        primaryIdCol,
      ),
    [resolvedTableName, resolvedMetricCol, resolvedDateCol, primaryCategoryCol, primaryIdCol],
  );

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  };

  const baseName = stripExtension(datasetName);

  const handleDownloadM = () => {
    downloadTextFile(mCode, `${baseName}_power_query.m`, 'text/plain;charset=utf-8;');
  };

  const handleDownloadDax = () => {
    const content = formatAllDaxFile(resolvedTableName, daxMeasures);
    downloadTextFile(content, `${baseName}_measures.dax`, 'text/plain;charset=utf-8;');
  };

  const handleDownloadThemeJson = () => {
    const themeJson = generatePowerBiThemeJson(datasetName);
    downloadTextFile(themeJson, `${baseName}_powerbi_theme.json`, 'application/json;charset=utf-8;');
  };

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const inputClass =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';
  const labelClass = 'block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1';

  return (
    <div className="space-y-8">
      {/* Quick jump navigation */}
      <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800 text-xs">
        <span className="text-slate-500 dark:text-slate-400 mr-1">Jump to:</span>
        {[
          { id: 'pbi-charts', label: `All charts (${displayedVisuals.length})` },
          { id: 'pbi-m-code', label: 'Power Query (M)' },
          { id: 'pbi-dax', label: `DAX measures (${daxMeasures.length})` },
          { id: 'pbi-schema', label: 'Schema & setup' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => scrollToSection(item.id)}
            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium text-slate-700 dark:text-slate-300 transition-colors"
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. All Charts & Visual Blueprint Section */}
      <section id="pbi-charts" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              All charts for Power BI
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Live previews of all chart types mapped to exact Power BI Desktop visuals and field wells using your cleaned columns.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {pinnedVisuals.length > 0 && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setChartFilter('all')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    chartFilter === 'all'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  All ({pinnedVisuals.length + autoVisuals.length})
                </button>
                <button
                  type="button"
                  onClick={() => setChartFilter('pinned')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    chartFilter === 'pinned'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Pinned ({pinnedVisuals.length})
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={handleDownloadThemeJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Theme .json</span>
            </button>
          </div>
        </div>

        {displayedVisuals.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No eligible columns found to generate charts yet. Load a dataset with numeric or categorical columns.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {displayedVisuals.map((spec) => (
              <PowerBiChartCard
                key={spec.id}
                spec={spec}
                result={result}
                darkMode={darkMode}
              />
            ))}
          </div>
        )}
      </section>

      {/* 2. Power Query (M Code) Section */}
      <section id="pbi-m-code" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Power Query (M) connection script
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Tailored to all {result.columns.length} columns and exact Pandas data types for Power BI Desktop and Service.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void copyText('m_code', mCode)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              {copiedId === 'm_code' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'm_code' ? 'Copied' : 'Copy M code'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadM}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download .m</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <span className={labelClass}>Exported source file type</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {([
                { id: 'xlsx', label: 'Excel (.xlsx)' },
                { id: 'csv', label: 'CSV (.csv)' },
              ] as const).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setSourceFormat(fmt.id)}
                  className={`py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    sourceFormat === fmt.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="pbi-filepath" className={labelClass}>
              Local / OneDrive file path (optional)
            </label>
            <input
              id="pbi-filepath"
              type="text"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder={
                sourceFormat === 'xlsx'
                  ? `C:\\Data\\${baseName}_cleaned.xlsx`
                  : `C:\\Data\\${baseName}_cleaned.csv`
              }
              className={inputClass}
            />
          </div>

          <label className="flex items-center gap-2.5 pb-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeDimDate}
              onChange={(e) => setIncludeDimDate(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
            />
            <span>Include optional DimDate calendar M query</span>
          </label>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
          <div className="px-4 py-2 border-b border-slate-800 text-xs font-mono text-slate-400">
            {baseName}_power_query.m
          </div>
          <pre className="p-4 text-xs sm:text-[13px] font-mono leading-relaxed overflow-x-auto clean-scroll max-h-[380px]">
            <code>{mCode}</code>
          </pre>
        </div>
      </section>

      {/* 3. DAX Measures Library */}
      <section id="pbi-dax" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              DAX measure snippets
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Ready-to-paste formulas for Year-over-Year growth, YTD, running totals, moving averages, and null-rate monitoring.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void copyText('dax_all', formatAllDaxFile(resolvedTableName, daxMeasures))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              {copiedId === 'dax_all' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'dax_all' ? 'Copied all' : 'Copy all DAX'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadDax}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download .dax</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="pbi-table" className={labelClass}>Power BI table name</label>
            <input
              id="pbi-table"
              type="text"
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="pbi-metric" className={labelClass}>Primary numeric measure column</label>
            <select id="pbi-metric" value={resolvedMetricCol} onChange={(e) => setMetricCol(e.target.value)} className={inputClass}>
              <option value="">None</option>
              {result.columns.map((c) => (
                <option key={c} value={c}>{c} ({result.dtypes[c] ?? 'object'})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pbi-date" className={labelClass}>Primary date column</label>
            <select id="pbi-date" value={resolvedDateCol} onChange={(e) => setDateCol(e.target.value)} className={inputClass}>
              <option value="">None</option>
              {result.columns.map((c) => (
                <option key={c} value={c}>{c} ({result.dtypes[c] ?? 'object'})</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {daxMeasures.map((m) => (
            <div
              key={m.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
            >
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {m.name}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {m.category}
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono">Format: {m.formatHint}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText(m.id, m.code)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 shrink-0"
                >
                  {copiedId === m.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedId === m.id ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <p className="px-4 pt-2.5 text-xs text-slate-600 dark:text-slate-400">
                {m.description}
              </p>
              <pre className="m-3 p-3 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto clean-scroll flex-1">
                <code>{m.code}</code>
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Star Schema & Relationship Recommendations */}
      <section id="pbi-schema" className="space-y-4 scroll-mt-20">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Schema &amp; relationship recommendations
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Suggested star-schema relationships derived from detected dates, keys, metrics, and categorical columns.
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 clean-scroll">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold">
              <tr>
                <th className="px-4 py-3">Dimension table</th>
                <th className="px-4 py-3">Fact table join</th>
                <th className="px-4 py-3">Cardinality</th>
                <th className="px-4 py-3">Filter direction</th>
                <th className="px-4 py-3">Rationale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {schema.relationships.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                    Load a dataset with date or categorical columns to see star-schema join suggestions.
                  </td>
                </tr>
              ) : (
                schema.relationships.map((rel, idx) => (
                  <tr key={`${rel.fromTable}_${rel.toColumn}_${idx}`}>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {rel.fromTable}[{rel.fromColumn}]
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {rel.toTable}[{rel.toColumn}]
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {rel.cardinality}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {rel.crossFilter}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                      {rel.rationale}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Ingestion Setup Checklist */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Power BI Desktop &amp; Service setup checklist
          </h3>
          <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-400 list-decimal list-inside leading-relaxed">
            <li>
              Export the cleaned file via <strong className="text-slate-900 dark:text-slate-200">Export → Excel (.xlsx)</strong> or <strong className="text-slate-900 dark:text-slate-200">CSV</strong> and save it to a shared folder, OneDrive, or SharePoint library.
            </li>
            <li>
              Optionally import the <strong className="text-slate-900 dark:text-slate-200">Theme .json</strong> file via <strong className="text-slate-900 dark:text-slate-200">View → Themes → Browse for themes</strong> to match chart colors automatically.
            </li>
            <li>
              In Power BI Desktop, open <strong className="text-slate-900 dark:text-slate-200">Home → Get data → Blank query → Advanced Editor</strong> and paste the downloaded <code className="font-mono">.m</code> script (updating the file path if needed).
            </li>
            <li>
              If using time-intelligence DAX measures, create the <code className="font-mono">DimDate</code> query and select <strong className="text-slate-900 dark:text-slate-200">Table tools → Mark as date table</strong> on <code className="font-mono">DimDate[Date]</code>.
            </li>
            <li>
              In <strong className="text-slate-900 dark:text-slate-200">Model view</strong>, configure the recommended one-to-many (<code className="font-mono">1:*</code>) single-direction relationships above, then recreate each visual above using its exact field wells.
            </li>
            <li>
              Add measures via <strong className="text-slate-900 dark:text-slate-200">Modeling → New measure</strong>, apply each suggested format string, then publish to <strong className="text-slate-900 dark:text-slate-200">Power BI Service</strong> and enable scheduled refresh.
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
