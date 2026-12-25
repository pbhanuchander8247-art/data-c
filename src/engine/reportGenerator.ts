import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { PipelineResult } from './types';
import type { ChartConfig } from './chartAggregations';
import { parseNumericLoose } from './chartAggregations';
import { ChartRenderer } from '../components/ChartRenderer';
import { formatBytes, formatNumber } from '../utils/format';
import { EXPORT_THEME_COLORS, type ExportThemePreset } from './excelExport';

export interface DataQualityNote {
  severity: 'good' | 'warning' | 'info';
  title: string;
  detail: string;
}

export interface ChartSnapshot {
  title: string;
  subtitle: string;
  dataUrl: string;
  width: number;
  height: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtStat(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function buildDataQualityNotes(result: PipelineResult): DataQualityNote[] {
  const notes: DataQualityNote[] = [];
  const orig = result.originalMetrics;
  const cur = result.cleanedMetrics;

  // Cleaning impact note
  if (result.stepLogs.length > 0) {
    notes.push({
      severity: 'good',
      title: `${result.stepLogs.length} cleaning step(s) applied`,
      detail: `${formatNumber(result.changedCellCount)} cell(s) modified. Rows changed from ${formatNumber(orig.rowCount)} to ${formatNumber(cur.rowCount)}; missing cells changed from ${formatNumber(orig.missingCells)} (${orig.missingPct}%) to ${formatNumber(cur.missingCells)} (${cur.missingPct}%).`,
    });
  } else {
    notes.push({
      severity: 'info',
      title: 'Raw dataset snapshot',
      detail: 'No transformation steps have been applied yet; metrics reflect the imported file.',
    });
  }

  // Remaining missing values
  const highNullCols = result.columnStats.filter((c) => c.nullPct >= 10);
  if (cur.missingCells === 0) {
    notes.push({
      severity: 'good',
      title: 'Zero missing values',
      detail: 'All cells contain non-null values in the cleaned dataset.',
    });
  } else if (highNullCols.length > 0) {
    notes.push({
      severity: 'warning',
      title: `${highNullCols.length} column(s) exceed 10% missing values`,
      detail: highNullCols.map((c) => `${c.name} (${c.nullPct}%)`).join(', '),
    });
  } else {
    notes.push({
      severity: 'info',
      title: `${formatNumber(cur.missingCells)} missing cell(s) remain (${cur.missingPct}%)`,
      detail: 'Missingness is below 10% for every column.',
    });
  }

  // Duplicates
  if (cur.duplicateRows > 0) {
    notes.push({
      severity: 'warning',
      title: `${formatNumber(cur.duplicateRows)} exact duplicate row(s) detected`,
      detail: 'Consider running duplicate removal before downstream aggregation.',
    });
  } else if (orig.duplicateRows > 0 && cur.duplicateRows === 0) {
    notes.push({
      severity: 'good',
      title: `Removed ${formatNumber(orig.duplicateRows)} duplicate row(s)`,
      detail: 'No exact duplicate rows remain.',
    });
  }

  // Coercions
  const totalCoerced = result.stepLogs.reduce((acc, l) => acc + l.coercedToNull, 0);
  if (totalCoerced > 0) {
    notes.push({
      severity: 'warning',
      title: `${formatNumber(totalCoerced)} value(s) coerced to NaN during type casting`,
      detail: 'Unparseable strings were converted to null using errors="coerce". Review the Cleaning Log for affected columns.',
    });
  }

  // Whitespace
  const wsCols = result.columnStats.filter((c) => c.whitespaceCount > 0);
  if (wsCols.length > 0) {
    notes.push({
      severity: 'info',
      title: `Whitespace anomalies in ${wsCols.length} column(s)`,
      detail: wsCols.map((c) => `${c.name} (${c.whitespaceCount})`).join(', '),
    });
  }

  // Type hints still uncast
  const hintCols = result.columnStats.filter((c) => c.inferredHint);
  if (hintCols.length > 0) {
    notes.push({
      severity: 'info',
      title: `${hintCols.length} column(s) can be auto-cast`,
      detail: hintCols.map((c) => `${c.name} → ${c.inferredHint}`).join(', '),
    });
  }

  // IQR outliers
  const outlierCols = result.columnStats.filter((c) => c.numeric && c.numeric.outlierCount > 0);
  if (outlierCols.length > 0) {
    notes.push({
      severity: 'info',
      title: `IQR outliers detected in ${outlierCols.length} numeric column(s)`,
      detail: outlierCols.map((c) => `${c.name} (${c.numeric!.outlierCount})`).join(', '),
    });
  }

  return notes;
}

export function getReportChartConfigs(
  result: PipelineResult,
  pinnedCharts: ChartConfig[],
): ChartConfig[] {
  if (pinnedCharts.length > 0) {
    return pinnedCharts.slice(0, 6);
  }

  const numCols = result.columnStats
    .filter((c) => c.numeric || c.inferredHint === 'numeric')
    .map((c) => c.name);

  if (numCols.length === 0) {
    for (const c of result.columnStats) {
      if (c.role === 'id') continue;
      const sample = result.rows.slice(0, 50);
      let valid = 0;
      let seen = 0;
      for (const r of sample) {
        const v = r[c.name];
        if (v === null || v === undefined || v === '') continue;
        seen++;
        if (parseNumericLoose(v) !== null) valid++;
      }
      if (seen >= 3 && valid / seen >= 0.7) numCols.push(c.name);
    }
  }

  const catCols = result.columnStats
    .filter((c) => c.role === 'categorical' || c.role === 'boolean')
    .map((c) => c.name);

  const auto: ChartConfig[] = [];
  if (catCols[0] && numCols[0]) {
    auto.push({
      id: 'rpt_bar',
      title: `Average ${numCols[0]} by ${catCols[0]}`,
      type: 'bar',
      xColumn: catCols[0],
      yColumn: numCols[0],
      groupColumn: '',
      aggregation: 'avg',
      bins: 12,
      topN: 8,
      donut: false,
    });
  } else if (catCols[0]) {
    auto.push({
      id: 'rpt_bar_cnt',
      title: `Record count by ${catCols[0]}`,
      type: 'bar',
      xColumn: catCols[0],
      yColumn: '',
      groupColumn: '',
      aggregation: 'count',
      bins: 12,
      topN: 8,
      donut: false,
    });
  }

  if (numCols[0]) {
    auto.push({
      id: 'rpt_hist',
      title: `Distribution of ${numCols[0]}`,
      type: 'histogram',
      xColumn: numCols[0],
      yColumn: '',
      groupColumn: '',
      aggregation: 'count',
      bins: 12,
      topN: 10,
      donut: false,
    });
  }

  if (numCols.length >= 2) {
    auto.push({
      id: 'rpt_corr',
      title: 'Numeric Correlation Heatmap',
      type: 'heatmap',
      xColumn: '',
      yColumn: '',
      groupColumn: '',
      aggregation: 'avg',
      bins: 12,
      topN: 10,
      donut: false,
    });
  }

  return auto.slice(0, 4);
}

async function waitForFrames(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => setTimeout(resolve, 260));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

export async function captureChartSnapshots(
  result: PipelineResult,
  configs: ChartConfig[],
): Promise<ChartSnapshot[]> {
  if (configs.length === 0 || result.rows.length === 0) return [];

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.width = '760px';
  host.style.background = '#ffffff';
  host.style.color = '#0f172a';
  host.style.fontFamily = 'Plus Jakarta Sans, sans-serif';
  host.className = 'light';
  document.body.appendChild(host);

  const snapshots: ChartSnapshot[] = [];

  try {
    for (const cfg of configs) {
      const container = document.createElement('div');
      container.style.width = '760px';
      container.style.padding = '20px';
      container.style.background = '#ffffff';
      container.style.boxSizing = 'border-box';
      host.appendChild(container);

      const root = createRoot(container);
      root.render(
        createElement(
          'div',
          { style: { width: '720px', background: '#ffffff', color: '#0f172a' } },
          createElement(ChartRenderer, {
            config: cfg,
            rows: result.rows,
            allColumns: result.columns,
            darkMode: false,
            height: 310,
          }),
        ),
      );

      await waitForFrames();

      try {
        const dataUrl = await toPng(container, {
          backgroundColor: '#ffffff',
          pixelRatio: 2,
          cacheBust: true,
        });
        snapshots.push({
          title: cfg.title,
          subtitle: `${cfg.type.toUpperCase()} · ${formatNumber(result.cleanedMetrics.rowCount)} rows`,
          dataUrl,
          width: container.offsetWidth || 760,
          height: container.offsetHeight || 350,
        });
      } catch {
        // Skip individual chart if rendering failed
      } finally {
        root.unmount();
        host.removeChild(container);
      }
    }
  } finally {
    document.body.removeChild(host);
  }

  return snapshots;
}

export function generateHtmlReport(
  datasetName: string,
  result: PipelineResult,
  notes: DataQualityNote[],
  snapshots: ChartSnapshot[],
  pythonScript: string,
): string {
  const o = result.originalMetrics;
  const c = result.cleanedMetrics;
  const numCols = result.columnStats.filter((col) => col.numeric);
  const catCols = result.columnStats.filter(
    (col) => (col.role === 'categorical' || col.role === 'boolean') && col.topValues.length > 0,
  );

  const noteBadgeColor = (sev: DataQualityNote['severity']) =>
    sev === 'good'
      ? 'background:#ecfdf5;color:#065f46;border-color:#a7f3d0;'
      : sev === 'warning'
        ? 'background:#fffbeb;color:#92400e;border-color:#fde68a;'
        : 'background:#f1f5f9;color:#334155;border-color:#cbd5e1;';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>TidyFrame Data Report — ${escapeHtml(datasetName)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.5; }
  .page { max-width: 980px; margin: 0 auto; padding: 36px 28px; background: #ffffff; min-height: 100vh; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 18px; margin-bottom: 28px; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
  .meta { color: #475569; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  h2 { font-size: 16px; margin: 28px 0 12px; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0; }
  .grid-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .stat { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; background: #ffffff; }
  .stat-label { font-size: 11px; color: #64748b; }
  .stat-val { margin-top: 4px; font-size: 16px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
  .note { border: 1px solid; border-radius: 8px; padding: 10px 14px; margin-bottom: 8px; font-size: 13px; }
  .note strong { display: block; margin-bottom: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; }
  th { background: #1e293b; color: #ffffff; font-weight: 600; }
  td.num, th.num { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #f8fafc; }
  .chart-box { border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin-bottom: 18px; page-break-inside: avoid; }
  .chart-title { font-size: 14px; font-weight: 600; margin: 0 0 2px; }
  .chart-sub { font-size: 11px; color: #64748b; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-bottom: 10px; }
  .chart-box img { width: 100%; height: auto; display: block; }
  pre { background: #0f172a; color: #f1f5f9; padding: 14px 16px; border-radius: 8px; overflow-x: auto; font-size: 11.5px; line-height: 1.5; page-break-inside: avoid; }
  @media print { body { background: #fff; } .page { padding: 16px; } }
</style>
</head>
<body>
<div class="page">
  <header>
    <div>
      <h1>Data Quality &amp; Cleaning Report</h1>
      <div class="meta">${escapeHtml(datasetName)}</div>
    </div>
    <div class="meta">TidyFrame · ${escapeHtml(new Date().toLocaleString())}</div>
  </header>

  <h2>1. Summary Metrics (Before &rarr; After)</h2>
  <div class="grid-stats">
    <div class="stat"><div class="stat-label">Rows</div><div class="stat-val">${o.rowCount === c.rowCount ? formatNumber(c.rowCount) : `${formatNumber(o.rowCount)} &rarr; ${formatNumber(c.rowCount)}`}</div></div>
    <div class="stat"><div class="stat-label">Columns</div><div class="stat-val">${o.colCount === c.colCount ? formatNumber(c.colCount) : `${formatNumber(o.colCount)} &rarr; ${formatNumber(c.colCount)}`}</div></div>
    <div class="stat"><div class="stat-label">Memory Usage</div><div class="stat-val">${formatBytes(c.memoryBytes)}</div></div>
    <div class="stat"><div class="stat-label">Missing Cells</div><div class="stat-val">${o.missingCells === c.missingCells ? formatNumber(c.missingCells) : `${formatNumber(o.missingCells)} &rarr; ${formatNumber(c.missingCells)}`}</div></div>
    <div class="stat"><div class="stat-label">Null Percentage</div><div class="stat-val">${o.missingPct === c.missingPct ? `${c.missingPct}%` : `${o.missingPct}% &rarr; ${c.missingPct}%`}</div></div>
    <div class="stat"><div class="stat-label">Duplicate Rows</div><div class="stat-val">${o.duplicateRows === c.duplicateRows ? formatNumber(c.duplicateRows) : `${formatNumber(o.duplicateRows)} &rarr; ${formatNumber(c.duplicateRows)}`}</div></div>
  </div>

  <h2>2. Data Quality Notes</h2>
  ${notes.map((n) => `<div class="note" style="${noteBadgeColor(n.severity)}"><strong>${escapeHtml(n.title)}</strong><span>${escapeHtml(n.detail)}</span></div>`).join('')}

  ${snapshots.length > 0 ? `
  <h2>3. Embedded Chart Snapshots</h2>
  ${snapshots.map((s) => `
    <div class="chart-box">
      <div class="chart-title">${escapeHtml(s.title)}</div>
      <div class="chart-sub">${escapeHtml(s.subtitle)}</div>
      <img src="${s.dataUrl}" alt="${escapeHtml(s.title)}" />
    </div>
  `).join('')}` : ''}

  <h2>4. Numeric Column Summaries</h2>
  ${numCols.length === 0 ? '<p style="font-size:13px;color:#64748b;">No numeric columns detected in the active schema.</p>' : `
  <table>
    <thead>
      <tr>
        <th>Column</th>
        <th>Dtype</th>
        <th class="num">Mean</th>
        <th class="num">Median</th>
        <th class="num">Std Dev</th>
        <th class="num">Min</th>
        <th class="num">Max</th>
        <th class="num">IQR</th>
        <th class="num">Outliers</th>
      </tr>
    </thead>
    <tbody>
      ${numCols.map((col) => `
        <tr>
          <td><strong>${escapeHtml(col.name)}</strong></td>
          <td>${escapeHtml(col.dtype)}</td>
          <td class="num">${fmtStat(col.numeric?.mean)}</td>
          <td class="num">${fmtStat(col.numeric?.median)}</td>
          <td class="num">${fmtStat(col.numeric?.std)}</td>
          <td class="num">${fmtStat(col.numeric?.min)}</td>
          <td class="num">${fmtStat(col.numeric?.max)}</td>
          <td class="num">${fmtStat(col.numeric?.iqr)}</td>
          <td class="num">${col.numeric?.outlierCount ?? 0}</td>
        </tr>`).join('')}
    </tbody>
  </table>`}

  <h2>5. Categorical Column Summaries</h2>
  ${catCols.length === 0 ? '<p style="font-size:13px;color:#64748b;">No categorical or boolean columns detected.</p>' : `
  <table>
    <thead>
      <tr>
        <th>Column</th>
        <th class="num">Unique</th>
        <th class="num">Null %</th>
        <th>Mode (Share)</th>
        <th>Top Values</th>
      </tr>
    </thead>
    <tbody>
      ${catCols.map((col) => `
        <tr>
          <td><strong>${escapeHtml(col.name)}</strong></td>
          <td class="num">${formatNumber(col.uniqueCount)}</td>
          <td class="num">${col.nullPct}%</td>
          <td>${col.mode ? `${escapeHtml(col.mode.value)} (${col.mode.pct}%)` : '—'}</td>
          <td>${escapeHtml(col.topValues.slice(0, 4).map((tv) => `${tv.value} (${tv.count})`).join(', '))}</td>
        </tr>`).join('')}
    </tbody>
  </table>`}

  <h2>6. Cleaning Pipeline Log</h2>
  ${result.stepLogs.length === 0 ? '<p style="font-size:13px;color:#64748b;">No cleaning steps applied.</p>' : `
  <table>
    <thead>
      <tr>
        <th>Step</th>
        <th class="num">Rows</th>
        <th class="num">Affected Cells</th>
        <th class="num">Coerced</th>
        <th>Notes</th>
      </tr>
    </thead>
    <tbody>
      ${result.stepLogs.map((l) => `
        <tr>
          <td>${escapeHtml(l.label)}</td>
          <td class="num">${l.rowsBefore === l.rowsAfter ? formatNumber(l.rowsAfter) : `${formatNumber(l.rowsBefore)} &rarr; ${formatNumber(l.rowsAfter)}`}</td>
          <td class="num">${formatNumber(l.affectedCells)}</td>
          <td class="num">${formatNumber(l.coercedToNull)}</td>
          <td>${escapeHtml(l.notes.join(' '))}</td>
        </tr>`).join('')}
    </tbody>
  </table>`}

  <h2>7. Reproducible Python Pandas Script</h2>
  <pre><code>${escapeHtml(pythonScript)}</code></pre>
</div>
</body>
</html>`;
}

export interface PdfFormatOptions {
  pageSize?: 'a4' | 'letter';
  orientation?: 'portrait' | 'landscape';
  theme?: ExportThemePreset;
  previewRowCount?: 0 | 25 | 50 | 100;
  includeLog?: boolean;
}

export function downloadPdfReport(
  datasetName: string,
  fileName: string,
  result: PipelineResult,
  notes: DataQualityNote[],
  snapshots: ChartSnapshot[],
  options: PdfFormatOptions = {},
): void {
  const pageSize = options.pageSize ?? 'a4';
  const orientation = options.orientation ?? 'portrait';
  const theme = EXPORT_THEME_COLORS[options.theme ?? 'slate'];
  const previewRowCount = options.previewRowCount ?? 25;
  const includeLog = options.includeLog ?? true;

  const doc = new jsPDF({ orientation, unit: 'pt', format: pageSize });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 38;
  const contentW = pageW - margin * 2;

  const [r1, g1, b1] = theme.rgb;
  const [r2, g2, b2] = theme.secondaryRgb;

  // Title Header Banner
  doc.setFillColor(r1, g1, b1);
  doc.rect(0, 0, pageW, 74, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(17);
  doc.setFont('helvetica', 'bold');
  doc.text('TidyFrame Data Quality & Cleaning Report', margin, 35);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(226, 232, 240);
  doc.text(`${datasetName}  ·  Generated ${new Date().toLocaleString()}`, margin, 54);

  const o = result.originalMetrics;
  const c = result.cleanedMetrics;

  // Executive KPI Strip
  let y = 90;
  const kpiW = (contentW - 18) / 4;
  const kpis = [
    { label: 'Rows', val: o.rowCount === c.rowCount ? formatNumber(c.rowCount) : `${formatNumber(o.rowCount)} -> ${formatNumber(c.rowCount)}` },
    { label: 'Columns', val: formatNumber(c.colCount) },
    { label: 'Null %', val: o.missingPct === c.missingPct ? `${c.missingPct}%` : `${o.missingPct}% -> ${c.missingPct}%` },
    { label: 'Modified Cells', val: formatNumber(result.changedCellCount) },
  ];
  kpis.forEach((k, idx) => {
    const x = margin + idx * (kpiW + 6);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, kpiW, 42, 4, 4, 'FD');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(k.label, x + 10, y + 15);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(k.val, x + 10, y + 32);
  });

  y += 64;
  let sectionNum = 1;

  // Summary Metrics Table
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${sectionNum++}. Summary Metrics (Before -> After)`, margin, y);
  y += 9;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 42 },
    head: [['Metric', 'Original', 'Cleaned', 'Change']],
    body: [
      ['Total Rows', formatNumber(o.rowCount), formatNumber(c.rowCount), `${c.rowCount - o.rowCount >= 0 ? '+' : ''}${c.rowCount - o.rowCount}`],
      ['Total Columns', formatNumber(o.colCount), formatNumber(c.colCount), `${c.colCount - o.colCount >= 0 ? '+' : ''}${c.colCount - o.colCount}`],
      ['Memory Usage', formatBytes(o.memoryBytes), formatBytes(c.memoryBytes), '-'],
      ['Missing Cells', formatNumber(o.missingCells), formatNumber(c.missingCells), `${c.missingCells - o.missingCells >= 0 ? '+' : ''}${c.missingCells - o.missingCells}`],
      ['Null Percentage', `${o.missingPct}%`, `${c.missingPct}%`, `${(c.missingPct - o.missingPct).toFixed(1)}%`],
      ['Duplicate Rows', formatNumber(o.duplicateRows), formatNumber(c.duplicateRows), `${c.duplicateRows - o.duplicateRows >= 0 ? '+' : ''}${c.duplicateRows - o.duplicateRows}`],
      ['Modified Cells', '0', formatNumber(result.changedCellCount), formatNumber(result.changedCellCount)],
    ],
    theme: 'striped',
    headStyles: { fillColor: [r1, g1, b1], textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 4.5 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;

  // Data Quality Notes
  if (y > pageH - 120) {
    doc.addPage();
    y = margin;
  }
  doc.setFontSize(11.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${sectionNum++}. Data Quality Notes`, margin, y);
  y += 9;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 42 },
    head: [['Status', 'Finding', 'Details']],
    body: notes.map((n) => [n.severity.toUpperCase(), n.title, n.detail]),
    theme: 'grid',
    headStyles: { fillColor: [r1, g1, b1], textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.2, cellPadding: 4.5 },
    columnStyles: { 0: { cellWidth: 58, fontStyle: 'bold' }, 1: { cellWidth: orientation === 'landscape' ? 210 : 155, fontStyle: 'bold' } },
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;

  // Numeric Column Summaries
  const numCols = result.columnStats.filter((col) => col.numeric);
  if (numCols.length > 0) {
    if (y > pageH - 140) {
      doc.addPage();
      y = margin;
    }
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${sectionNum++}. Numeric Column Summaries`, margin, y);
    y += 9;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 42 },
      head: [['Column', 'Mean', 'Median', 'Std Dev', 'Min', 'Max', 'IQR', 'Outliers']],
      body: numCols.map((col) => [
        col.name,
        fmtStat(col.numeric?.mean),
        fmtStat(col.numeric?.median),
        fmtStat(col.numeric?.std),
        fmtStat(col.numeric?.min),
        fmtStat(col.numeric?.max),
        fmtStat(col.numeric?.iqr),
        String(col.numeric?.outlierCount ?? 0),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [r2, g2, b2], textColor: 255, fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 4 },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  }

  // Categorical Column Summaries
  const catCols = result.columnStats.filter(
    (col) => (col.role === 'categorical' || col.role === 'boolean') && col.topValues.length > 0,
  );
  if (catCols.length > 0) {
    if (y > pageH - 140) {
      doc.addPage();
      y = margin;
    }
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${sectionNum++}. Categorical Column Summaries`, margin, y);
    y += 9;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 42 },
      head: [['Column', 'Unique', 'Null %', 'Mode', 'Top Values']],
      body: catCols.map((col) => [
        col.name,
        String(col.uniqueCount),
        `${col.nullPct}%`,
        col.mode ? `${col.mode.value} (${col.mode.pct}%)` : '-',
        col.topValues.slice(0, 4).map((tv) => `${tv.value} (${tv.count})`).join(', '),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [r2, g2, b2], textColor: 255, fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 4 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  }

  // Embedded Chart Snapshots
  if (snapshots.length > 0) {
    doc.addPage();
    y = margin;
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${sectionNum++}. Embedded Chart Snapshots`, margin, y);
    y += 16;

    for (const snap of snapshots) {
      const aspect = snap.height / Math.max(snap.width, 1);
      const maxChartW = orientation === 'landscape' ? contentW * 0.78 : contentW;
      const drawW = maxChartW;
      const drawH = Math.min(orientation === 'landscape' ? 250 : 280, Math.max(140, drawW * aspect));
      if (y + drawH + 46 > pageH - margin - 20) {
        doc.addPage();
        y = margin;
      }
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(snap.title, margin, y);
      y += 12;
      doc.setFontSize(7.8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(snap.subtitle, margin, y);
      y += 7;
      doc.addImage(snap.dataUrl, 'PNG', margin, y, drawW, drawH);
      doc.setDrawColor(226, 232, 240);
      doc.rect(margin, y, drawW, drawH);
      y += drawH + 22;
    }
  }

  // Cleaned Data Table Preview
  if (previewRowCount > 0 && result.columns.length > 0 && result.rows.length > 0) {
    doc.addPage();
    y = margin;
    const shownRows = result.rows.slice(0, previewRowCount);
    const maxCols = orientation === 'landscape' ? 12 : 8;
    const shownCols = result.columns.slice(0, maxCols);
    const colNote =
      result.columns.length > maxCols
        ? ` (first ${maxCols} of ${result.columns.length} columns)`
        : '';

    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(
      `${sectionNum++}. Cleaned Data Preview (${shownRows.length} of ${result.rows.length} rows${colNote})`,
      margin,
      y,
    );
    y += 10;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 42 },
      head: [shownCols],
      body: shownRows.map((row) =>
        shownCols.map((col) => {
          const val = row[col];
          if (val === null || val === undefined) return '';
          const s = String(val);
          return s.length > 28 ? `${s.slice(0, 27)}…` : s;
        }),
      ),
      theme: 'striped',
      headStyles: { fillColor: [r1, g1, b1], textColor: 255, fontSize: 7.2, cellPadding: 3.5 },
      styles: { fontSize: 6.8, cellPadding: 3, overflow: 'linebreak' },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  }

  // Cleaning Log
  if (includeLog && result.stepLogs.length > 0) {
    if (y > pageH - 130) {
      doc.addPage();
      y = margin;
    }
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNum++}. Cleaning Execution Log`, margin, y);
    y += 9;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 42 },
      head: [['Step', 'Rows', 'Affected', 'Coerced', 'Notes']],
      body: result.stepLogs.map((l) => [
        l.label,
        l.rowsBefore === l.rowsAfter ? String(l.rowsAfter) : `${l.rowsBefore} -> ${l.rowsAfter}`,
        String(l.affectedCells),
        String(l.coercedToNull),
        l.notes.join(' '),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [r1, g1, b1], textColor: 255, fontSize: 8 },
      styles: { fontSize: 7.8, cellPadding: 4 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    });
  }

  // Running Footer & Page Numbers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageH - 28, pageW - margin, pageH - 28);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(`TidyFrame  ·  ${datasetName}`, margin, pageH - 16);
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 16, { align: 'right' });
  }

  doc.save(fileName);
}
