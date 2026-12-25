import React, { useRef, useState } from 'react';
import { FileSpreadsheet, Upload, ArrowRight, AlertCircle, X, ClipboardPaste, Moon, Sun, History } from 'lucide-react';
import type { LoadedDataset, PendingWorkbook } from '../engine/types';
import { inspectUploadedFile, parseCsvText, parseExcelSheet, parseJsonText } from '../engine/fileIO';
import { formatRelativeTime, type SavedWorkspaceSession } from '../engine/sessionPersistence';
import { SAMPLE_DATASETS } from '../data/sampleDatasets';

interface ImportViewProps {
  onDatasetLoaded: (dataset: LoadedDataset) => void;
  hasActiveDataset: boolean;
  onBackToPreview: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  savedSession: SavedWorkspaceSession | null;
  onResumeSession: () => void;
  onDiscardSession: () => void;
}

export function ImportView({
  onDatasetLoaded,
  hasActiveDataset,
  onBackToPreview,
  darkMode,
  onToggleTheme,
  savedSession,
  onResumeSession,
  onDiscardSession,
}: ImportViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [pendingWorkbook, setPendingWorkbook] = useState<PendingWorkbook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFormat, setPasteFormat] = useState<'csv' | 'tsv' | 'json'>('csv');

  const handleFile = async (file: File) => {
    setError(null);
    setIsReading(true);
    try {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.csv') && !lower.endsWith('.tsv') && !lower.endsWith('.xlsx') && !lower.endsWith('.xls') && !lower.endsWith('.json')) {
        throw new Error('Unsupported format. Please upload a .csv, .tsv, .xlsx, .xls, or .json file.');
      }
      const res = await inspectUploadedFile(file);
      if (res.pendingWorkbook) {
        setPendingWorkbook(res.pendingWorkbook);
        setSelectedSheet(res.pendingWorkbook.sheetNames[0]);
      } else if (res.dataset) {
        onDatasetLoaded(res.dataset);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read the selected file.');
    } finally {
      setIsReading(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const handleConfirmSheet = () => {
    if (!pendingWorkbook || !selectedSheet) return;
    try {
      const ds = parseExcelSheet(pendingWorkbook.arrayBuffer, pendingWorkbook.fileName, selectedSheet);
      setPendingWorkbook(null);
      onDatasetLoaded(ds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the selected Excel sheet.');
    }
  };

  const handleLoadPasted = () => {
    setError(null);
    if (!pasteText.trim()) {
      setError('Paste CSV, TSV, or JSON content before loading.');
      return;
    }
    try {
      const ds =
        pasteFormat === 'json'
          ? parseJsonText(pasteText, 'pasted_data.json')
          : parseCsvText(pasteText, `pasted_data.${pasteFormat}`, pasteFormat);
      setShowPaste(false);
      setPasteText('');
      onDatasetLoaded(ds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse pasted data.');
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
      <div className="flex items-start justify-between gap-4 mb-10">
        <div className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            Clean tabular data with Python Pandas in your browser
          </h1>
          <p className="mt-3 text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            Upload a CSV, Excel, or JSON file. Every transformation runs locally via Pyodide and Pandas, with instant before and after comparison, metrics, charts, and Power BI exports.
          </p>
          {hasActiveDataset && (
            <button
              type="button"
              onClick={onBackToPreview}
              className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              <span>Return to active dataset</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0"
        >
          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
        </button>
      </div>

      {/* Auto-Resume Saved Session Prompt */}
      {savedSession && !hasActiveDataset && (
        <div className="mb-6 rounded-xl border border-blue-200 dark:border-blue-900/80 bg-blue-50/70 dark:bg-blue-950/30 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <History className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Resume your previous cleaning session
              </div>
              <div className="mt-0.5 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums truncate">
                {savedSession.dataset.name} · {savedSession.steps.filter((s) => s.enabled).length} step(s) · saved {formatRelativeTime(savedSession.updatedAt)}
              </div>
              {savedSession.lastActionLabel && (
                <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 truncate">
                  Last step: {savedSession.lastActionLabel}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDiscardSession}
              className="px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={onResumeSession}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
            >
              <span>Resume session</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-800 dark:text-red-200"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-red-500 hover:text-red-700 dark:hover:text-red-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Primary Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-10 sm:p-12 text-center transition-colors ${
          isDragging
            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.tsv,.xlsx,.xls,.json"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />

        <div className="mx-auto w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 mb-4">
          <Upload className="w-6 h-6" />
        </div>

        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          {isReading ? 'Reading file...' : 'Drop your dataset here'}
        </h2>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          Supports CSV, TSV, Excel (.xlsx, .xls), and JSON · Processed locally in memory
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isReading}
            onClick={() => fileInputRef.current?.click()}
            className="px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
          >
            Choose file
          </button>
          <button
            type="button"
            onClick={() => setShowPaste((v) => !v)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
          >
            <ClipboardPaste className="w-4 h-4" />
            <span>Paste raw data</span>
          </button>
        </div>
      </div>

      {/* Paste Data Panel */}
      {showPaste && (
        <div className="mt-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Paste CSV, TSV, or JSON text
            </h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['csv', 'tsv', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setPasteFormat(fmt)}
                  className={`px-3 py-1 rounded-md text-xs font-medium uppercase transition-colors ${
                    pasteFormat === fmt
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={6}
            placeholder={
              pasteFormat === 'json'
                ? '[{"name": "Alice", "score": "92"}, {"name": " bob ", "score": "N/A"}]'
                : 'name,date,amount\nAlice,2025-01-12,$120.50\n  bob ,01/14/2025,N/A'
            }
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <div className="mt-3 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowPaste(false)}
              className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleLoadPasted}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-medium"
            >
              Load dataset
            </button>
          </div>
        </div>
      )}

      {/* Multi-Sheet Excel Selector */}
      {pendingWorkbook && (
        <div className="mt-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Select Excel sheet from {pendingWorkbook.fileName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {pendingWorkbook.sheetNames.length} sheets detected
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingWorkbook(null)}
              aria-label="Cancel sheet selection"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-2 mb-4">
            {pendingWorkbook.sheetNames.map((sheet) => (
              <button
                key={sheet}
                type="button"
                onClick={() => setSelectedSheet(sheet)}
                className={`px-3.5 py-2 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap ${
                  selectedSheet === sheet
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {sheet}
              </button>
            ))}
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setPendingWorkbook(null)}
              className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmSheet}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium"
            >
              Open sheet
            </button>
          </div>
        </div>
      )}

      {/* Sample Datasets Section */}
      <div className="mt-10 pt-8 border-t border-slate-200 dark:border-slate-800">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
          Try a sample dataset
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
          Pre-loaded with realistic missing values, duplicates, currency strings, mixed date formats, and whitespace.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SAMPLE_DATASETS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => onDatasetLoaded(sample.build())}
              className="text-left p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 dark:hover:border-blue-600 transition-colors flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <div>
                <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {sample.name}
                </div>
                <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {sample.formatLabel}
                </div>
                <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {sample.description}
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-blue-400">
                <span>Load dataset</span>
                <ArrowRight className="w-4 h-4" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
