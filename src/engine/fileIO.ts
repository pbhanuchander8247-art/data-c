import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  CellValue,
  DataRow,
  LoadedDataset,
  PendingWorkbook,
  SourceFormat,
  StepExecutionLog,
} from './types';

function makeUniqueHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((raw, idx) => {
    const base = String(raw ?? '').trim().replace(/^\uFEFF/, '') || `column_${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function normalizeCellValue(val: unknown): CellValue {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'boolean') return val;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const hasTime = val.getHours() !== 0 || val.getMinutes() !== 0 || val.getSeconds() !== 0;
    return hasTime ? val.toISOString().replace('T', ' ').slice(0, 19) : val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    return JSON.stringify(val);
  }
  return String(val);
}

function looksBinary(text: string): boolean {
  const sample = text.slice(0, 1024);
  if (sample.length === 0) return false;
  let nullBytes = 0;
  for (let i = 0; i < sample.length; i++) {
    if (sample.charCodeAt(i) === 0) nullBytes++;
  }
  return nullBytes > 2;
}

function buildDatasetFromRecords(
  name: string,
  sourceFormat: SourceFormat,
  rawRows: Record<string, unknown>[],
  sheetName?: string,
  availableSheets?: string[],
  parseWarnings?: string[],
): LoadedDataset {
  if (rawRows.length === 0) {
    throw new Error('The uploaded dataset contains no data rows.');
  }

  const keyOrder: string[] = [];
  const keySet = new Set<string>();
  for (const row of rawRows) {
    if (row && typeof row === 'object') {
      for (const key of Object.keys(row)) {
        if (!keySet.has(key)) {
          keySet.add(key);
          keyOrder.push(key);
        }
      }
    }
  }

  if (keyOrder.length === 0) {
    throw new Error('Could not detect any columns in the uploaded dataset.');
  }

  const uniqueColumns = makeUniqueHeaders(keyOrder);
  const warnings: string[] = [...(parseWarnings ?? [])];
  if (keyOrder.some((k) => !k.trim())) {
    warnings.push('Blank column header(s) were automatically renamed (e.g., column_1).');
  }
  if (new Set(keyOrder.map((k) => k.trim())).size !== keyOrder.length) {
    warnings.push('Duplicate column header(s) were automatically suffixed to prevent collisions.');
  }

  const rows: DataRow[] = rawRows.map((raw) => {
    const out: DataRow = {};
    for (let i = 0; i < keyOrder.length; i++) {
      out[uniqueColumns[i]] = normalizeCellValue(raw?.[keyOrder[i]]);
    }
    return out;
  });

  return {
    id: `ds_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    sourceFormat,
    sheetName,
    availableSheets,
    columns: uniqueColumns,
    rows,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
    loadedAt: Date.now(),
  };
}

export function parseCsvText(text: string, name: string, format: 'csv' | 'tsv' = 'csv'): LoadedDataset {
  if (!text || text.trim().length === 0) {
    throw new Error('This file is empty. Upload a CSV or TSV with a header row and at least one data row.');
  }
  if (looksBinary(text)) {
    throw new Error('This file appears to contain binary data rather than readable CSV/TSV text.');
  }

  const cleanedText = text.replace(/^\uFEFF/, '');
  const result = Papa.parse<string[]>(cleanedText, {
    header: false,
    skipEmptyLines: 'greedy',
    delimiter: format === 'tsv' ? '\t' : '',
    dynamicTyping: false, // Preserve leading zeros & raw strings so Pandas handles explicit casting
  });

  const matrix = result.data;
  if (!matrix || matrix.length === 0) {
    throw new Error('The uploaded file contains no readable rows.');
  }
  if (matrix.length === 1) {
    throw new Error('This file contains only a header row and zero data rows.');
  }

  const rawHeaders = matrix[0].map((h) => String(h ?? ''));
  if (rawHeaders.length === 0 || rawHeaders.every((h) => h.trim() === '')) {
    throw new Error('No column headers were found on the first row.');
  }

  const headers = makeUniqueHeaders(rawHeaders);
  const warnings: string[] = [];

  if (result.errors && result.errors.length > 0) {
    const quoteErrors = result.errors.filter((e) => e.type === 'Quotes');
    const mismatchErrors = result.errors.filter((e) => e.type === 'FieldMismatch');
    if (quoteErrors.length > 0) {
      warnings.push(
        `Detected ${quoteErrors.length} malformed quote issue(s). Verify affected text cells in the Preview table.`,
      );
    }
    if (mismatchErrors.length > 0) {
      warnings.push(
        `${mismatchErrors.length} row(s) had mismatched column counts and were aligned with NaN values.`,
      );
    }
  }

  if (rawHeaders.some((h) => !h.trim())) {
    warnings.push('Blank column header(s) were automatically named (e.g., column_1).');
  }
  if (new Set(rawHeaders.map((h) => h.trim())).size !== rawHeaders.length) {
    warnings.push('Duplicate column header(s) were renamed with numeric suffixes.');
  }

  const rows: DataRow[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r];
    if (!line || line.every((cell) => String(cell ?? '').trim() === '')) continue;
    const row: DataRow = {};
    for (let c = 0; c < headers.length; c++) {
      const val = c < line.length ? line[c] : null;
      row[headers[c]] = val === undefined || val === null ? null : String(val);
    }
    rows.push(row);
  }

  if (rows.length === 0) {
    throw new Error('No non-empty data rows were found below the header row.');
  }

  return {
    id: `ds_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    sourceFormat: format,
    columns: headers,
    rows,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
    loadedAt: Date.now(),
  };
}

export function parseJsonText(text: string, name: string): LoadedDataset {
  if (!text || text.trim().length === 0) {
    throw new Error('This JSON file is empty. Provide a valid JSON array of row objects.');
  }
  if (looksBinary(text)) {
    throw new Error('This file appears to be binary data rather than valid JSON text.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    throw new Error(`Malformed JSON syntax${detail ? `: ${detail}` : '. Check commas, brackets, and quotes.'}`);
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      throw new Error('The JSON array is empty (0 rows).');
    }
    const objects = parsed.map((item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : { value: item },
    );
    const warnings = parsed.some((item) => !item || typeof item !== 'object' || Array.isArray(item))
      ? ['Non-object items in the JSON array were placed into a "value" column.']
      : undefined;
    return buildDatasetFromRecords(name, 'json', objects, undefined, undefined, warnings);
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const arrayKey = Object.keys(obj).find((k) => Array.isArray(obj[k]));
    if (arrayKey && Array.isArray(obj[arrayKey])) {
      const arr = obj[arrayKey] as unknown[];
      if (arr.length === 0) {
        throw new Error(`The JSON array at property "${arrayKey}" is empty (0 rows).`);
      }
      const objects = arr.map((item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : { value: item },
      );
      return buildDatasetFromRecords(name, 'json', objects, undefined, undefined, [
        `Loaded ${objects.length} rows from nested property "${arrayKey}".`,
      ]);
    }
    return buildDatasetFromRecords(name, 'json', [obj]);
  }

  throw new Error('JSON must be an array of objects or an object containing an array of rows.');
}

export function parseExcelSheet(
  arrayBuffer: ArrayBuffer,
  fileName: string,
  sheetName?: string,
): LoadedDataset {
  if (!arrayBuffer || arrayBuffer.byteLength === 0) {
    throw new Error('The uploaded Excel file is empty (0 bytes).');
  }

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: true, raw: false });
  } catch {
    throw new Error('Could not read Excel workbook. The file may be corrupted, malformed, or password-protected.');
  }

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('The Excel workbook contains no readable sheets.');
  }

  const targetSheet = sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  const ws = wb.Sheets[targetSheet];
  if (!ws) {
    throw new Error(`Sheet "${targetSheet}" could not be read.`);
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: null,
    blankrows: false,
    raw: false,
  });

  if (!matrix || matrix.length === 0) {
    throw new Error(`Sheet "${targetSheet}" is empty.`);
  }
  if (matrix.length === 1) {
    throw new Error(`Sheet "${targetSheet}" contains only a header row and zero data rows.`);
  }

  const rawHeaders = (matrix[0] as unknown[]).map((h, i) =>
    h === null || h === undefined || String(h).trim() === '' ? `column_${i + 1}` : String(h),
  );
  const headers = makeUniqueHeaders(rawHeaders);
  const warnings: string[] = [];

  if ((matrix[0] as unknown[]).some((h) => h === null || h === undefined || String(h).trim() === '')) {
    warnings.push('Blank Excel column header(s) were automatically renamed.');
  }

  const rows: DataRow[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r] as unknown[];
    if (!line || line.every((v) => v === null || v === undefined || String(v).trim() === '')) continue;
    const row: DataRow = {};
    for (let c = 0; c < headers.length; c++) {
      row[headers[c]] = normalizeCellValue(c < line.length ? line[c] : null);
    }
    rows.push(row);
  }

  if (rows.length === 0) {
    throw new Error(`Sheet "${targetSheet}" contains no non-empty data rows.`);
  }

  const ext = fileName.toLowerCase().endsWith('.xls') ? 'xls' : 'xlsx';
  return {
    id: `ds_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: fileName,
    sourceFormat: ext,
    sheetName: targetSheet,
    availableSheets: wb.SheetNames,
    columns: headers,
    rows,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
    loadedAt: Date.now(),
  };
}

export async function inspectUploadedFile(
  file: File,
): Promise<{ dataset?: LoadedDataset; pendingWorkbook?: PendingWorkbook }> {
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes). Please select a valid dataset file.`);
  }
  if (file.size > 100 * 1024 * 1024) {
    throw new Error(`"${file.name}" exceeds the 100 MB browser processing limit.`);
  }

  const lower = file.name.toLowerCase();

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(buffer, { type: 'array', bookSheets: true });
    } catch {
      throw new Error(`"${file.name}" could not be parsed as an Excel workbook. It may be corrupted or password-protected.`);
    }
    if (!wb.SheetNames || wb.SheetNames.length === 0) {
      throw new Error(`"${file.name}" contains no readable sheets.`);
    }
    if (wb.SheetNames.length > 1) {
      return {
        pendingWorkbook: {
          fileName: file.name,
          sheetNames: wb.SheetNames,
          arrayBuffer: buffer,
        },
      };
    }
    return { dataset: parseExcelSheet(buffer, file.name, wb.SheetNames[0]) };
  }

  const text = await file.text();
  if (lower.endsWith('.json')) {
    return { dataset: parseJsonText(text, file.name) };
  }
  if (lower.endsWith('.tsv')) {
    return { dataset: parseCsvText(text, file.name, 'tsv') };
  }
  return { dataset: parseCsvText(text, file.name, 'csv') };
}

export function sanitizeFormulaCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function serializeCsvFallback(
  columns: string[],
  rows: DataRow[],
  protectFormulas: boolean,
): string {
  const safeRows = rows.map((row) =>
    columns.map((col) => {
      const val = row[col];
      if (val === null || val === undefined) return '';
      const str = String(val);
      return protectFormulas && typeof val === 'string' ? sanitizeFormulaCell(str) : str;
    }),
  );
  return Papa.unparse({ fields: columns, data: safeRows });
}

export function downloadTextFile(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadExcelFile(
  columns: string[],
  rows: DataRow[],
  dtypes: Record<string, string>,
  fileName: string,
  includeLogSheet: boolean,
  stepLogs: StepExecutionLog[],
): void {
  const wb = XLSX.utils.book_new();
  const matrix: (string | number | boolean | null)[][] = [columns];
  for (const row of rows) {
    matrix.push(
      columns.map((col) => {
        const val = row[col];
        return val === null || val === undefined ? null : val;
      }),
    );
  }
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  XLSX.utils.book_append_sheet(wb, ws, 'Cleaned Data');

  if (includeLogSheet) {
    const dtypeRows: (string | number)[][] = [['Column', 'Pandas Dtype'], ...columns.map((c) => [c, dtypes[c] ?? 'object'])];
    const logRows: (string | number)[][] = [
      ['Step', 'Rows Before', 'Rows After', 'Affected Cells', 'Coerced to Null', 'Notes'],
      ...stepLogs.map((l) => [l.label, l.rowsBefore, l.rowsAfter, l.affectedCells, l.coercedToNull, l.notes.join('; ')]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([...dtypeRows, [], ...logRows]), 'Cleaning Log');
  }
  XLSX.writeFile(wb, fileName);
}

export function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'dataset';
}
