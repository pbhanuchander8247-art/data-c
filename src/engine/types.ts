export type CellValue = string | number | boolean | null;

export type DataRow = Record<string, CellValue>;

export type SourceFormat = 'csv' | 'tsv' | 'xlsx' | 'xls' | 'json' | 'sample';

export type EngineStatus =
  | 'idle'
  | 'loading-runtime'
  | 'loading-packages'
  | 'ready'
  | 'running'
  | 'error';

export type ImputeStrategy = 'mean' | 'median' | 'mode' | 'constant' | 'ffill' | 'bfill';

export type CaseMode = 'lower' | 'upper' | 'title';

export type DuplicateKeep = 'first' | 'last' | 'none';

export type CastTargetType = 'auto' | 'numeric' | 'datetime' | 'boolean' | 'string';

export type CleaningStepType =
  | 'normalize_placeholders'
  | 'strip_whitespace'
  | 'case_normalize'
  | 'drop_duplicates'
  | 'fill_missing'
  | 'drop_missing_rows'
  | 'drop_columns'
  | 'rename_column'
  | 'fill_column'
  | 'cast_type'
  | 'auto_cast'
  | 'edit_cell'
  | 'add_row'
  | 'delete_row';

export interface CleaningStep {
  id: string;
  type: CleaningStepType;
  label: string;
  enabled: boolean;
  params: {
    columns?: string[];
    strategy?: ImputeStrategy;
    constantValue?: string;
    caseMode?: CaseMode;
    collapseSpaces?: boolean;
    keep?: DuplicateKeep;
    how?: 'any' | 'all';
    oldName?: string;
    newName?: string;
    fillMode?: 'missing_only' | 'all_rows';
    placeholders?: string[];
    targetType?: CastTargetType;
    stripSymbols?: boolean;
    dayFirst?: boolean;
    dateFormat?: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY';
    editOrigIndex?: number;
    editColumn?: string;
    editValue?: CellValue;
    newRowValues?: Record<string, CellValue>;
  };
  appliedAt: number;
}

export interface StepExecutionLog {
  stepId: string;
  label: string;
  rowsBefore: number;
  rowsAfter: number;
  affectedCells: number;
  coercedToNull: number;
  notes: string[];
}

export type ColumnRole = 'numeric' | 'datetime' | 'boolean' | 'categorical' | 'text' | 'id';

export interface ColumnStats {
  name: string;
  dtype: string;
  role: ColumnRole;
  nonNullCount: number;
  nullCount: number;
  nullPct: number;
  uniqueCount: number;
  sampleValues: string[];
  topValues: Array<{ value: string; count: number; pct: number }>;
  mode?: {
    value: string;
    count: number;
    pct: number;
  } | null;
  numeric?: {
    sum: number | null;
    min: number | null;
    q1: number | null;
    median: number | null;
    mean: number | null;
    q3: number | null;
    max: number | null;
    std: number | null;
    iqr: number | null;
    outlierCount: number;
  };
  dateRange?: {
    min: string | null;
    max: string | null;
  };
  whitespaceCount: number;
  inferredHint?: 'numeric' | 'datetime' | 'boolean' | null;
}

export interface DatasetMetrics {
  rowCount: number;
  colCount: number;
  missingCells: number;
  missingPct: number;
  duplicateRows: number;
  memoryBytes: number;
}

export type CustomKpiMetric =
  | 'sum'
  | 'mean'
  | 'median'
  | 'min'
  | 'max'
  | 'std'
  | 'iqr'
  | 'count'
  | 'nunique'
  | 'null_pct'
  | 'mode';

export interface CustomKpiDefinition {
  id: string;
  label: string;
  column: string;
  metric: CustomKpiMetric;
}

export interface PipelineResult {
  columns: string[];
  rows: DataRow[];
  rowOrigIndices: number[];
  dtypes: Record<string, string>;
  columnStats: ColumnStats[];
  originalMetrics: DatasetMetrics;
  cleanedMetrics: DatasetMetrics;
  stepLogs: StepExecutionLog[];
  renamedMap: Record<string, string>; // currentCol -> originalCol
  droppedOrigIndices: number[];
  changedCellCount: number;
  executionMs: number;
}

export interface LoadedDataset {
  id: string;
  name: string;
  sourceFormat: SourceFormat;
  sheetName?: string;
  availableSheets?: string[];
  columns: string[];
  rows: DataRow[];
  parseWarnings?: string[];
  loadedAt: number;
}

export interface PendingWorkbook {
  fileName: string;
  sheetNames: string[];
  arrayBuffer: ArrayBuffer;
}
