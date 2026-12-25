import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { CellValue, DataRow, LoadedDataset, PipelineResult } from '../engine/types';
import { compareCellValues, formatCellDisplay, isValuesEqual } from '../utils/format';

type ViewMode = 'diff' | 'cleaned' | 'original';
type RowFilter = 'all' | 'changed' | 'nulls';

interface TableEntry {
  origIndex: number;
  isDropped: boolean;
  isAdded: boolean;
  displayRow: DataRow;
  origRow: DataRow | null;
  hasChange: boolean;
  hasNull: boolean;
}

interface EditingCell {
  origIndex: number;
  column: string;
  draft: string;
}

interface DataPreviewTableProps {
  dataset: LoadedDataset;
  result: PipelineResult;
  isRunning?: boolean;
  onEditCell?: (origIndex: number, column: string, newValue: CellValue) => void;
  onDeleteRow?: (origIndex: number) => void;
  onAddRow?: (values: Record<string, CellValue>) => void;
  onRenameColumn?: (oldName: string, newName: string) => void;
}

function parseDraftValue(draft: string, dtype: string): CellValue {
  if (draft === '') return null;
  const trimmed = draft.trim();
  if (trimmed === '') return draft;
  if (dtype.includes('bool')) {
    const low = trimmed.toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return true;
    if (low === 'false' || low === '0' || low === 'no') return false;
  }
  if ((dtype.includes('int') || dtype.includes('float')) && !Number.isNaN(Number(trimmed))) {
    return Number(trimmed);
  }
  return draft;
}

export function DataPreviewTable({
  dataset,
  result,
  isRunning = false,
  onEditCell,
  onDeleteRow,
  onAddRow,
  onRenameColumn,
}: DataPreviewTableProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('diff');
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [showDropped, setShowDropped] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);

  const [editMode, setEditMode] = useState<boolean>(false);
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [renamingCol, setRenamingCol] = useState<{ oldName: string; draft: string } | null>(null);
  const [showAddRow, setShowAddRow] = useState<boolean>(false);
  const [newRowDraft, setNewRowDraft] = useState<Record<string, string>>({});

  const cellInputRef = useRef<HTMLInputElement | null>(null);
  const headerInputRef = useRef<HTMLInputElement | null>(null);

  const canEdit = viewMode !== 'original' && Boolean(onEditCell) && !isRunning;

  useEffect(() => {
    if (editingCell && cellInputRef.current) {
      cellInputRef.current.focus();
      cellInputRef.current.select();
    }
  }, [editingCell?.origIndex, editingCell?.column]);

  useEffect(() => {
    if (renamingCol && headerInputRef.current) {
      headerInputRef.current.focus();
      headerInputRef.current.select();
    }
  }, [renamingCol?.oldName]);

  useEffect(() => {
    if (viewMode === 'original') {
      setEditMode(false);
      setEditingCell(null);
      setRenamingCol(null);
      setShowAddRow(false);
    }
  }, [viewMode]);

  const activeColumns = viewMode === 'original' ? dataset.columns : result.columns;

  const entries = useMemo<TableEntry[]>(() => {
    const out: TableEntry[] = [];

    if (viewMode === 'original') {
      dataset.rows.forEach((row, idx) => {
        const hasNull = dataset.columns.some((c) => row[c] === null || row[c] === undefined || row[c] === '');
        out.push({
          origIndex: idx,
          isDropped: false,
          isAdded: false,
          displayRow: row,
          origRow: row,
          hasChange: false,
          hasNull,
        });
      });
      return out;
    }

    result.rows.forEach((row, pos) => {
      const origIdx = result.rowOrigIndices[pos] ?? pos;
      const isAdded = origIdx >= dataset.rows.length;
      const origRow = !isAdded ? dataset.rows[origIdx] ?? null : null;
      let hasChange = isAdded;
      let hasNull = false;

      for (const col of result.columns) {
        const curVal = row[col];
        if (curVal === null || curVal === undefined) hasNull = true;
        if (origRow) {
          const origColName = result.renamedMap[col] ?? col;
          if (!isValuesEqual(origRow[origColName], curVal)) {
            hasChange = true;
          }
        }
      }

      out.push({
        origIndex: origIdx,
        isDropped: false,
        isAdded,
        displayRow: row,
        origRow,
        hasChange,
        hasNull,
      });
    });

    if (viewMode === 'diff' && showDropped && result.droppedOrigIndices.length > 0) {
      result.droppedOrigIndices.forEach((origIdx) => {
        const origRow = dataset.rows[origIdx];
        if (!origRow) return;
        const mappedRow: DataRow = {};
        for (const col of result.columns) {
          const origColName = result.renamedMap[col] ?? col;
          mappedRow[col] = origRow[origColName] ?? null;
        }
        out.push({
          origIndex: origIdx,
          isDropped: true,
          isAdded: false,
          displayRow: mappedRow,
          origRow,
          hasChange: true,
          hasNull: result.columns.some((c) => mappedRow[c] === null || mappedRow[c] === undefined),
        });
      });
      out.sort((a, b) => a.origIndex - b.origIndex);
    }

    return out;
  }, [dataset, result, viewMode, showDropped]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = entries.filter((entry) => {
      if (rowFilter === 'changed' && !entry.hasChange) return false;
      if (rowFilter === 'nulls' && !entry.hasNull) return false;
      if (q) {
        return activeColumns.some((col) => {
          const v = entry.displayRow[col];
          if (v !== null && v !== undefined && String(v).toLowerCase().includes(q)) return true;
          if (viewMode === 'diff' && entry.origRow) {
            const origColName = result.renamedMap[col] ?? col;
            const ov = entry.origRow[origColName];
            if (ov !== null && ov !== undefined && String(ov).toLowerCase().includes(q)) return true;
          }
          return false;
        });
      }
      return true;
    });

    if (sortCol && activeColumns.includes(sortCol)) {
      list = [...list].sort((a, b) => compareCellValues(a.displayRow[sortCol], b.displayRow[sortCol], sortDir));
    }

    return list;
  }, [entries, rowFilter, search, activeColumns, sortCol, sortDir, viewMode, result.renamedMap]);

  const totalRows = filteredAndSorted.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * pageSize;
  const pageRows = filteredAndSorted.slice(startIdx, startIdx + pageSize);

  const nullCountByCol = useMemo(() => {
    const map: Record<string, number> = {};
    if (viewMode === 'original') {
      dataset.columns.forEach((col) => {
        let count = 0;
        dataset.rows.forEach((r) => {
          if (r[col] === null || r[col] === undefined) count++;
        });
        map[col] = count;
      });
    } else {
      result.columnStats.forEach((cs) => {
        map[cs.name] = cs.nullCount;
      });
    }
    return map;
  }, [viewMode, dataset, result.columnStats]);

  const handleSort = (col: string) => {
    if (renamingCol?.oldName === col) return;
    if (sortCol !== col) {
      setSortCol(col);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortCol(null);
    }
    setPage(1);
  };

  const startEditingCell = (entry: TableEntry, col: string) => {
    if (!canEdit || entry.isDropped) return;
    const curVal = entry.displayRow[col];
    setEditingCell({
      origIndex: entry.origIndex,
      column: col,
      draft: curVal === null || curVal === undefined ? '' : String(curVal),
    });
  };

  const commitCellEdit = (overrideNull = false) => {
    if (!editingCell || !onEditCell) {
      setEditingCell(null);
      return;
    }
    const entry = entries.find((e) => !e.isDropped && e.origIndex === editingCell.origIndex);
    const prevVal: CellValue = entry ? (entry.displayRow[editingCell.column] ?? null) : null;
    const dtype = result.dtypes[editingCell.column] ?? 'object';
    const nextVal: CellValue = overrideNull ? null : parseDraftValue(editingCell.draft, dtype);

    if (!isValuesEqual(prevVal, nextVal)) {
      onEditCell(editingCell.origIndex, editingCell.column, nextVal);
    }
    setEditingCell(null);
  };

  const commitColumnRename = () => {
    if (!renamingCol || !onRenameColumn) {
      setRenamingCol(null);
      return;
    }
    const trimmed = renamingCol.draft.trim();
    if (trimmed && trimmed !== renamingCol.oldName && !result.columns.includes(trimmed)) {
      onRenameColumn(renamingCol.oldName, trimmed);
    }
    setRenamingCol(null);
  };

  const handleSubmitAddRow = () => {
    if (!onAddRow) return;
    const values: Record<string, CellValue> = {};
    for (const col of result.columns) {
      const raw = newRowDraft[col] ?? '';
      const dtype = result.dtypes[col] ?? 'object';
      values[col] = raw === '' ? null : parseDraftValue(raw, dtype);
    }
    onAddRow(values);
    setNewRowDraft({});
    setShowAddRow(false);
    // Jump to last page so user sees the appended row
    setPage(Math.max(1, Math.ceil((totalRows + 1) / pageSize)));
  };

  const renderCell = (entry: TableEntry, col: string) => {
    const isEditingThis =
      editingCell !== null &&
      !entry.isDropped &&
      editingCell.origIndex === entry.origIndex &&
      editingCell.column === col;

    if (isEditingThis) {
      return (
        <div
          className="flex items-center gap-1 min-w-[160px]"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            ref={cellInputRef}
            type="text"
            value={editingCell.draft}
            onChange={(e) =>
              setEditingCell((prev) => (prev ? { ...prev, draft: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitCellEdit(false);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setEditingCell(null);
              }
            }}
            placeholder="Empty = NaN"
            aria-label={`Edit ${col} row ${entry.origIndex + 1}`}
            className="flex-1 min-w-[80px] rounded border border-blue-600 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <button
            type="button"
            onClick={() => commitCellEdit(false)}
            title="Save (Enter)"
            aria-label="Save cell edit"
            className="p-0.5 rounded text-emerald-700 hover:bg-emerald-100 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => commitCellEdit(true)}
            title="Set to NaN (empty)"
            aria-label="Set cell to NaN"
            className="px-1 py-0.5 rounded text-[10px] font-mono text-amber-700 hover:bg-amber-100 dark:text-amber-400 dark:hover:bg-amber-950/60"
          >
            NaN
          </button>
          <button
            type="button"
            onClick={() => setEditingCell(null)}
            title="Cancel (Esc)"
            aria-label="Cancel cell edit"
            className="p-0.5 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    const curVal: CellValue = entry.displayRow[col] ?? null;

    if (viewMode === 'diff' && entry.isDropped) {
      return (
        <span className="line-through text-red-700/80 dark:text-red-400/80">
          {formatCellDisplay(curVal)}
        </span>
      );
    }

    if (viewMode === 'diff' && entry.origRow) {
      const origColName = result.renamedMap[col] ?? col;
      const rawVal: CellValue = entry.origRow[origColName] ?? null;
      if (!isValuesEqual(rawVal, curVal)) {
        return (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-slate-400 dark:text-slate-500 line-through truncate max-w-[110px]" title={formatCellDisplay(rawVal)}>
              {formatCellDisplay(rawVal)}
            </span>
            <span className="text-slate-400 shrink-0" aria-hidden="true">→</span>
            <span
              className={`font-medium truncate ${
                curVal === null
                  ? 'italic text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
              title={formatCellDisplay(curVal)}
            >
              {formatCellDisplay(curVal)}
            </span>
          </div>
        );
      }
    }

    if (curVal === null || curVal === undefined) {
      return <span className="italic text-amber-700 dark:text-amber-400">NaN</span>;
    }

    return (
      <span className="truncate block" title={String(curVal)}>
        {typeof curVal === 'boolean' ? (curVal ? 'true' : 'false') : String(curVal)}
      </span>
    );
  };

  const isNumericCol = (col: string) => {
    if (viewMode === 'original') return false;
    const dtype = result.dtypes[col] ?? '';
    return dtype.includes('int') || dtype.includes('float');
  };

  const showActionsCol = editMode && viewMode !== 'original' && Boolean(onDeleteRow);

  return (
    <div className="flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden">
      {/* Toolbar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* View Mode Segmented Control */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="Comparison view mode">
            {([
              { id: 'diff', label: 'Before / After' },
              { id: 'cleaned', label: 'Cleaned' },
              { id: 'original', label: 'Original' },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setViewMode(m.id);
                  setPage(1);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  viewMode === m.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Row Filter Segmented Control */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="Row filter">
            {([
              { id: 'all', label: 'All rows' },
              { id: 'changed', label: 'Changed' },
              { id: 'nulls', label: 'Has NaN' },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                disabled={viewMode === 'original' && f.id === 'changed'}
                onClick={() => {
                  setRowFilter(f.id);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
                  rowFilter === f.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {viewMode === 'diff' && result.droppedOrigIndices.length > 0 && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer ml-1 whitespace-nowrap">
              <input
                type="checkbox"
                checked={showDropped}
                onChange={(e) => {
                  setShowDropped(e.target.checked);
                  setPage(1);
                }}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-700"
              />
              <span>Show removed ({result.droppedOrigIndices.length})</span>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {viewMode !== 'original' && onEditCell && (
            <button
              type="button"
              aria-pressed={editMode}
              onClick={() => {
                setEditMode((v) => !v);
                setEditingCell(null);
                setRenamingCol(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                editMode
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{editMode ? 'Editing on' : 'Edit mode'}</span>
            </button>
          )}

          {viewMode !== 'original' && onAddRow && (
            <button
              type="button"
              disabled={isRunning || result.columns.length === 0}
              onClick={() => setShowAddRow((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add row</span>
            </button>
          )}

          <div className="relative flex-1 sm:w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search values..."
              aria-label="Search table values"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-7 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Inline Add Row Drawer */}
      {showAddRow && viewMode !== 'original' && onAddRow && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmitAddRow();
          }}
          className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Add new row (leave blank for NaN)
            </div>
            <button
              type="button"
              onClick={() => setShowAddRow(false)}
              aria-label="Close add row form"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {result.columns.map((col) => (
              <div key={col} className="min-w-0">
                <label className="block text-[11px] font-mono text-slate-600 dark:text-slate-400 mb-1 truncate">
                  {col} <span className="text-slate-400">({result.dtypes[col] ?? 'object'})</span>
                </label>
                <input
                  type="text"
                  value={newRowDraft[col] ?? ''}
                  onChange={(e) =>
                    setNewRowDraft((prev) => ({ ...prev, [col]: e.target.value }))
                  }
                  placeholder="NaN"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setNewRowDraft({});
                setShowAddRow(false);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isRunning}
              className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
            >
              Append row
            </button>
          </div>
        </form>
      )}

      {/* Subtle Editing Hint Strip */}
      {editMode && viewMode !== 'original' && (
        <div className="px-4 py-1.5 border-b border-blue-200/70 dark:border-blue-900/50 bg-blue-50/70 dark:bg-blue-950/30 text-[11px] text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            Click any cell to edit values, click a header pencil icon to rename a column, or use the trash icon to delete a row. Every change is tracked as an undoable Pandas step.
          </span>
        </div>
      )}

      {/* Scrollable Data Grid */}
      <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-21rem)] min-h-[320px] clean-scroll">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="sticky left-0 z-20 bg-slate-50 dark:bg-slate-800/95 w-14 px-3 py-2.5 text-right text-[11px] font-medium text-slate-500 dark:text-slate-400 font-mono border-r border-slate-200 dark:border-slate-700">
                #
              </th>
              {activeColumns.map((col) => {
                const isSorted = sortCol === col;
                const dtype = viewMode === 'original' ? 'raw' : result.dtypes[col] ?? 'object';
                const nulls = nullCountByCol[col] ?? 0;
                const numeric = isNumericCol(col);
                const isRenamingThis = renamingCol?.oldName === col;

                return (
                  <th
                    key={col}
                    className={`min-w-[140px] max-w-[260px] px-3 py-2 border-r border-slate-200/70 dark:border-slate-800 last:border-r-0 select-none ${
                      numeric ? 'text-right' : 'text-left'
                    }`}
                  >
                    {isRenamingThis ? (
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          ref={headerInputRef}
                          type="text"
                          value={renamingCol.draft}
                          onChange={(e) =>
                            setRenamingCol((prev) => (prev ? { ...prev, draft: e.target.value } : null))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitColumnRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setRenamingCol(null);
                            }
                          }}
                          aria-label={`Rename column ${col}`}
                          className="flex-1 min-w-[70px] rounded border border-blue-600 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={commitColumnRename}
                          aria-label="Confirm rename"
                          className="p-0.5 rounded text-emerald-700 hover:bg-emerald-100 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingCol(null)}
                          aria-label="Cancel rename"
                          className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className={`flex items-center gap-1 ${numeric ? 'justify-end' : 'justify-between'}`}>
                        <button
                          type="button"
                          onClick={() => handleSort(col)}
                          className={`min-w-0 flex items-center gap-1.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                            numeric ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100 font-mono">
                            {col}
                          </span>
                          <span className="shrink-0 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200">
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-50 group-hover:opacity-100" />
                            )}
                          </span>
                        </button>
                        {editMode && viewMode !== 'original' && onRenameColumn && (
                          <button
                            type="button"
                            onClick={() => setRenamingCol({ oldName: col, draft: col })}
                            title={`Rename '${col}'`}
                            aria-label={`Rename column ${col}`}
                            className="p-0.5 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 shrink-0"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                    <div className={`mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap ${numeric ? 'text-right' : 'text-left'}`}>
                      {dtype}
                      {nulls > 0 && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="text-amber-700 dark:text-amber-400">{nulls} null</span>
                        </>
                      )}
                    </div>
                  </th>
                );
              })}
              {showActionsCol && (
                <th className="sticky right-0 z-20 bg-slate-50 dark:bg-slate-800/95 w-12 px-2 py-2.5 text-center text-[11px] font-medium text-slate-500 dark:text-slate-400 border-l border-slate-200 dark:border-slate-700">
                  Del
                </th>
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs font-mono tabular-nums">
            {pageRows.length === 0 ? (
              <tr>
                <td
                  colSpan={activeColumns.length + 1 + (showActionsCol ? 1 : 0)}
                  className="px-6 py-12 text-center font-sans text-sm text-slate-500 dark:text-slate-400"
                >
                  No rows match the current search or filter.
                </td>
              </tr>
            ) : (
              pageRows.map((entry) => (
                <tr
                  key={`${entry.isDropped ? 'd' : 'r'}_${entry.origIndex}`}
                  className={`h-9 transition-colors ${
                    entry.isDropped
                      ? 'bg-red-50/60 dark:bg-red-950/25'
                      : entry.isAdded
                        ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td
                    className={`sticky left-0 z-10 px-3 py-1.5 text-right text-[11px] border-r border-slate-200/70 dark:border-slate-800 select-none ${
                      entry.isDropped
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                        : entry.isAdded
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                          : 'bg-white dark:bg-slate-900 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {entry.isDropped
                      ? `-${entry.origIndex + 1}`
                      : entry.isAdded
                        ? `+${entry.origIndex + 1}`
                        : entry.origIndex + 1}
                  </td>

                  {activeColumns.map((col) => {
                    const curVal = entry.displayRow[col] ?? null;
                    const origColName = result.renamedMap[col] ?? col;
                    const rawVal = entry.origRow ? (entry.origRow[origColName] ?? null) : null;
                    const cellChanged =
                      viewMode === 'diff' &&
                      !entry.isDropped &&
                      !entry.isAdded &&
                      entry.origRow !== null &&
                      !isValuesEqual(rawVal, curVal);
                    const cellNull = curVal === null || curVal === undefined;
                    const numeric = isNumericCol(col);
                    const isEditingThis =
                      editingCell !== null &&
                      !entry.isDropped &&
                      editingCell.origIndex === entry.origIndex &&
                      editingCell.column === col;

                    return (
                      <td
                        key={col}
                        onClick={() => {
                          if (editMode && !isEditingThis) startEditingCell(entry, col);
                        }}
                        onDoubleClick={() => {
                          if (!isEditingThis) startEditingCell(entry, col);
                        }}
                        title={
                          canEdit && !entry.isDropped && !isEditingThis
                            ? editMode
                              ? 'Click to edit cell'
                              : 'Double-click to edit cell'
                            : undefined
                        }
                        className={`px-3 py-1.5 max-w-[260px] border-r border-slate-100 dark:border-slate-800/60 last:border-r-0 ${
                          numeric && !cellChanged && !isEditingThis ? 'text-right' : 'text-left'
                        } ${
                          isEditingThis
                            ? 'bg-blue-50/70 dark:bg-blue-950/35'
                            : entry.isDropped
                              ? ''
                              : cellChanged
                                ? 'bg-emerald-50/60 dark:bg-emerald-950/25'
                                : cellNull
                                  ? 'bg-amber-50/50 dark:bg-amber-950/15'
                                  : 'text-slate-800 dark:text-slate-200'
                        } ${
                          canEdit && !entry.isDropped && editMode
                            ? 'cursor-text hover:ring-1 hover:ring-inset hover:ring-blue-400 dark:hover:ring-blue-600'
                            : canEdit && !entry.isDropped
                              ? 'cursor-cell'
                              : ''
                        }`}
                      >
                        {renderCell(entry, col)}
                      </td>
                    );
                  })}

                  {showActionsCol && (
                    <td className="sticky right-0 z-10 bg-white dark:bg-slate-900 px-2 py-1 text-center border-l border-slate-200/70 dark:border-slate-800">
                      {!entry.isDropped && onDeleteRow && (
                        <button
                          type="button"
                          onClick={() => onDeleteRow(entry.origIndex)}
                          title={`Delete row ${entry.origIndex + 1}`}
                          aria-label={`Delete row ${entry.origIndex + 1}`}
                          className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <span>
            {totalRows === 0
              ? '0 rows'
              : `Rows ${startIdx + 1}–${Math.min(startIdx + pageSize, totalRows)} of ${totalRows.toLocaleString()}`}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
          <label className="inline-flex items-center gap-1.5 font-sans">
            <span>Per page</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-xs font-mono text-slate-800 dark:text-slate-200"
            >
              {[15, 25, 50, 100].map((sz) => (
                <option key={sz} value={sz}>{sz}</option>
              ))}
            </select>
          </label>
          {viewMode !== 'original' && !editMode && onEditCell && (
            <span className="hidden md:inline font-sans text-[11px] text-slate-400 dark:text-slate-500">
              Double-click any cell to edit
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setPage(1)}
            aria-label="First page"
            className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
            className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
            Page {currentPage} of {totalPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
            className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => setPage(totalPages)}
            aria-label="Last page"
            className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
