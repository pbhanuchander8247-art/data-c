import type {
  ColumnRole,
  ColumnStats,
  DataRow,
  DatasetMetrics,
  LoadedDataset,
  PipelineResult,
} from './types';

function estimateMemoryBytes(rows: DataRow[], columns: string[]): number {
  let total = 0;
  for (let i = 0; i < Math.min(rows.length, 500); i++) {
    const r = rows[i];
    for (const col of columns) {
      const v = r[col];
      total += v === null || v === undefined ? 4 : String(v).length * 2 + 8;
    }
  }
  const scale = rows.length > 500 ? rows.length / 500 : 1;
  return Math.round(total * scale);
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1] ?? sorted[base];
  return sorted[base] + rest * (next - sorted[base]);
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function tryParseNumeric(val: string | number | boolean | null): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val)
    .trim()
    .replace(/\b(usd|eur|gbp|inr|cad|aud)\b/gi, '')
    .replace(/[$,€£¥%,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function detectRole(col: string, nonNullCount: number, uniqueCount: number, isNumeric: boolean, isBool: boolean): ColumnRole {
  if (isBool) return 'boolean';
  if (isNumeric) return 'numeric';
  if (/(^id$|_id$|uuid|sku|code$)/i.test(col) && nonNullCount > 0 && uniqueCount / nonNullCount >= 0.7) {
    return 'id';
  }
  if (nonNullCount === 0) return 'text';
  if (uniqueCount <= 25 || uniqueCount / nonNullCount <= 0.35) return 'categorical';
  return 'text';
}

export function buildInitialPreviewResult(dataset: LoadedDataset): PipelineResult {
  const { columns, rows } = dataset;
  let missingCells = 0;
  const seenKeys = new Set<string>();
  let duplicateRows = 0;

  for (const row of rows) {
    const keyParts: string[] = [];
    for (const col of columns) {
      const v = row[col];
      if (v === null || v === undefined) {
        missingCells++;
        keyParts.push('\u0000');
      } else {
        keyParts.push(String(v));
      }
    }
    const key = keyParts.join('\u0001');
    if (seenKeys.has(key)) duplicateRows++;
    else seenKeys.add(key);
  }

  const totalCells = rows.length * columns.length;
  const metrics: DatasetMetrics = {
    rowCount: rows.length,
    colCount: columns.length,
    missingCells,
    missingPct: totalCells > 0 ? Math.round((missingCells / totalCells) * 1000) / 10 : 0,
    duplicateRows,
    memoryBytes: estimateMemoryBytes(rows, columns),
  };

  const dtypes: Record<string, string> = {};
  const columnStats: ColumnStats[] = columns.map((col) => {
    let nullCount = 0;
    let whitespaceCount = 0;
    const freq = new Map<string, number>();
    const sampleValues: string[] = [];
    const numValues: number[] = [];
    let allBoolLike = true;

    for (const r of rows) {
      const v = r[col];
      if (v === null || v === undefined) {
        nullCount++;
        continue;
      }
      if (typeof v !== 'boolean') {
        const lower = String(v).trim().toLowerCase();
        if (!['true', 'false', 'yes', 'no', 'y', 'n', '1', '0', 't', 'f'].includes(lower)) {
          allBoolLike = false;
        }
      }
      const s = String(v);
      if (sampleValues.length < 4 && !sampleValues.includes(s)) sampleValues.push(s);
      if (s !== s.trim() || /  +/.test(s)) whitespaceCount++;
      freq.set(s, (freq.get(s) ?? 0) + 1);
      if (typeof v === 'number' && Number.isFinite(v)) {
        numValues.push(v);
      }
    }

    const nonNullCount = rows.length - nullCount;
    const topValues = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([value, count]) => ({
        value,
        count,
        pct: nonNullCount > 0 ? Math.round((count / nonNullCount) * 1000) / 10 : 0,
      }));

    // Check if column is already truly numeric or inferable as numeric
    let numeric: ColumnStats['numeric'];
    const isTrulyNumeric = nonNullCount > 0 && numValues.length === nonNullCount;
    let inferredHint: ColumnStats['inferredHint'] = null;

    if (isTrulyNumeric) {
      const sorted = [...numValues].sort((a, b) => a - b);
      const sum = sorted.reduce((a, b) => a + b, 0);
      const mean = sum / sorted.length;
      const variance = sorted.length > 1
        ? sorted.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (sorted.length - 1)
        : 0;
      const q1 = quantile(sorted, 0.25);
      const q3 = quantile(sorted, 0.75);
      const iqr = q3 - q1;
      const low = q1 - 1.5 * iqr;
      const high = q3 + 1.5 * iqr;
      const outlierCount = iqr > 0 ? sorted.filter((x) => x < low || x > high).length : 0;

      numeric = {
        sum: round4(sum),
        min: round4(sorted[0]),
        q1: round4(q1),
        median: round4(quantile(sorted, 0.5)),
        mean: round4(mean),
        q3: round4(q3),
        max: round4(sorted[sorted.length - 1]),
        std: round4(Math.sqrt(variance)),
        iqr: round4(iqr),
        outlierCount,
      };
      dtypes[col] = sorted.every((n) => Number.isInteger(n)) ? 'int64' : 'float64';
    } else {
      dtypes[col] = 'object';
      if (nonNullCount >= 2 && allBoolLike) {
        inferredHint = 'boolean';
      } else if (nonNullCount >= 2) {
        let parseable = 0;
        const limit = Math.min(rows.length, 200);
        let seen = 0;
        for (let i = 0; i < limit; i++) {
          const val = rows[i][col];
          if (val === null || val === undefined) continue;
          seen++;
          if (tryParseNumeric(val) !== null) parseable++;
        }
        if (seen > 0 && parseable / seen >= 0.8) {
          inferredHint = 'numeric';
        }
      }
    }

    const role = detectRole(col, nonNullCount, freq.size, isTrulyNumeric, allBoolLike && nonNullCount > 0);

    return {
      name: col,
      dtype: dtypes[col],
      role,
      nonNullCount,
      nullCount,
      nullPct: rows.length > 0 ? Math.round((nullCount / rows.length) * 1000) / 10 : 0,
      uniqueCount: freq.size,
      sampleValues,
      topValues,
      mode: topValues[0] ?? null,
      numeric,
      whitespaceCount,
      inferredHint,
    };
  });

  const renamedMap: Record<string, string> = {};
  columns.forEach((c) => {
    renamedMap[c] = c;
  });

  return {
    columns,
    rows,
    rowOrigIndices: rows.map((_, idx) => idx),
    dtypes,
    columnStats,
    originalMetrics: metrics,
    cleanedMetrics: metrics,
    stepLogs: [],
    renamedMap,
    droppedOrigIndices: [],
    changedCellCount: 0,
    executionMs: 0,
  };
}
