import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  X,
} from 'lucide-react';
import type { PipelineResult } from '../engine/types';
import type { ChartConfig } from '../engine/chartAggregations';
import {
  downloadTextFile,
  serializeCsvFallback,
  stripExtension,
} from '../engine/fileIO';
import { pyodideEngine } from '../engine/pyodideEngine';
import {
  EXPORT_THEME_COLORS,
  exportFormattedExcel,
  type ExportThemePreset,
} from '../engine/excelExport';
import {
  buildDataQualityNotes,
  captureChartSnapshots,
  downloadPdfReport,
  generateHtmlReport,
  getReportChartConfigs,
  type ChartSnapshot,
} from '../engine/reportGenerator';
import { generatePowerQueryM } from '../engine/powerBiGenerator';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  datasetName: string;
  result: PipelineResult;
  pinnedCharts: ChartConfig[];
  pythonScript: string;
  isPyodideReady: boolean;
}

type ExportTask = 'csv' | 'excel' | 'pdf' | 'html' | null;

export function ExportModal({
  open,
  onClose,
  datasetName,
  result,
  pinnedCharts,
  pythonScript,
  isPyodideReady,
}: ExportModalProps) {
  const [protectFormulas, setProtectFormulas] = useState(true);
  const [includeSummarySheets, setIncludeSummarySheets] = useState(true);
  const [includeLogSheet, setIncludeLogSheet] = useState(true);
  const [includeChartsInReport, setIncludeChartsInReport] = useState(true);
  const [exportTheme, setExportTheme] = useState<ExportThemePreset>('slate');
  const [zebraStriping, setZebraStriping] = useState(true);
  const [wrapText, setWrapText] = useState(false);
  const [decimalPlaces, setDecimalPlaces] = useState<0 | 2 | 4>(2);
  const [missingDisplay, setMissingDisplay] = useState<'blank' | 'N/A' | '0'>('blank');
  const [pdfPageSize, setPdfPageSize] = useState<'a4' | 'letter'>('a4');
  const [pdfOrientation, setPdfOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [pdfPreviewRows, setPdfPreviewRows] = useState<0 | 25 | 50 | 100>(25);
  const [busyTask, setBusyTask] = useState<ExportTask>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedCsv, setCopiedCsv] = useState(false);

  if (!open) return null;

  const baseName = stripExtension(datasetName);
  const reportChartConfigs = getReportChartConfigs(result, pinnedCharts);

  const handleDownloadCsv = async () => {
    setErrorMessage(null);
    setBusyTask('csv');
    try {
      const csvText = isPyodideReady
        ? await pyodideEngine.exportCsv(result.columns, result.rows, protectFormulas)
        : serializeCsvFallback(result.columns, result.rows, protectFormulas);
      downloadTextFile(csvText, `${baseName}_cleaned.csv`, 'text/csv;charset=utf-8;');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to export CSV.');
    } finally {
      setBusyTask(null);
      setStatusMessage(null);
    }
  };

  const handleCopyCsv = async () => {
    const csvText = isPyodideReady
      ? await pyodideEngine.exportCsv(result.columns, result.rows, protectFormulas)
      : serializeCsvFallback(result.columns, result.rows, protectFormulas);
    await navigator.clipboard.writeText(csvText);
    setCopiedCsv(true);
    setTimeout(() => setCopiedCsv(false), 2000);
  };

  const handleDownloadExcel = async () => {
    setErrorMessage(null);
    setBusyTask('excel');
    setStatusMessage('Formatting Excel worksheets and column widths...');
    try {
      await exportFormattedExcel(result, {
        fileName: `${baseName}_cleaned.xlsx`,
        datasetName,
        includeSummarySheets,
        includeLogSheet,
        protectFormulas,
        theme: exportTheme,
        zebraStriping,
        wrapText,
        decimalPlaces,
        missingDisplay,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to export Excel workbook.');
    } finally {
      setBusyTask(null);
      setStatusMessage(null);
    }
  };

  const handleDownloadPdfReport = async () => {
    setErrorMessage(null);
    setBusyTask('pdf');
    try {
      const notes = buildDataQualityNotes(result);
      let snapshots: ChartSnapshot[] = [];
      if (includeChartsInReport && reportChartConfigs.length > 0) {
        setStatusMessage(`Capturing ${reportChartConfigs.length} chart snapshot(s)...`);
        snapshots = await captureChartSnapshots(result, reportChartConfigs);
      }
      setStatusMessage('Building PDF report...');
      downloadPdfReport(datasetName, `${baseName}_report.pdf`, result, notes, snapshots, {
        pageSize: pdfPageSize,
        orientation: pdfOrientation,
        theme: exportTheme,
        previewRowCount: pdfPreviewRows,
        includeLog: includeLogSheet,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate PDF report.');
    } finally {
      setBusyTask(null);
      setStatusMessage(null);
    }
  };

  const handleDownloadHtmlReport = async () => {
    setErrorMessage(null);
    setBusyTask('html');
    try {
      const notes = buildDataQualityNotes(result);
      let snapshots: ChartSnapshot[] = [];
      if (includeChartsInReport && reportChartConfigs.length > 0) {
        setStatusMessage(`Capturing ${reportChartConfigs.length} chart snapshot(s)...`);
        snapshots = await captureChartSnapshots(result, reportChartConfigs);
      }
      setStatusMessage('Generating standalone HTML report...');
      const html = generateHtmlReport(datasetName, result, notes, snapshots, pythonScript);
      downloadTextFile(html, `${baseName}_report.html`, 'text/html;charset=utf-8;');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate HTML report.');
    } finally {
      setBusyTask(null);
      setStatusMessage(null);
    }
  };

  const handleDownloadScript = () => {
    downloadTextFile(pythonScript, `${baseName}_clean.py`, 'text/x-python;charset=utf-8;');
  };

  const handleDownloadPowerQuery = () => {
    const mCode = generatePowerQueryM(datasetName, result, 'xlsx', '', true);
    downloadTextFile(mCode, `${baseName}_power_query.m`, 'text/plain;charset=utf-8;');
  };

  const isBusy = busyTask !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl max-h-[90vh] overflow-y-auto clean-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="export-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Export data &amp; reports
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {result.cleanedMetrics.rowCount.toLocaleString()} rows · {result.cleanedMetrics.colCount} columns · {result.cleanedMetrics.missingPct}% null
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-5">
          {/* Excel & PDF Formatting Controls */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Excel &amp; PDF formatting
            </div>

            {/* Color Theme Swatches */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-600 dark:text-slate-400">Header color theme</span>
              <div className="flex items-center gap-1.5">
                {(['slate', 'cobalt', 'teal', 'emerald'] as const).map((t) => {
                  const cfg = EXPORT_THEME_COLORS[t];
                  const active = exportTheme === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setExportTheme(t)}
                      aria-pressed={active}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-slate-900 dark:border-slate-100 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-900'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: cfg.hex }}
                        aria-hidden="true"
                      />
                      <span>{cfg.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Grid Controls */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Excel decimals
                </label>
                <select
                  value={decimalPlaces}
                  onChange={(e) => setDecimalPlaces(Number(e.target.value) as 0 | 2 | 4)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>0 (1,234)</option>
                  <option value={2}>2 (1,234.56)</option>
                  <option value={4}>4 (1,234.5678)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Excel nulls
                </label>
                <select
                  value={missingDisplay}
                  onChange={(e) => setMissingDisplay(e.target.value as 'blank' | 'N/A' | '0')}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value="blank">Blank</option>
                  <option value="N/A">N/A</option>
                  <option value="0">0</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  PDF paper
                </label>
                <select
                  value={`${pdfPageSize}_${pdfOrientation}`}
                  onChange={(e) => {
                    const [sz, ori] = e.target.value.split('_') as ['a4' | 'letter', 'portrait' | 'landscape'];
                    setPdfPageSize(sz);
                    setPdfOrientation(ori);
                  }}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="a4_portrait">A4 Portrait</option>
                  <option value="a4_landscape">A4 Landscape</option>
                  <option value="letter_portrait">Letter Portrait</option>
                  <option value="letter_landscape">Letter Landscape</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  PDF data rows
                </label>
                <select
                  value={pdfPreviewRows}
                  onChange={(e) => setPdfPreviewRows(Number(e.target.value) as 0 | 25 | 50 | 100)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>None</option>
                  <option value={25}>First 25</option>
                  <option value={50}>First 50</option>
                  <option value={100}>First 100</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={zebraStriping}
                  onChange={(e) => setZebraStriping(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
                />
                <span>Zebra striping</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wrapText}
                  onChange={(e) => setWrapText(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
                />
                <span>Wrap Excel text</span>
              </label>
            </div>
          </div>

          {/* Content Options */}
          <div className="space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSummarySheets}
                onChange={(e) => setIncludeSummarySheets(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-700"
              />
              <span>
                <span className="font-medium text-slate-900 dark:text-slate-100 block">
                  Include Summary Metrics &amp; Categorical Stats sheets in Excel
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Adds Before/After overview, numeric IQR table, and mode frequency breakdown
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeLogSheet}
                onChange={(e) => setIncludeLogSheet(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-700"
              />
              <span>
                <span className="font-medium text-slate-900 dark:text-slate-100 block">
                  Include Cleaning Log &amp; schema in Excel &amp; PDF
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Documents Pandas dtypes and every applied transformation step
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeChartsInReport}
                onChange={(e) => setIncludeChartsInReport(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-700"
              />
              <span>
                <span className="font-medium text-slate-900 dark:text-slate-100 block">
                  Embed chart snapshots in PDF &amp; HTML reports
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {pinnedCharts.length > 0
                    ? `Uses your ${pinnedCharts.length} pinned chart(s)`
                    : `Auto-captures ${reportChartConfigs.length} summary chart(s) from detected columns`}
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={protectFormulas}
                onChange={(e) => setProtectFormulas(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-700"
              />
              <span>
                <span className="font-medium text-slate-900 dark:text-slate-100 block">
                  Protect CSV &amp; Excel text against formula injection
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Prefixes text cells starting with =, +, -, or @ with a single quote
                </span>
              </span>
            </label>
          </div>

          {statusMessage && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-900/60">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 border border-red-200 dark:border-red-900/60">
              {errorMessage}
            </div>
          )}

          {/* Export Datasets */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-2.5">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Dataset downloads
            </div>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleDownloadExcel()}
              className="w-full flex items-center justify-between px-4 py-3 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium transition-colors"
            >
              <span className="inline-flex items-center gap-2.5">
                {busyTask === 'excel' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
                <span>Export formatted Excel (.xlsx)</span>
              </span>
              <span className="text-xs opacity-85 font-mono">Styled headers · auto-width</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleDownloadCsv()}
              className="w-full flex items-center justify-between px-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-900 dark:text-slate-100 text-sm font-medium transition-colors"
            >
              <span className="inline-flex items-center gap-2.5">
                {busyTask === 'csv' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span>Download cleaned CSV</span>
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {isPyodideReady ? 'df.to_csv()' : '.csv'}
              </span>
            </button>
          </div>

          {/* Comprehensive Reports */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-2.5">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Comprehensive reports
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleDownloadPdfReport()}
                className="flex items-center justify-between px-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-900 dark:text-slate-100 text-sm font-medium transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  {busyTask === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
                  <span>PDF report</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">.pdf</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleDownloadHtmlReport()}
                className="flex items-center justify-between px-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-900 dark:text-slate-100 text-sm font-medium transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  {busyTask === 'html' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
                  <span>HTML report</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">.html</span>
              </button>
            </div>
          </div>

          {/* Quick Utilities */}
          <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleCopyCsv()}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors whitespace-nowrap"
            >
              {copiedCsv ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCsv ? 'Copied' : 'Copy CSV'}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleDownloadPowerQuery}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Power Query .m</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleDownloadScript}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Python .py</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
