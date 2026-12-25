import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CaseMode,
  CastTargetType,
  CleaningStep,
  DuplicateKeep,
  ImputeStrategy,
  StepExecutionLog,
} from '../engine/types';
import { createStepId } from '../utils/format';

type ToolSectionId = 'auto' | 'missing' | 'duplicates' | 'columns' | 'text' | 'types';

interface CleaningSidebarProps {
  columns: string[];
  dtypes: Record<string, string>;
  steps: CleaningStep[];
  stepLogs: StepExecutionLog[];
  isRunning: boolean;
  onAddStep: (step: CleaningStep) => void;
  onAddSteps: (steps: CleaningStep[]) => void;
  onToggleStep: (id: string) => void;
  onUpdateStep?: (id: string, patch: { label: string; params: Partial<CleaningStep['params']> }) => void;
  onRemoveStep: (id: string) => void;
  onUndo: () => void;
  onResetAll: () => void;
}

export function CleaningSidebar({
  columns,
  dtypes,
  steps,
  stepLogs,
  isRunning,
  onAddStep,
  onAddSteps,
  onToggleStep,
  onUpdateStep,
  onRemoveStep,
  onUndo,
  onResetAll,
}: CleaningSidebarProps) {
  const [openSection, setOpenSection] = useState<ToolSectionId>('auto');
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editingStepDraft, setEditingStepDraft] = useState<string>('');

  // Auto-clean recipe options
  const [autoPlaceholders, setAutoPlaceholders] = useState(true);
  const [autoWhitespace, setAutoWhitespace] = useState(true);
  const [autoDuplicates, setAutoDuplicates] = useState(true);
  const [autoCastTypes, setAutoCastTypes] = useState(true);
  const [autoImputeNumeric, setAutoImputeNumeric] = useState(false);
  const [autoImputeMode, setAutoImputeMode] = useState(false);

  // Missing values state
  const [missingCol, setMissingCol] = useState<string>('__ALL__');
  const [imputeStrategy, setImputeStrategy] = useState<ImputeStrategy>('mean');
  const [imputeConst, setImputeConst] = useState<string>('0');
  const [dropHow, setDropHow] = useState<'any' | 'all'>('any');

  // Duplicates state
  const [dupSubset, setDupSubset] = useState<string[]>([]);
  const [dupKeep, setDupKeep] = useState<DuplicateKeep>('first');

  // Columns state
  const [colTarget, setColTarget] = useState<string>('');
  const [renameValue, setRenameValue] = useState<string>('');
  const [fillColValue, setFillColValue] = useState<string>('Unknown');
  const [fillColMode, setFillColMode] = useState<'missing_only' | 'all_rows'>('missing_only');
  const [placeholderText, setPlaceholderText] = useState<string>('N/A, na, NULL, null, -, --, TBD, unknown');

  // Text state
  const [textCol, setTextCol] = useState<string>('__ALL__');
  const [collapseSpaces, setCollapseSpaces] = useState<boolean>(true);
  const [caseMode, setCaseMode] = useState<CaseMode>('lower');

  // Type casting state
  const [castCol, setCastCol] = useState<string>('');
  const [castTarget, setCastTarget] = useState<CastTargetType>('numeric');
  const [stripSymbols, setStripSymbols] = useState<boolean>(true);
  const [dayFirst, setDayFirst] = useState<boolean>(false);
  const [dateFormat, setDateFormat] = useState<'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY'>('YYYY-MM-DD');

  const resolvedColTarget = colTarget && columns.includes(colTarget) ? colTarget : columns[0] ?? '';
  const resolvedCastCol = castCol && columns.includes(castCol) ? castCol : columns[0] ?? '';
  const resolvedMissingCol = missingCol !== '__ALL__' && columns.includes(missingCol) ? missingCol : '__ALL__';
  const resolvedTextCol = textCol !== '__ALL__' && columns.includes(textCol) ? textCol : '__ALL__';

  const logByStepId = new Map<string, StepExecutionLog>();
  stepLogs.forEach((l) => logByStepId.set(l.stepId, l));

  const toggleSection = (id: ToolSectionId) => {
    setOpenSection((prev) => (prev === id ? 'auto' : id));
  };

  const handleRunAutoClean = () => {
    const batch: CleaningStep[] = [];
    const now = Date.now();
    if (autoPlaceholders) {
      batch.push({
        id: `${createStepId()}_ph`,
        type: 'normalize_placeholders',
        label: 'Normalize placeholder nulls to NaN',
        enabled: true,
        params: {
          placeholders: ['N/A', 'n/a', 'NA', 'na', 'NULL', 'null', 'none', 'nan', '-', '--', 'TBD', 'unknown', ''],
        },
        appliedAt: now,
      });
    }
    if (autoWhitespace) {
      batch.push({
        id: `${createStepId()}_ws`,
        type: 'strip_whitespace',
        label: 'Strip whitespace & collapse spaces',
        enabled: true,
        params: { collapseSpaces: true },
        appliedAt: now + 1,
      });
    }
    if (autoDuplicates) {
      batch.push({
        id: `${createStepId()}_dup`,
        type: 'drop_duplicates',
        label: 'Remove exact duplicate rows',
        enabled: true,
        params: { keep: 'first' },
        appliedAt: now + 2,
      });
    }
    if (autoCastTypes) {
      batch.push({
        id: `${createStepId()}_cast`,
        type: 'auto_cast',
        label: 'Auto-cast numeric, boolean & datetime columns',
        enabled: true,
        params: {},
        appliedAt: now + 3,
      });
    }
    if (autoImputeNumeric) {
      batch.push({
        id: `${createStepId()}_med`,
        type: 'fill_missing',
        label: 'Impute numeric nulls with median',
        enabled: true,
        params: { strategy: 'median' },
        appliedAt: now + 4,
      });
    }
    if (autoImputeMode) {
      batch.push({
        id: `${createStepId()}_mode`,
        type: 'fill_missing',
        label: 'Fill remaining nulls with mode',
        enabled: true,
        params: { strategy: 'mode' },
        appliedAt: now + 5,
      });
    }
    if (batch.length > 0) onAddSteps(batch);
  };

  const handleApplyImpute = () => {
    const cols = resolvedMissingCol === '__ALL__' ? undefined : [resolvedMissingCol];
    const scopeLabel = cols ? `'${cols[0]}'` : 'all eligible columns';
    const stratLabel =
      imputeStrategy === 'constant' ? `constant (${imputeConst || 'empty'})` : imputeStrategy;
    onAddStep({
      id: createStepId(),
      type: 'fill_missing',
      label: `Fill missing in ${scopeLabel} with ${stratLabel}`,
      enabled: true,
      params: {
        columns: cols,
        strategy: imputeStrategy,
        constantValue: imputeConst,
      },
      appliedAt: Date.now(),
    });
  };

  const handleDropMissingRows = () => {
    const cols = resolvedMissingCol === '__ALL__' ? undefined : [resolvedMissingCol];
    const scopeLabel = cols ? `'${cols[0]}'` : 'any column';
    onAddStep({
      id: createStepId(),
      type: 'drop_missing_rows',
      label: `Drop rows missing in ${scopeLabel} (${dropHow})`,
      enabled: true,
      params: {
        columns: cols,
        how: dropHow,
      },
      appliedAt: Date.now(),
    });
  };

  const handleDropDuplicates = () => {
    const validSubset = dupSubset.filter((c) => columns.includes(c));
    const scope = validSubset.length > 0 ? validSubset.join(', ') : 'all columns';
    onAddStep({
      id: createStepId(),
      type: 'drop_duplicates',
      label: `Remove duplicates on ${scope} (keep=${dupKeep})`,
      enabled: true,
      params: {
        columns: validSubset.length > 0 ? validSubset : undefined,
        keep: dupKeep,
      },
      appliedAt: Date.now(),
    });
  };

  const toggleDupCol = (col: string) => {
    setDupSubset((prev) => (prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]));
  };

  const handleDropColumn = () => {
    if (!resolvedColTarget) return;
    onAddStep({
      id: createStepId(),
      type: 'drop_columns',
      label: `Drop column '${resolvedColTarget}'`,
      enabled: true,
      params: { columns: [resolvedColTarget] },
      appliedAt: Date.now(),
    });
  };

  const handleRenameColumn = () => {
    const trimmed = renameValue.trim();
    if (!resolvedColTarget || !trimmed || trimmed === resolvedColTarget || columns.includes(trimmed)) return;
    onAddStep({
      id: createStepId(),
      type: 'rename_column',
      label: `Rename '${resolvedColTarget}' to '${trimmed}'`,
      enabled: true,
      params: { oldName: resolvedColTarget, newName: trimmed },
      appliedAt: Date.now(),
    });
    setRenameValue('');
  };

  const handleFillColumn = () => {
    if (!resolvedColTarget) return;
    onAddStep({
      id: createStepId(),
      type: 'fill_column',
      label: `Fill '${resolvedColTarget}' (${fillColMode === 'all_rows' ? 'all rows' : 'missing'}) with '${fillColValue}'`,
      enabled: true,
      params: {
        columns: [resolvedColTarget],
        constantValue: fillColValue,
        fillMode: fillColMode,
      },
      appliedAt: Date.now(),
    });
  };

  const handleNormalizePlaceholders = () => {
    const tokens = placeholderText
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    tokens.push('');
    onAddStep({
      id: createStepId(),
      type: 'normalize_placeholders',
      label: 'Replace placeholder strings with NaN',
      enabled: true,
      params: {
        placeholders: tokens,
      },
      appliedAt: Date.now(),
    });
  };

  const handleStripWhitespace = () => {
    const cols = resolvedTextCol === '__ALL__' ? undefined : [resolvedTextCol];
    onAddStep({
      id: createStepId(),
      type: 'strip_whitespace',
      label: `Strip whitespace in ${cols ? `'${cols[0]}'` : 'text columns'}`,
      enabled: true,
      params: { columns: cols, collapseSpaces },
      appliedAt: Date.now(),
    });
  };

  const handleCaseNormalize = () => {
    const cols = resolvedTextCol === '__ALL__' ? undefined : [resolvedTextCol];
    const modeName = caseMode === 'upper' ? 'UPPERCASE' : caseMode === 'title' ? 'Title Case' : 'lowercase';
    onAddStep({
      id: createStepId(),
      type: 'case_normalize',
      label: `Convert ${cols ? `'${cols[0]}'` : 'text columns'} to ${modeName}`,
      enabled: true,
      params: { columns: cols, caseMode },
      appliedAt: Date.now(),
    });
  };

  const handleAutoCast = () => {
    onAddStep({
      id: createStepId(),
      type: 'auto_cast',
      label: 'Auto-cast eligible column types',
      enabled: true,
      params: {},
      appliedAt: Date.now(),
    });
  };

  const handleManualCast = () => {
    if (!resolvedCastCol) return;
    onAddStep({
      id: createStepId(),
      type: 'cast_type',
      label: `Cast '${resolvedCastCol}' to ${castTarget}`,
      enabled: true,
      params: {
        columns: [resolvedCastCol],
        targetType: castTarget,
        stripSymbols,
        dayFirst,
        dateFormat,
      },
      appliedAt: Date.now(),
    });
  };

  const inputClass =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';
  const labelClass = 'block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1';
  const btnPrimary =
    'w-full px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap';
  const btnSecondary =
    'w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap';

  const SectionHeader = ({ id, title }: { id: ToolSectionId; title: string }) => {
    const isOpen = openSection === id;
    return (
      <button
        type="button"
        onClick={() => toggleSection(id)}
        className="w-full flex items-center justify-between px-4 py-3 text-left text-sm font-medium text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
      >
        <span>{title}</span>
        {isOpen ? (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
        )}
      </button>
    );
  };

  return (
    <aside className="w-full lg:w-[304px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col lg:h-[calc(100vh-3.5rem)] lg:sticky lg:top-14 transition-colors">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100 lg:pointer-events-none"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500 lg:hidden" />
          <span>Pandas cleaning tools</span>
          {steps.filter((s) => s.enabled).length > 0 && (
            <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400 lg:hidden tabular-nums">
              ({steps.filter((s) => s.enabled).length})
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform lg:hidden ${mobileOpen ? 'rotate-180' : ''}`}
          />
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={steps.length === 0 || isRunning}
            onClick={onUndo}
            title="Undo last step"
            aria-label="Undo last step"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={steps.length === 0 || isRunning}
            onClick={onResetAll}
            title="Reset all steps"
            aria-label="Reset all steps"
            className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className={`${mobileOpen ? 'block' : 'hidden'} lg:block flex-1 overflow-y-auto clean-scroll divide-y divide-slate-200 dark:divide-slate-800`}>
        {/* 1. Automated Quick Clean */}
        <div>
          <SectionHeader id="auto" title="Auto-clean recipe" />
          {openSection === 'auto' && (
            <div className="px-4 pb-4 space-y-2.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select steps to run together as editable Pandas transformations.
              </p>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={autoPlaceholders} onChange={(e) => setAutoPlaceholders(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Convert placeholders (N/A, null, -) to NaN</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={autoWhitespace} onChange={(e) => setAutoWhitespace(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Strip whitespace & extra spaces</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={autoDuplicates} onChange={(e) => setAutoDuplicates(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Remove exact duplicate rows</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={autoCastTypes} onChange={(e) => setAutoCastTypes(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Auto-cast dates, numbers & booleans</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={autoImputeNumeric} onChange={(e) => setAutoImputeNumeric(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Impute numeric nulls with median</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={autoImputeMode} onChange={(e) => setAutoImputeMode(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Fill remaining nulls with mode</span>
              </label>
              <button
                type="button"
                disabled={isRunning}
                onClick={handleRunAutoClean}
                className={`${btnPrimary} mt-2 inline-flex items-center justify-center gap-1.5`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Run auto-clean</span>
              </button>
            </div>
          )}
        </div>

        {/* 2. Missing Values */}
        <div>
          <SectionHeader id="missing" title="Missing values" />
          {openSection === 'missing' && (
            <div className="px-4 pb-4 space-y-3">
              <div>
                <label className={labelClass} htmlFor="missing-col">Column</label>
                <select id="missing-col" value={resolvedMissingCol} onChange={(e) => setMissingCol(e.target.value)} className={inputClass}>
                  <option value="__ALL__">All eligible columns</option>
                  {columns.map((c) => (
                    <option key={c} value={c}>{c} ({dtypes[c] ?? 'object'})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass} htmlFor="impute-strategy">Imputation method</label>
                <select id="impute-strategy" value={imputeStrategy} onChange={(e) => setImputeStrategy(e.target.value as ImputeStrategy)} className={inputClass}>
                  <option value="mean">Mean (numeric)</option>
                  <option value="median">Median (numeric)</option>
                  <option value="mode">Mode (most frequent)</option>
                  <option value="constant">Constant value</option>
                  <option value="ffill">Forward fill (ffill)</option>
                  <option value="bfill">Backward fill (bfill)</option>
                </select>
              </div>
              {imputeStrategy === 'constant' && (
                <div>
                  <label className={labelClass} htmlFor="impute-const">Constant fill value</label>
                  <input id="impute-const" type="text" value={imputeConst} onChange={(e) => setImputeConst(e.target.value)} className={inputClass} placeholder="e.g. 0 or Unknown" />
                </div>
              )}
              <button type="button" disabled={isRunning} onClick={handleApplyImpute} className={btnPrimary}>
                Impute missing values
              </button>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Or drop missing rows</span>
                  <select value={dropHow} onChange={(e) => setDropHow(e.target.value as 'any' | 'all')} className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs">
                    <option value="any">how='any'</option>
                    <option value="all">how='all'</option>
                  </select>
                </div>
                <button type="button" disabled={isRunning} onClick={handleDropMissingRows} className={btnSecondary}>
                  Drop rows with NaN
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 3. Duplicates */}
        <div>
          <SectionHeader id="duplicates" title="Duplicate removal" />
          {openSection === 'duplicates' && (
            <div className="px-4 pb-4 space-y-3">
              <div>
                <span className={labelClass}>Match subset (leave empty for full row)</span>
                <div className="max-h-32 overflow-y-auto clean-scroll rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                  {columns.map((c) => (
                    <label key={c} className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <input type="checkbox" checked={dupSubset.includes(c)} onChange={() => toggleDupCol(c)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                      <span className="truncate font-mono">{c}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className={labelClass} htmlFor="dup-keep">Keep strategy</label>
                <select id="dup-keep" value={dupKeep} onChange={(e) => setDupKeep(e.target.value as DuplicateKeep)} className={inputClass}>
                  <option value="first">Keep first occurrence</option>
                  <option value="last">Keep last occurrence</option>
                  <option value="none">Drop all duplicates (keep=False)</option>
                </select>
              </div>
              <button type="button" disabled={isRunning} onClick={handleDropDuplicates} className={btnPrimary}>
                Remove duplicates
              </button>
            </div>
          )}
        </div>

        {/* 4. Columns */}
        <div>
          <SectionHeader id="columns" title="Drop, rename & fill columns" />
          {openSection === 'columns' && (
            <div className="px-4 pb-4 space-y-3">
              <div>
                <label className={labelClass} htmlFor="col-target">Target column</label>
                <select id="col-target" value={resolvedColTarget} onChange={(e) => setColTarget(e.target.value)} className={inputClass}>
                  {columns.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <button type="button" disabled={isRunning || !resolvedColTarget} onClick={handleDropColumn} className={btnSecondary}>
                Drop selected column
              </button>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <label className={labelClass} htmlFor="rename-col">Rename column</label>
                <input id="rename-col" type="text" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} placeholder="New column name" className={inputClass} />
                <button
                  type="button"
                  disabled={isRunning || !renameValue.trim() || columns.includes(renameValue.trim())}
                  onClick={handleRenameColumn}
                  className={btnSecondary}
                >
                  Rename column
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <label className={labelClass} htmlFor="fill-col-val">Fill column with value</label>
                <input id="fill-col-val" type="text" value={fillColValue} onChange={(e) => setFillColValue(e.target.value)} className={inputClass} />
                <select value={fillColMode} onChange={(e) => setFillColMode(e.target.value as 'missing_only' | 'all_rows')} className={inputClass}>
                  <option value="missing_only">Fill missing cells only</option>
                  <option value="all_rows">Overwrite entire column</option>
                </select>
                <button type="button" disabled={isRunning || !resolvedColTarget} onClick={handleFillColumn} className={btnPrimary}>
                  Fill column
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <label className={labelClass} htmlFor="ph-tokens">Placeholder strings to NaN</label>
                <input id="ph-tokens" type="text" value={placeholderText} onChange={(e) => setPlaceholderText(e.target.value)} className={inputClass} />
                <button type="button" disabled={isRunning} onClick={handleNormalizePlaceholders} className={btnSecondary}>
                  Replace placeholders with NaN
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 5. Text Normalization */}
        <div>
          <SectionHeader id="text" title="Text normalization" />
          {openSection === 'text' && (
            <div className="px-4 pb-4 space-y-3">
              <div>
                <label className={labelClass} htmlFor="text-col">Column</label>
                <select id="text-col" value={resolvedTextCol} onChange={(e) => setTextCol(e.target.value)} className={inputClass}>
                  <option value="__ALL__">All text columns</option>
                  {columns.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={collapseSpaces} onChange={(e) => setCollapseSpaces(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                <span>Collapse multiple internal spaces</span>
              </label>

              <button type="button" disabled={isRunning} onClick={handleStripWhitespace} className={btnPrimary}>
                Strip whitespace
              </button>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <label className={labelClass}>Text case</label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {([
                    { id: 'lower', label: 'lower' },
                    { id: 'upper', label: 'UPPER' },
                    { id: 'title', label: 'Title' },
                  ] as const).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setCaseMode(m.id)}
                      className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                        caseMode === m.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button type="button" disabled={isRunning} onClick={handleCaseNormalize} className={btnSecondary}>
                  Normalize text case
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 6. Data Type Casting */}
        <div>
          <SectionHeader id="types" title="Data type casting" />
          {openSection === 'types' && (
            <div className="px-4 pb-4 space-y-3">
              <button type="button" disabled={isRunning} onClick={handleAutoCast} className={btnPrimary}>
                Auto-cast all eligible columns
              </button>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div>
                  <label className={labelClass} htmlFor="cast-col">Manual column cast</label>
                  <select id="cast-col" value={resolvedCastCol} onChange={(e) => setCastCol(e.target.value)} className={inputClass}>
                    {columns.map((c) => (
                      <option key={c} value={c}>{c} ({dtypes[c] ?? 'object'})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="cast-target">Target type</label>
                  <select id="cast-target" value={castTarget} onChange={(e) => setCastTarget(e.target.value as CastTargetType)} className={inputClass}>
                    <option value="numeric">Numeric (errors='coerce')</option>
                    <option value="datetime">Datetime (pd.to_datetime)</option>
                    <option value="boolean">Boolean (yes/no/1/0)</option>
                    <option value="string">String</option>
                  </select>
                </div>

                {castTarget === 'numeric' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={stripSymbols} onChange={(e) => setStripSymbols(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                    <span>Strip currency, commas & % symbols</span>
                  </label>
                )}

                {castTarget === 'datetime' && (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={dayFirst} onChange={(e) => setDayFirst(e.target.checked)} className="rounded border-slate-300 dark:border-slate-600 text-blue-700" />
                      <span>Day-first parsing (DD/MM/YYYY)</span>
                    </label>
                    <select value={dateFormat} onChange={(e) => setDateFormat(e.target.value as 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY')} className={inputClass}>
                      <option value="YYYY-MM-DD">Display: YYYY-MM-DD</option>
                      <option value="MM/DD/YYYY">Display: MM/DD/YYYY</option>
                      <option value="DD/MM/YYYY">Display: DD/MM/YYYY</option>
                    </select>
                  </div>
                )}

                <button type="button" disabled={isRunning || !resolvedCastCol} onClick={handleManualCast} className={btnSecondary}>
                  Cast column type
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Applied Pipeline History */}
        <div className="p-4">
          <div className="flex items-center justify-between mb-2.5">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Applied steps
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {steps.filter((s) => s.enabled).length} / {steps.length}
            </span>
          </div>

          {steps.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              No steps yet. Run auto-clean or apply an individual Pandas operation above.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {steps.map((step, idx) => {
                const log = logByStepId.get(step.id);
                const isEditable =
                  Boolean(onUpdateStep) &&
                  (step.type === 'edit_cell' ||
                    step.type === 'fill_column' ||
                    step.type === 'rename_column' ||
                    (step.type === 'fill_missing' && step.params.strategy === 'constant'));
                const isEditingThis = editingStepId === step.id;

                const startEditStep = () => {
                  let initial = '';
                  if (step.type === 'edit_cell') {
                    initial =
                      step.params.editValue === null || step.params.editValue === undefined
                        ? ''
                        : String(step.params.editValue);
                  } else if (step.type === 'rename_column') {
                    initial = step.params.newName ?? '';
                  } else {
                    initial = step.params.constantValue ?? '';
                  }
                  setEditingStepId(step.id);
                  setEditingStepDraft(initial);
                };

                const commitEditStep = () => {
                  if (!onUpdateStep) {
                    setEditingStepId(null);
                    return;
                  }
                  if (step.type === 'edit_cell') {
                    const nextVal = editingStepDraft === '' ? null : editingStepDraft;
                    const displayVal = nextVal === null ? 'NaN' : `'${nextVal}'`;
                    const rowNum = (step.params.editOrigIndex ?? 0) + 1;
                    onUpdateStep(step.id, {
                      label: `Edit row ${rowNum} · '${step.params.editColumn ?? ''}' → ${displayVal}`,
                      params: { editValue: nextVal },
                    });
                  } else if (step.type === 'rename_column') {
                    const trimmed = editingStepDraft.trim();
                    if (trimmed && trimmed !== step.params.oldName) {
                      onUpdateStep(step.id, {
                        label: `Rename '${step.params.oldName ?? ''}' to '${trimmed}'`,
                        params: { newName: trimmed },
                      });
                    }
                  } else if (step.type === 'fill_column') {
                    const colName = step.params.columns?.[0] ?? 'column';
                    const modeText = step.params.fillMode === 'all_rows' ? 'all rows' : 'missing';
                    onUpdateStep(step.id, {
                      label: `Fill '${colName}' (${modeText}) with '${editingStepDraft}'`,
                      params: { constantValue: editingStepDraft },
                    });
                  } else if (step.type === 'fill_missing' && step.params.strategy === 'constant') {
                    const scopeLabel = step.params.columns?.[0]
                      ? `'${step.params.columns[0]}'`
                      : 'all eligible columns';
                    onUpdateStep(step.id, {
                      label: `Fill missing in ${scopeLabel} with constant (${editingStepDraft || 'empty'})`,
                      params: { constantValue: editingStepDraft },
                    });
                  }
                  setEditingStepId(null);
                };

                return (
                  <li
                    key={step.id}
                    className={`rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      step.enabled
                        ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40'
                        : 'border-dashed border-slate-200 dark:border-slate-800 opacity-60'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={step.enabled}
                        onChange={() => onToggleStep(step.id)}
                        aria-label={`Toggle step ${idx + 1}`}
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-700"
                      />
                      <div className="flex-1 min-w-0">
                        <div className={`font-medium text-slate-800 dark:text-slate-200 leading-snug ${step.enabled ? '' : 'line-through'}`}>
                          {step.label}
                        </div>
                        {isEditingThis && (
                          <div className="mt-1.5 flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              value={editingStepDraft}
                              onChange={(e) => setEditingStepDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitEditStep();
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingStepId(null);
                                }
                              }}
                              placeholder={step.type === 'edit_cell' ? 'Empty = NaN' : 'New value'}
                              className="flex-1 min-w-0 rounded border border-blue-600 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={commitEditStep}
                              aria-label="Save step edit"
                              className="p-1 rounded text-emerald-700 hover:bg-emerald-100 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingStepId(null)}
                              aria-label="Cancel step edit"
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                        {log && step.enabled && !isEditingThis && (
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {log.rowsBefore !== log.rowsAfter
                              ? `${log.rowsBefore} → ${log.rowsAfter} rows`
                              : `${log.affectedCells} cells`}
                            {log.coercedToNull > 0 && (
                              <span className="text-amber-700 dark:text-amber-400">
                                {' '}· {log.coercedToNull} coerced
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {isEditable && !isEditingThis && (
                          <button
                            type="button"
                            onClick={startEditStep}
                            aria-label={`Edit ${step.label}`}
                            title="Edit step value"
                            className="p-0.5 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemoveStep(step.id)}
                          aria-label={`Remove ${step.label}`}
                          className="p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
