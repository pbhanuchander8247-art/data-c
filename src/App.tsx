import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  Moon,
  RefreshCw,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type {
  CellValue,
  CleaningStep,
  CustomKpiDefinition,
  EngineStatus,
  LoadedDataset,
  PipelineResult,
} from './engine/types';
import type { ChartConfig } from './engine/chartAggregations';
import { pyodideEngine } from './engine/pyodideEngine';
import { buildInitialPreviewResult } from './engine/initialStats';
import { generatePythonScript } from './engine/scriptGenerator';
import {
  clearWorkspaceSession,
  loadWorkspaceSession,
  saveWorkspaceSession,
  type SavedWorkspaceSession,
} from './engine/sessionPersistence';
import { createStepId, formatBytes, formatNumber } from './utils/format';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { ImportView } from './components/ImportView';
import { CleaningSidebar } from './components/CleaningSidebar';
import { DataPreviewTable } from './components/DataPreviewTable';
import { MetricsView } from './components/MetricsView';
import { ChartsView } from './components/ChartsView';
import { ColumnSummaryView } from './components/ColumnSummaryView';
import { ScriptView } from './components/ScriptView';
import { ExportModal } from './components/ExportModal';
import { AiAssistantWidget } from './components/AiAssistantWidget';
import { ErrorBoundary } from './components/ErrorBoundary';

function getInitialDarkMode(): boolean {
  try {
    const saved = localStorage.getItem('tidyframe_theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
  } catch {
    // ignore storage errors
  }
  return false;
}

export function AppContent() {
  const [darkMode, setDarkMode] = useState<boolean>(getInitialDarkMode);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('import');
  const [dataset, setDataset] = useState<LoadedDataset | null>(null);
  const [steps, setSteps] = useState<CleaningStep[]>([]);
  const [customKpis, setCustomKpis] = useState<CustomKpiDefinition[]>([]);
  const [pinnedCharts, setPinnedCharts] = useState<ChartConfig[]>([]);
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatus>('idle');
  const [engineMessage, setEngineMessage] = useState<string>('');
  const [runError, setRunError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
  const [dismissedWarningsFor, setDismissedWarningsFor] = useState<string | null>(null);
  const [savedSession, setSavedSession] = useState<SavedWorkspaceSession | null>(null);
  const [continuationPrompt, setContinuationPrompt] = useState<{
    awaySeconds: number;
    lastStep: string;
  } | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const latestSessionRef = useRef<SavedWorkspaceSession | null>(null);

  // Sync dark class onto <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('tidyframe_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // Subscribe to Pyodide lifecycle status and warm up in background
  useEffect(() => {
    const unsubscribe = pyodideEngine.subscribe((status, message) => {
      setEngineStatus(status);
      setEngineMessage(message);
    });
    pyodideEngine.init().catch(() => {
      // Handled by subscription error state
    });
    return unsubscribe;
  }, []);

  // Load any previously auto-saved session from IndexedDB on mount
  useEffect(() => {
    let active = true;
    loadWorkspaceSession()
      .then((session) => {
        if (active && session) {
          setSavedSession(session);
        }
      })
      .catch(() => {
        // IndexedDB unavailable or empty
      });
    return () => {
      active = false;
    };
  }, []);

  // Keep a ref to the latest active workspace snapshot and debounce IndexedDB saves
  useEffect(() => {
    if (!dataset || activeTab === 'import') {
      latestSessionRef.current = null;
      return;
    }
    const lastEnabledStep = [...steps].reverse().find((s) => s.enabled);
    const snapshot: SavedWorkspaceSession = {
      dataset,
      steps,
      customKpis,
      pinnedCharts,
      activeTab,
      lastActionLabel: lastEnabledStep ? lastEnabledStep.label : 'Dataset imported',
      updatedAt: Date.now(),
    };
    latestSessionRef.current = snapshot;

    const timer = window.setTimeout(() => {
      void saveWorkspaceSession(snapshot);
    }, 600);

    return () => {
      window.clearTimeout(timer);
    };
  }, [dataset, steps, customKpis, pinnedCharts, activeTab]);

  // Flush session on hide and detect returning after a pause (>= 30s)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        if (latestSessionRef.current) {
          void saveWorkspaceSession({
            ...latestSessionRef.current,
            updatedAt: Date.now(),
          });
        }
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (hiddenAt && dataset && activeTab !== 'import') {
          const awaySeconds = Math.floor((Date.now() - hiddenAt) / 1000);
          if (awaySeconds >= 30) {
            const lastEnabledStep = [...steps].reverse().find((s) => s.enabled);
            setContinuationPrompt({
              awaySeconds,
              lastStep: lastEnabledStep ? lastEnabledStep.label : 'Loaded dataset',
            });
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [dataset, steps, activeTab]);

  const executePipeline = useCallback(async (activeDataset: LoadedDataset, activeSteps: CleaningStep[]) => {
    setRunError(null);
    if (!pyodideEngine.getReadyState()) {
      setResult(buildInitialPreviewResult(activeDataset));
      // Wait for Pyodide to finish initializing, then run real Pandas pipeline
      if (activeSteps.length === 0) {
        try {
          await pyodideEngine.init();
        } catch {
          return;
        }
      }
    }

    setEngineStatus('running');
    setEngineMessage('Running Pandas transformation pipeline...');
    try {
      const next = await pyodideEngine.runPipeline(activeDataset.columns, activeDataset.rows, activeSteps);
      setResult(next);
      setEngineStatus('ready');
      setEngineMessage('Python Pandas ready');

      const totalCoerced = next.stepLogs.reduce((acc, l) => acc + l.coercedToNull, 0);
      const skippedNotes = next.stepLogs
        .flatMap((l) => l.notes)
        .filter((n) => n.toLowerCase().includes('skipped'));
      if (activeSteps.length > 0) {
        if (next.cleanedMetrics.rowCount === 0) {
          setNotice({
            kind: 'warning',
            text: 'All rows were removed by your last step. Undo or disable a step to restore data.',
          });
        } else if (totalCoerced > 0 || skippedNotes.length > 0) {
          const parts: string[] = [`Updated in ${next.executionMs}ms`];
          if (totalCoerced > 0) parts.push(`${totalCoerced} unparseable value(s) coerced to NaN`);
          if (skippedNotes.length > 0) parts.push(skippedNotes[0]);
          setNotice({ kind: 'warning', text: parts.join(' · ') });
        } else {
          setNotice({
            kind: 'success',
            text: `Updated in ${next.executionMs}ms · ${formatNumber(next.changedCellCount)} cell(s) modified`,
          });
        }
      }
    } catch (err) {
      setEngineStatus(pyodideEngine.getReadyState() ? 'ready' : 'error');
      setRunError(err instanceof Error ? err.message : 'Failed to run Pandas pipeline.');
    }
  }, []);

  // Re-run whenever dataset or steps change
  useEffect(() => {
    if (!dataset) return;
    let cancelled = false;

    const timer = setTimeout(() => {
      if (!cancelled) {
        void executePipeline(dataset, steps);
      }
    }, 30);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [dataset, steps, executePipeline]);

  // Undo shortcut (Ctrl/Cmd + Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
          return;
        }
        if (steps.length > 0) {
          e.preventDefault();
          setSteps((prev) => prev.slice(0, -1));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [steps.length]);

  const handleDatasetLoaded = (newDataset: LoadedDataset) => {
    setDataset(newDataset);
    setSteps([]);
    setCustomKpis([]);
    setPinnedCharts([]);
    setRunError(null);
    setNotice(null);
    setContinuationPrompt(null);
    setSavedSession(null);
    setResult(buildInitialPreviewResult(newDataset));
    setActiveTab('preview');
  };

  const handleResumeSession = () => {
    if (!savedSession) return;
    const restoredTab: WorkspaceTab =
      savedSession.activeTab === 'import' ? 'preview' : savedSession.activeTab;
    setDataset(savedSession.dataset);
    setSteps(savedSession.steps ?? []);
    setCustomKpis(savedSession.customKpis ?? []);
    setPinnedCharts(savedSession.pinnedCharts ?? []);
    setRunError(null);
    setNotice({
      kind: 'success',
      text: `Resumed session: ${savedSession.lastActionLabel}`,
    });
    setContinuationPrompt(null);
    setResult(buildInitialPreviewResult(savedSession.dataset));
    setActiveTab(restoredTab);
    setSavedSession(null);
  };

  const handleDiscardSession = () => {
    void clearWorkspaceSession();
    setSavedSession(null);
  };

  const handlePinChart = (chart: ChartConfig) => {
    setPinnedCharts((prev) => [...prev, chart]);
  };

  const handleRemovePinnedChart = (id: string) => {
    setPinnedCharts((prev) => prev.filter((c) => c.id !== id));
  };

  const handleAddCustomKpi = (kpi: CustomKpiDefinition) => {
    setCustomKpis((prev) => [...prev, kpi]);
  };

  const handleRemoveCustomKpi = (id: string) => {
    setCustomKpis((prev) => prev.filter((k) => k.id !== id));
  };

  const handleAddStep = (step: CleaningStep) => {
    setSteps((prev) => [...prev, step]);
  };

  const handleAddSteps = (batch: CleaningStep[]) => {
    setSteps((prev) => [...prev, ...batch]);
  };

  const handleToggleStep = (id: string) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)));
  };

  const handleUpdateStep = (
    id: string,
    patch: { label: string; params: Partial<CleaningStep['params']> },
  ) => {
    setSteps((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, label: patch.label, params: { ...s.params, ...patch.params } }
          : s,
      ),
    );
  };

  const handleEditCell = (origIndex: number, column: string, newValue: CellValue) => {
    const displayVal = newValue === null ? 'NaN' : `'${String(newValue)}'`;
    handleAddStep({
      id: createStepId(),
      type: 'edit_cell',
      label: `Edit row ${origIndex + 1} · '${column}' → ${displayVal}`,
      enabled: true,
      params: {
        editOrigIndex: origIndex,
        editColumn: column,
        editValue: newValue,
      },
      appliedAt: Date.now(),
    });
  };

  const handleDeleteRow = (origIndex: number) => {
    handleAddStep({
      id: createStepId(),
      type: 'delete_row',
      label: `Delete row ${origIndex + 1}`,
      enabled: true,
      params: {
        editOrigIndex: origIndex,
      },
      appliedAt: Date.now(),
    });
  };

  const handleAddRow = (values: Record<string, CellValue>) => {
    handleAddStep({
      id: createStepId(),
      type: 'add_row',
      label: 'Add new row',
      enabled: true,
      params: {
        newRowValues: values,
      },
      appliedAt: Date.now(),
    });
  };

  const handleRenameColumn = (oldName: string, newName: string) => {
    handleAddStep({
      id: createStepId(),
      type: 'rename_column',
      label: `Rename '${oldName}' to '${newName}'`,
      enabled: true,
      params: { oldName, newName },
      appliedAt: Date.now(),
    });
  };

  const handleRemoveStep = (id: string) => {
    setSteps((prev) => prev.filter((s) => s.id !== id));
  };

  const handleUndo = () => {
    setSteps((prev) => prev.slice(0, -1));
  };

  const handleResetAll = () => {
    setSteps([]);
    setNotice({ kind: 'success', text: 'Reset to original raw dataset.' });
  };

  const handleRetryPyodide = () => {
    setRunError(null);
    pyodideEngine
      .retry()
      .then(() => {
        if (dataset) void executePipeline(dataset, steps);
      })
      .catch(() => {
        // Error surfaced by subscription
      });
  };

  const pythonScript = useMemo(
    () => (dataset ? generatePythonScript(dataset.name, dataset.sourceFormat, steps) : ''),
    [dataset, steps],
  );

  const isRunning = engineStatus === 'running';
  const isEngineLoading = engineStatus === 'loading-runtime' || engineStatus === 'loading-packages';
  const isPyodideReady = engineStatus === 'ready' || engineStatus === 'running';

  const origM = result?.originalMetrics;
  const cleanM = result?.cleanedMetrics;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        hasDataset={Boolean(dataset)}
        onOpenExport={() => setExportOpen(true)}
      />

      {/* Engine Loading / Error Strip (only shown when actively loading or errored) */}
      {(isEngineLoading || engineStatus === 'error') && (
        <div
          className={`px-4 sm:px-6 py-2 text-xs flex flex-wrap items-center justify-between gap-3 border-b ${
            engineStatus === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
              : 'bg-blue-50 dark:bg-blue-950/35 border-blue-200 dark:border-blue-900/70 text-blue-900 dark:text-blue-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {isEngineLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {engineStatus === 'error'
                ? `Could not load Pyodide Python runtime: ${engineMessage}`
                : engineMessage || 'Initializing Python Pandas runtime...'}
            </span>
          </div>
          {engineStatus === 'error' && (
            <button
              type="button"
              onClick={handleRetryPyodide}
              className="inline-flex items-center gap-1.5 font-medium underline hover:no-underline whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {/* Main Route Content */}
      {activeTab === 'import' || !dataset || !result ? (
        <main className="flex-1">
          <ImportView
            onDatasetLoaded={handleDatasetLoaded}
            hasActiveDataset={Boolean(dataset)}
            onBackToPreview={() => setActiveTab('preview')}
            darkMode={darkMode}
            onToggleTheme={() => setDarkMode((v) => !v)}
            savedSession={savedSession}
            onResumeSession={handleResumeSession}
            onDiscardSession={handleDiscardSession}
          />
        </main>
      ) : (
        <div className="flex-1 flex flex-col lg:flex-row min-w-0">
          <CleaningSidebar
            columns={result.columns}
            dtypes={result.dtypes}
            steps={steps}
            stepLogs={result.stepLogs}
            isRunning={isRunning}
            onAddStep={handleAddStep}
            onAddSteps={handleAddSteps}
            onToggleStep={handleToggleStep}
            onUpdateStep={handleUpdateStep}
            onRemoveStep={handleRemoveStep}
            onUndo={handleUndo}
            onResetAll={handleResetAll}
          />

          <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-5">
            {/* Dataset Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                  {dataset.name}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <span>{formatNumber(result.cleanedMetrics.rowCount)} rows</span>
                  <span aria-hidden="true">·</span>
                  <span>{result.cleanedMetrics.colCount} columns</span>
                  {dataset.sheetName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Sheet: {dataset.sheetName}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(result.cleanedMetrics.memoryBytes)}</span>
                  {isRunning && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Running Pandas...</span>
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('import')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>New file</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDarkMode((v) => !v)}
                  aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap"
                >
                  {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  <span>{darkMode ? 'Light' : 'Dark'}</span>
                </button>
              </div>
            </div>

            {/* Mid-Process Pause / Continuation Banner */}
            {continuationPrompt && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-blue-50 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-900/70 text-xs text-blue-950 dark:text-blue-100"
              >
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <History className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400 mt-0.5 sm:mt-0" />
                  <div className="min-w-0">
                    <span className="font-semibold">Welcome back.</span>{' '}
                    <span>
                      Your progress is saved ({continuationPrompt.awaySeconds >= 60
                        ? `${Math.floor(continuationPrompt.awaySeconds / 60)}m`
                        : `${continuationPrompt.awaySeconds}s`}{' '}
                      since last activity). Last step:{' '}
                      <span className="font-mono">{continuationPrompt.lastStep}</span>.
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('preview');
                      setContinuationPrompt(null);
                    }}
                    className="px-2.5 py-1 rounded-md border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-blue-900/50 font-medium text-blue-900 dark:text-blue-100 transition-colors"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('metrics');
                      setContinuationPrompt(null);
                    }}
                    className="px-2.5 py-1 rounded-md border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-blue-900/50 font-medium text-blue-900 dark:text-blue-100 transition-colors"
                  >
                    Metrics
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('charts');
                      setContinuationPrompt(null);
                    }}
                    className="px-2.5 py-1 rounded-md border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-blue-900/50 font-medium text-blue-900 dark:text-blue-100 transition-colors"
                  >
                    Charts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(true);
                      setContinuationPrompt(null);
                    }}
                    className="px-2.5 py-1 rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white font-medium transition-colors"
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    onClick={() => setContinuationPrompt(null)}
                    aria-label="Dismiss continuation banner"
                    className="p-1 text-blue-700/70 hover:text-blue-950 dark:text-blue-300/70 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Parse Warnings from Malformed / Normalized Upload */}
            {dataset.parseWarnings && dataset.parseWarnings.length > 0 && dismissedWarningsFor !== dataset.id && (
              <div
                role="status"
                className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="flex-1 space-y-0.5">
                  <div className="font-semibold">Import notices</div>
                  {dataset.parseWarnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setDismissedWarningsFor(dataset.id)}
                  aria-label="Dismiss import notices"
                  className="text-amber-600 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Empty Post-Cleaning Guard Alert */}
            {(result.cleanedMetrics.rowCount === 0 || result.cleanedMetrics.colCount === 0) && steps.length > 0 && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200"
              >
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    {result.cleanedMetrics.colCount === 0
                      ? 'All columns were dropped by the cleaning pipeline.'
                      : 'No rows remain after the last cleaning step.'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleUndo}
                    className="px-3 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 font-medium hover:bg-amber-100 dark:hover:bg-amber-950"
                  >
                    Undo last step
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="px-3 py-1 rounded-md font-medium underline hover:no-underline"
                  >
                    Reset all
                  </button>
                </div>
              </div>
            )}

            {/* Inline Execution Errors or Notice */}
            {runError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                <span className="flex-1 font-mono">{runError}</span>
                <button type="button" onClick={() => setRunError(null)} aria-label="Dismiss error">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {notice && !runError && (
              <div
                role="status"
                className={`flex items-center justify-between gap-3 px-4 py-2 rounded-lg border text-xs ${
                  notice.kind === 'warning'
                    ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/70 text-amber-900 dark:text-amber-200'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
                }`}
              >
                <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                  {notice.kind === 'warning' ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span>{notice.text}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  aria-label="Dismiss notice"
                  className="opacity-70 hover:opacity-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Before -> After Metrics Strip (shown on Preview tab; Metrics tab has full 6-stat strip) */}
            {activeTab !== 'metrics' && origM && cleanM && (
              <div className="grid grid-cols-2 md:grid-cols-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
                <div className="px-4 py-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Rows</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {origM.rowCount === cleanM.rowCount ? (
                      formatNumber(cleanM.rowCount)
                    ) : (
                      <span>
                        <span className="text-slate-400 font-normal">{formatNumber(origM.rowCount)}</span>
                        <span className="mx-1.5 text-slate-400 font-normal">→</span>
                        <span>{formatNumber(cleanM.rowCount)}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="px-4 py-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Missing cells (null %)</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {origM.missingCells === cleanM.missingCells ? (
                      <span className={cleanM.missingCells > 0 ? 'text-amber-700 dark:text-amber-400' : ''}>
                        {formatNumber(cleanM.missingCells)} ({cleanM.missingPct}%)
                      </span>
                    ) : (
                      <span>
                        <span className="text-slate-400 font-normal">{formatNumber(origM.missingCells)}</span>
                        <span className="mx-1.5 text-slate-400 font-normal">→</span>
                        <span className={cleanM.missingCells < origM.missingCells ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                          {formatNumber(cleanM.missingCells)} ({cleanM.missingPct}%)
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="px-4 py-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Duplicate rows</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {origM.duplicateRows === cleanM.duplicateRows ? (
                      formatNumber(cleanM.duplicateRows)
                    ) : (
                      <span>
                        <span className="text-slate-400 font-normal">{formatNumber(origM.duplicateRows)}</span>
                        <span className="mx-1.5 text-slate-400 font-normal">→</span>
                        <span className={cleanM.duplicateRows < origM.duplicateRows ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                          {formatNumber(cleanM.duplicateRows)}
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="px-4 py-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Modified cells</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNumber(result.changedCellCount)}
                  </div>
                </div>
              </div>
            )}

            {/* Active Workspace Tab Content */}
            {activeTab === 'preview' && (
              <DataPreviewTable
                dataset={dataset}
                result={result}
                isRunning={isRunning}
                onEditCell={handleEditCell}
                onDeleteRow={handleDeleteRow}
                onAddRow={handleAddRow}
                onRenameColumn={handleRenameColumn}
              />
            )}

            {activeTab === 'metrics' && (
              <MetricsView
                result={result}
                customKpis={customKpis}
                isRunning={isRunning}
                onAddCustomKpi={handleAddCustomKpi}
                onRemoveCustomKpi={handleRemoveCustomKpi}
                onQuickAction={handleAddStep}
              />
            )}

            {activeTab === 'charts' && (
              <ChartsView
                result={result}
                darkMode={darkMode}
                pinnedCharts={pinnedCharts}
                onPinChart={handlePinChart}
                onRemovePinnedChart={handleRemovePinnedChart}
              />
            )}

            {activeTab === 'columns' && (
              <ColumnSummaryView
                columnStats={result.columnStats}
                isRunning={isRunning}
                onQuickAction={handleAddStep}
              />
            )}

            {activeTab === 'script' && (
              <ScriptView
                datasetName={dataset.name}
                script={pythonScript}
                stepLogs={result.stepLogs}
                result={result}
                darkMode={darkMode}
                pinnedCharts={pinnedCharts}
              />
            )}
          </main>
        </div>
      )}

      {dataset && result && (
        <ExportModal
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          datasetName={dataset.name}
          result={result}
          pinnedCharts={pinnedCharts}
          pythonScript={pythonScript}
          isPyodideReady={isPyodideReady}
        />
      )}

      {dataset && result && activeTab !== 'import' && (
        <AiAssistantWidget
          datasetName={dataset.name}
          result={result}
          steps={steps}
          isRunning={isRunning}
          onApplyStep={handleAddStep}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
