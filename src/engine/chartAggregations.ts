import type { CellValue, DataRow } from './types';

export type ChartType =
  | 'bar'
  | 'line'
  | 'scatter'
  | 'pie'
  | 'histogram'
  | 'boxplot'
  | 'heatmap';

export type ChartAggregation = 'sum' | 'avg' | 'count' | 'min' | 'max';

export interface ChartConfig {
  id: string;
  title: string;
  type: ChartType;
  xColumn: string;
  yColumn: string;
  groupColumn: string; // '' means no grouping
  aggregation: ChartAggregation;
  bins: number;
  topN: number;
  donut: boolean;
}

export function parseNumericLoose(val: CellValue | undefined): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val)
    .trim()
    .replace(/\b(usd|eur|gbp|inr|cad|aud)\b/gi, '')
    .replace(/[$,€£¥%,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function aggregateValues(values: number[], agg: ChartAggregation, rowCount: number): number {
  if (agg === 'count') return rowCount;
  if (values.length === 0) return 0;
  switch (agg) {
    case 'sum':
      return Math.round(values.reduce((a, b) => a + b, 0) * 1000) / 1000;
    case 'avg':
      return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000;
    case 'min':
      return Math.round(Math.min(...values) * 1000) / 1000;
    case 'max':
      return Math.round(Math.max(...values) * 1000) / 1000;
  }
}

export interface SeriesBuildResult {
  data: Array<Record<string, string | number>>;
  seriesKeys: string[];
}

export function buildSeriesData(
  rows: DataRow[],
  xCol: string,
  yCol: string,
  groupCol: string,
  agg: ChartAggregation,
  topN: number,
  sortByX: boolean,
): SeriesBuildResult {
  if (!xCol) return { data: [], seriesKeys: [] };

  const seriesTotals = new Map<string, number>();
  const bucketMap = new Map<string, Map<string, { nums: number[]; count: number }>>();
  const primarySeriesName = agg === 'count' ? 'Count' : yCol || 'Value';

  for (const row of rows) {
    const rawX = row[xCol];
    if (rawX === null || rawX === undefined || String(rawX).trim() === '') continue;
    const xKey = String(rawX);

    const gKey = groupCol
      ? row[groupCol] === null || row[groupCol] === undefined || String(row[groupCol]).trim() === ''
        ? '(Missing)'
        : String(row[groupCol])
      : primarySeriesName;

    let seriesMap = bucketMap.get(xKey);
    if (!seriesMap) {
      seriesMap = new Map();
      bucketMap.set(xKey, seriesMap);
    }
    let acc = seriesMap.get(gKey);
    if (!acc) {
      acc = { nums: [], count: 0 };
      seriesMap.set(gKey, acc);
    }
    acc.count += 1;
    if (agg !== 'count' && yCol) {
      const n = parseNumericLoose(row[yCol]);
      if (n !== null) acc.nums.push(n);
    }
    seriesTotals.set(gKey, (seriesTotals.get(gKey) ?? 0) + 1);
  }

  // Cap legend series to top 8 so multi-series charts stay crisp and readable
  const seriesKeys = groupCol
    ? Array.from(seriesTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k]) => k)
    : [primarySeriesName];

  const entries: Array<{ x: string; total: number; record: Record<string, string | number> }> = [];
  for (const [xKey, seriesMap] of bucketMap.entries()) {
    const record: Record<string, string | number> = { x: xKey };
    let total = 0;
    for (const sk of seriesKeys) {
      const acc = seriesMap.get(sk);
      const val = acc ? aggregateValues(acc.nums, agg, acc.count) : 0;
      record[sk] = val;
      total += val;
    }
    entries.push({ x: xKey, total, record });
  }

  if (sortByX) {
    entries.sort((a, b) => a.x.localeCompare(b.x, undefined, { numeric: true }));
    const limited = topN > 0 && entries.length > topN ? entries.slice(0, topN) : entries;
    return { data: limited.map((e) => e.record), seriesKeys };
  }

  entries.sort((a, b) => b.total - a.total);
  const limited = topN > 0 ? entries.slice(0, topN) : entries;
  return { data: limited.map((e) => e.record), seriesKeys };
}

export interface PieDatum {
  name: string;
  value: number;
  pct: number;
}

export function buildPieData(
  rows: DataRow[],
  xCol: string,
  yCol: string,
  agg: ChartAggregation,
  topN: number,
): PieDatum[] {
  const { data, seriesKeys } = buildSeriesData(rows, xCol, yCol, '', agg, 1000, false);
  const sk = seriesKeys[0];
  if (!sk) return [];

  const list = data
    .map((d) => ({ name: String(d.x), value: Math.max(0, Number(d[sk]) || 0) }))
    .filter((d) => d.value > 0);

  const limit = Math.max(2, Math.min(topN || 8, 12));
  let finalItems = list;
  if (list.length > limit) {
    const head = list.slice(0, limit - 1);
    const otherSum = list.slice(limit - 1).reduce((acc, item) => acc + item.value, 0);
    finalItems = [...head, { name: 'Other', value: Math.round(otherSum * 1000) / 1000 }];
  }

  const total = finalItems.reduce((acc, i) => acc + i.value, 0);
  return finalItems.map((i) => ({
    ...i,
    pct: total > 0 ? Math.round((i.value / total) * 1000) / 10 : 0,
  }));
}

export interface ScatterPoint {
  x: number;
  y: number;
  group: string;
}

export function buildScatterData(
  rows: DataRow[],
  xCol: string,
  yCol: string,
  groupCol: string,
): { series: Array<{ name: string; points: ScatterPoint[] }>; validCount: number } {
  if (!xCol || !yCol) return { series: [], validCount: 0 };
  const map = new Map<string, ScatterPoint[]>();
  let validCount = 0;
  const maxPoints = 1500;

  for (const row of rows) {
    if (validCount >= maxPoints) break;
    const xVal = parseNumericLoose(row[xCol]);
    const yVal = parseNumericLoose(row[yCol]);
    if (xVal === null || yVal === null) continue;
    const g = groupCol
      ? row[groupCol] === null || row[groupCol] === undefined || String(row[groupCol]).trim() === ''
        ? '(Missing)'
        : String(row[groupCol])
      : 'Data points';
    const arr = map.get(g) ?? [];
    arr.push({ x: xVal, y: yVal, group: g });
    map.set(g, arr);
    validCount++;
  }

  const series = Array.from(map.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8)
    .map(([name, points]) => ({ name, points }));

  return { series, validCount };
}

export interface HistogramBin {
  label: string;
  start: number;
  end: number;
  count: number;
}

export function buildHistogramData(
  rows: DataRow[],
  col: string,
  binCount: number,
): { bins: HistogramBin[]; totalCount: number } {
  if (!col) return { bins: [], totalCount: 0 };
  const values: number[] = [];
  for (const row of rows) {
    const n = parseNumericLoose(row[col]);
    if (n !== null) values.push(n);
  }
  if (values.length === 0) return { bins: [], totalCount: 0 };

  const min = Math.min(...values);
  const max = Math.max(...values);
  const k = Math.max(4, Math.min(binCount || 12, 30));

  if (min === max) {
    return {
      bins: [{ label: String(min), start: min, end: max, count: values.length }],
      totalCount: values.length,
    };
  }

  const width = (max - min) / k;
  const counts = new Array<number>(k).fill(0);
  for (const v of values) {
    let idx = Math.floor((v - min) / width);
    if (idx >= k) idx = k - 1;
    if (idx < 0) idx = 0;
    counts[idx] += 1;
  }

  const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1));
  const bins: HistogramBin[] = counts.map((count, i) => {
    const start = min + i * width;
    const end = min + (i + 1) * width;
    return {
      label: `${fmt(start)}–${fmt(end)}`,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      count,
    };
  });

  return { bins, totalCount: values.length };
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

export interface BoxPlotGroup {
  group: string;
  count: number;
  min: number;
  lowerWhisker: number;
  q1: number;
  median: number;
  q3: number;
  upperWhisker: number;
  max: number;
  iqr: number;
  outliers: number[];
}

export function buildBoxPlotData(
  rows: DataRow[],
  valueCol: string,
  groupCol: string,
): { groups: BoxPlotGroup[]; globalMin: number; globalMax: number } {
  if (!valueCol) return { groups: [], globalMin: 0, globalMax: 1 };

  const bucket = new Map<string, number[]>();
  for (const row of rows) {
    const n = parseNumericLoose(row[valueCol]);
    if (n === null) continue;
    const g = groupCol
      ? row[groupCol] === null || row[groupCol] === undefined || String(row[groupCol]).trim() === ''
        ? '(Missing)'
        : String(row[groupCol])
      : valueCol;
    const arr = bucket.get(g) ?? [];
    arr.push(n);
    bucket.set(g, arr);
  }

  const groups: BoxPlotGroup[] = Array.from(bucket.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 10)
    .map(([group, vals]) => {
      const sorted = [...vals].sort((a, b) => a - b);
      const q1 = quantile(sorted, 0.25);
      const median = quantile(sorted, 0.5);
      const q3 = quantile(sorted, 0.75);
      const iqr = q3 - q1;
      const lowerFence = q1 - 1.5 * iqr;
      const upperFence = q3 + 1.5 * iqr;

      const inliers = sorted.filter((v) => v >= lowerFence && v <= upperFence);
      const outliers = sorted.filter((v) => v < lowerFence || v > upperFence);

      const round = (x: number) => Math.round(x * 1000) / 1000;
      return {
        group,
        count: sorted.length,
        min: round(sorted[0]),
        lowerWhisker: round(inliers[0] ?? sorted[0]),
        q1: round(q1),
        median: round(median),
        q3: round(q3),
        upperWhisker: round(inliers[inliers.length - 1] ?? sorted[sorted.length - 1]),
        max: round(sorted[sorted.length - 1]),
        iqr: round(iqr),
        outliers: outliers.slice(0, 40).map(round),
      };
    });

  if (groups.length === 0) return { groups: [], globalMin: 0, globalMax: 1 };

  const globalMin = Math.min(...groups.map((g) => g.min));
  const globalMax = Math.max(...groups.map((g) => g.max));
  return { groups, globalMin, globalMax };
}

export interface CorrelationMatrix {
  columns: string[];
  matrix: Array<Array<number | null>>;
  counts: number[][];
}

export function buildCorrelationMatrix(rows: DataRow[], candidateCols: string[]): CorrelationMatrix {
  const numericCols: string[] = [];
  const colValues = new Map<string, Array<number | null>>();

  for (const col of candidateCols) {
    const vals = rows.map((r) => parseNumericLoose(r[col]));
    const valid = vals.filter((v): v is number => v !== null);
    if (valid.length >= 3 && vals.length > 0 && valid.length / vals.length >= 0.4) {
      numericCols.push(col);
      colValues.set(col, vals);
    }
  }

  const cols = numericCols.slice(0, 10);
  const matrix: Array<Array<number | null>> = [];
  const counts: number[][] = [];

  for (let i = 0; i < cols.length; i++) {
    const rowVals: Array<number | null> = [];
    const rowCnts: number[] = [];
    const a = colValues.get(cols[i])!;
    for (let j = 0; j < cols.length; j++) {
      const b = colValues.get(cols[j])!;
      let n = 0;
      let sumX = 0;
      let sumY = 0;
      let sumXY = 0;
      let sumX2 = 0;
      let sumY2 = 0;
      for (let k = 0; k < rows.length; k++) {
        const vx = a[k];
        const vy = b[k];
        if (vx === null || vy === null) continue;
        n++;
        sumX += vx;
        sumY += vy;
        sumXY += vx * vy;
        sumX2 += vx * vx;
        sumY2 += vy * vy;
      }
      rowCnts.push(n);
      if (n < 2) {
        rowVals.push(null);
      } else {
        const num = n * sumXY - sumX * sumY;
        const den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
        if (!Number.isFinite(den) || den === 0) {
          rowVals.push(null);
        } else {
          rowVals.push(Math.round(Math.max(-1, Math.min(1, num / den)) * 100) / 100);
        }
      }
    }
    matrix.push(rowVals);
    counts.push(rowCnts);
  }

  return { columns: cols, matrix, counts };
}
