import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DataRow } from '../engine/types';
import {
  buildBoxPlotData,
  buildCorrelationMatrix,
  buildHistogramData,
  buildPieData,
  buildScatterData,
  buildSeriesData,
  type BoxPlotGroup,
  type ChartConfig,
} from '../engine/chartAggregations';

const PALETTE = [
  '#1d4ed8', // Cobalt blue
  '#0f766e', // Deep teal
  '#d97706', // Amber
  '#7c3aed', // Violet
  '#be123c', // Crimson
  '#0284c7', // Cerulean
  '#4d7c0f', // Olive green
  '#c2410c', // Burnt orange
];

interface ChartRendererProps {
  config: ChartConfig;
  rows: DataRow[];
  allColumns: string[];
  darkMode: boolean;
  height?: number;
}

function fmtTick(val: number): string {
  if (!Number.isFinite(val)) return '';
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  if (Math.abs(val) < 10 && val % 1 !== 0) return val.toFixed(2);
  return String(Math.round(val * 100) / 100);
}

function EmptyChartMessage({ message }: { message: string }) {
  return (
    <div className="h-full min-h-[260px] flex items-center justify-center px-6 text-center text-sm text-slate-500 dark:text-slate-400">
      {message}
    </div>
  );
}

function BoxPlotSvg({
  groups,
  globalMin,
  globalMax,
  valueLabel,
  darkMode,
  height,
}: {
  groups: BoxPlotGroup[];
  globalMin: number;
  globalMax: number;
  valueLabel: string;
  darkMode: boolean;
  height: number;
}) {
  const [hovered, setHovered] = useState<BoxPlotGroup | null>(null);
  const viewW = 720;
  const viewH = Math.max(280, height);
  const padL = 64;
  const padR = 24;
  const padT = 24;
  const padB = 56;
  const plotW = viewW - padL - padR;
  const plotH = viewH - padT - padB;

  const span = globalMax - globalMin || 1;
  const yMin = globalMin - span * 0.06;
  const yMax = globalMax + span * 0.06;
  const yScale = (val: number) => padT + plotH - ((val - yMin) / (yMax - yMin)) * plotH;

  const gridTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);
  const bandW = plotW / Math.max(groups.length, 1);
  const boxW = Math.min(48, Math.max(18, bandW * 0.45));

  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tickColor = darkMode ? '#94a3b8' : '#64748b';
  const strokeColor = darkMode ? '#60a5fa' : '#1d4ed8';
  const fillColor = darkMode ? 'rgba(59, 130, 246, 0.25)' : 'rgba(29, 78, 216, 0.16)';
  const medianColor = darkMode ? '#f8fafc' : '#0f172a';
  const outlierColor = darkMode ? '#fb923c' : '#c2410c';

  return (
    <div className="relative w-full" style={{ height }}>
      <svg
        viewBox={`0 0 ${viewW} ${viewH}`}
        className="w-full h-full"
        role="img"
        aria-label={`Box plot for ${valueLabel}`}
      >
        {gridTicks.map((t, i) => {
          const y = yScale(t);
          return (
            <g key={i}>
              <line x1={padL} x2={viewW - padR} y1={y} y2={y} stroke={gridColor} strokeDasharray="3 3" />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fontFamily="IBM Plex Mono, monospace"
                fill={tickColor}
              >
                {fmtTick(t)}
              </text>
            </g>
          );
        })}

        {groups.map((g, idx) => {
          const cx = padL + bandW * idx + bandW / 2;
          const yQ1 = yScale(g.q1);
          const yQ3 = yScale(g.q3);
          const yMed = yScale(g.median);
          const yLow = yScale(g.lowerWhisker);
          const yHigh = yScale(g.upperWhisker);
          const rectH = Math.max(2, yQ1 - yQ3);
          const isHovered = hovered?.group === g.group;

          return (
            <g
              key={g.group}
              onMouseEnter={() => setHovered(g)}
              onMouseLeave={() => setHovered(null)}
              className="cursor-pointer"
            >
              {/* Invisible hit zone */}
              <rect x={cx - bandW / 2} y={padT} width={bandW} height={plotH} fill="transparent" />

              {/* Whisker vertical line */}
              <line x1={cx} x2={cx} y1={yLow} y2={yHigh} stroke={strokeColor} strokeWidth={isHovered ? 2 : 1.5} />
              {/* Lower whisker cap */}
              <line x1={cx - boxW * 0.35} x2={cx + boxW * 0.35} y1={yLow} y2={yLow} stroke={strokeColor} strokeWidth={1.5} />
              {/* Upper whisker cap */}
              <line x1={cx - boxW * 0.35} x2={cx + boxW * 0.35} y1={yHigh} y2={yHigh} stroke={strokeColor} strokeWidth={1.5} />

              {/* IQR Box */}
              <rect
                x={cx - boxW / 2}
                y={yQ3}
                width={boxW}
                height={rectH}
                fill={fillColor}
                stroke={strokeColor}
                strokeWidth={isHovered ? 2 : 1.5}
                rx={2}
              />

              {/* Median Line */}
              <line x1={cx - boxW / 2} x2={cx + boxW / 2} y1={yMed} y2={yMed} stroke={medianColor} strokeWidth={2.2} />

              {/* Outliers */}
              {g.outliers.map((ov, oi) => (
                <circle key={oi} cx={cx} cy={yScale(ov)} r={3} fill="none" stroke={outlierColor} strokeWidth={1.5} />
              ))}

              {/* X-Axis label */}
              <text
                x={cx}
                y={viewH - padB + 18}
                textAnchor="middle"
                fontSize="11"
                fontFamily="IBM Plex Mono, monospace"
                fill={tickColor}
              >
                {g.group.length > 12 ? `${g.group.slice(0, 11)}…` : g.group}
              </text>
              <text
                x={cx}
                y={viewH - padB + 33}
                textAnchor="middle"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fill={darkMode ? '#64748b' : '#94a3b8'}
              >
                n={g.count}
              </text>
            </g>
          );
        })}
      </svg>

      {hovered && (
        <div className="pointer-events-none absolute top-3 right-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow-md px-3.5 py-2.5 text-xs font-mono tabular-nums space-y-1">
          <div className="font-sans font-semibold text-slate-900 dark:text-slate-100">{hovered.group}</div>
          <div className="text-slate-600 dark:text-slate-400">n = {hovered.count} · Outliers = {hovered.outliers.length}</div>
          <div className="text-slate-800 dark:text-slate-200">Max: {hovered.max} · Min: {hovered.min}</div>
          <div className="text-slate-800 dark:text-slate-200">Q3: {hovered.q3} · Median: {hovered.median} · Q1: {hovered.q1}</div>
          <div className="text-blue-700 dark:text-blue-400">IQR: {hovered.iqr}</div>
        </div>
      )}
    </div>
  );
}

function CorrelationHeatmapView({
  columns,
  matrix,
  counts,
  darkMode,
  height,
}: {
  columns: string[];
  matrix: Array<Array<number | null>>;
  counts: number[][];
  darkMode: boolean;
  height: number;
}) {
  const [hovered, setHovered] = useState<{ i: number; j: number; r: number | null; n: number } | null>(null);

  const cellColor = (r: number | null): string => {
    if (r === null) return darkMode ? '#1e293b' : '#f1f5f9';
    const abs = Math.abs(r);
    if (r >= 0) {
      return `rgba(29, 78, 216, ${Math.max(0.08, abs * 0.88)})`;
    }
    return `rgba(190, 18, 60, ${Math.max(0.08, abs * 0.88)})`;
  };

  const textColor = (r: number | null): string => {
    if (r === null) return darkMode ? '#64748b' : '#94a3b8';
    if (Math.abs(r) > 0.52) return '#ffffff';
    return darkMode ? '#e2e8f0' : '#0f172a';
  };

  return (
    <div className="relative flex flex-col justify-between gap-3" style={{ minHeight: height }}>
      <div className="overflow-x-auto clean-scroll flex-1 flex items-center justify-center py-2">
        <table className="border-collapse text-xs font-mono tabular-nums">
          <thead>
            <tr>
              <th className="p-2" />
              {columns.map((c) => (
                <th
                  key={c}
                  className="px-2 py-2 text-[11px] font-medium text-slate-600 dark:text-slate-400 max-w-[100px] truncate"
                  title={c}
                >
                  {c.length > 11 ? `${c.slice(0, 10)}…` : c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.map((rowCol, i) => (
              <tr key={rowCol}>
                <th
                  className="pr-3 py-1.5 text-right text-[11px] font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap max-w-[130px] truncate"
                  title={rowCol}
                >
                  {rowCol}
                </th>
                {columns.map((colName, j) => {
                  const r = matrix[i][j];
                  const n = counts[i][j];
                  const active = hovered?.i === i && hovered?.j === j;
                  return (
                    <td
                      key={`${rowCol}_${colName}`}
                      onMouseEnter={() => setHovered({ i, j, r, n })}
                      onMouseLeave={() => setHovered(null)}
                      style={{
                        backgroundColor: cellColor(r),
                        color: textColor(r),
                      }}
                      className={`w-16 h-12 text-center border border-white dark:border-slate-900 cursor-pointer transition-opacity ${
                        active ? 'ring-2 ring-inset ring-slate-900 dark:ring-white' : ''
                      }`}
                    >
                      {r === null ? '—' : r.toFixed(2)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Diverging Scale Legend & Hover Readout */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-2">
          <span>-1.0</span>
          <div
            className="w-32 h-2.5 rounded-sm"
            style={{
              background: 'linear-gradient(90deg, rgba(190,18,60,0.88) 0%, rgba(148,163,184,0.2) 50%, rgba(29,78,216,0.88) 100%)',
            }}
          />
          <span>+1.0</span>
        </div>

        <div className="tabular-nums">
          {hovered ? (
            <span>
              <span className="text-slate-800 dark:text-slate-200">{columns[hovered.i]}</span>
              {' × '}
              <span className="text-slate-800 dark:text-slate-200">{columns[hovered.j]}</span>
              {' · r = '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {hovered.r === null ? 'N/A' : hovered.r.toFixed(2)}
              </span>
              {` (n=${hovered.n})`}
            </span>
          ) : (
            <span>Hover any cell for pairwise Pearson r</span>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChartRenderer({
  config,
  rows,
  allColumns,
  darkMode,
  height = 340,
}: ChartRendererProps) {
  const axisColor = darkMode ? '#94a3b8' : '#64748b';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tooltipStyle = {
    backgroundColor: darkMode ? '#0f172a' : '#ffffff',
    borderColor: darkMode ? '#334155' : '#e2e8f0',
    color: darkMode ? '#f8fafc' : '#0f172a',
    borderRadius: '8px',
    fontSize: '12px',
    fontFamily: 'IBM Plex Mono, monospace',
  };

  const seriesResult = useMemo(() => {
    if (config.type !== 'bar' && config.type !== 'line') return null;
    return buildSeriesData(
      rows,
      config.xColumn,
      config.yColumn,
      config.groupColumn,
      config.aggregation,
      config.topN,
      config.type === 'line',
    );
  }, [rows, config.type, config.xColumn, config.yColumn, config.groupColumn, config.aggregation, config.topN]);

  const pieData = useMemo(() => {
    if (config.type !== 'pie') return [];
    return buildPieData(rows, config.xColumn, config.yColumn, config.aggregation, config.topN);
  }, [rows, config.type, config.xColumn, config.yColumn, config.aggregation, config.topN]);

  const scatterResult = useMemo(() => {
    if (config.type !== 'scatter') return null;
    return buildScatterData(rows, config.xColumn, config.yColumn, config.groupColumn);
  }, [rows, config.type, config.xColumn, config.yColumn, config.groupColumn]);

  const histResult = useMemo(() => {
    if (config.type !== 'histogram') return null;
    return buildHistogramData(rows, config.xColumn, config.bins);
  }, [rows, config.type, config.xColumn, config.bins]);

  const boxResult = useMemo(() => {
    if (config.type !== 'boxplot') return null;
    return buildBoxPlotData(rows, config.yColumn || config.xColumn, config.groupColumn);
  }, [rows, config.type, config.yColumn, config.xColumn, config.groupColumn]);

  const corrResult = useMemo(() => {
    if (config.type !== 'heatmap') return null;
    return buildCorrelationMatrix(rows, allColumns);
  }, [rows, config.type, allColumns]);

  if (rows.length === 0) {
    return <EmptyChartMessage message="No rows available to plot." />;
  }

  if (config.type === 'bar' && seriesResult) {
    if (seriesResult.data.length === 0) {
      return <EmptyChartMessage message="Choose valid X and Y columns to generate a bar chart." />;
    }
    return (
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <BarChart data={seriesResult.data} margin={{ top: 12, right: 16, left: 4, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis
              dataKey="x"
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              tickFormatter={(v) => (String(v).length > 14 ? `${String(v).slice(0, 13)}…` : String(v))}
            />
            <YAxis
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              tickFormatter={fmtTick}
            />
            <Tooltip contentStyle={tooltipStyle} />
            {seriesResult.seriesKeys.length > 1 && <Legend wrapperStyle={{ fontSize: '12px' }} />}
            {seriesResult.seriesKeys.map((key, idx) => (
              <Bar key={key} dataKey={key} fill={PALETTE[idx % PALETTE.length]} radius={[3, 3, 0, 0]} maxBarSize={56} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (config.type === 'line' && seriesResult) {
    if (seriesResult.data.length === 0) {
      return <EmptyChartMessage message="Choose valid X and Y columns to generate a line chart." />;
    }
    return (
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <LineChart data={seriesResult.data} margin={{ top: 12, right: 16, left: 4, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis
              dataKey="x"
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              tickFormatter={(v) => (String(v).length > 12 ? `${String(v).slice(0, 11)}…` : String(v))}
            />
            <YAxis
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              tickFormatter={fmtTick}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '12px' }} />
            {seriesResult.seriesKeys.map((key, idx) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={PALETTE[idx % PALETTE.length]}
                strokeWidth={2}
                dot={{ r: seriesResult.data.length > 40 ? 0 : 2.5 }}
                activeDot={{ r: 5 }}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (config.type === 'scatter' && scatterResult) {
    if (scatterResult.validCount === 0) {
      return <EmptyChartMessage message="Both X and Y axes need numeric values for a scatter plot." />;
    }
    return (
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 12, right: 16, left: 4, bottom: 16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
            <XAxis
              type="number"
              dataKey="x"
              name={config.xColumn}
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              tickFormatter={fmtTick}
            />
            <YAxis
              type="number"
              dataKey="y"
              name={config.yColumn}
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              tickFormatter={fmtTick}
            />
            <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '12px' }} />
            {scatterResult.series.map((s, idx) => (
              <Scatter key={s.name} name={s.name} data={s.points} fill={PALETTE[idx % PALETTE.length]} fillOpacity={0.78} />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (config.type === 'pie') {
    if (pieData.length === 0) {
      return <EmptyChartMessage message="No positive values available to plot in Pie / Donut chart." />;
    }
    return (
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={config.donut ? '52%' : 0}
              outerRadius="78%"
              paddingAngle={config.donut ? 1.5 : 0.5}
              label={({ name, percent }) => `${String(name).slice(0, 12)} ${((percent ?? 0) * 100).toFixed(0)}%`}
              labelLine={{ stroke: axisColor }}
            >
              {pieData.map((entry, idx) => (
                <Cell key={entry.name} fill={PALETTE[idx % PALETTE.length]} stroke={darkMode ? '#0f172a' : '#ffffff'} strokeWidth={1.5} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(value: unknown, name: unknown) => [Number(value).toLocaleString(), String(name)]}
            />
            <Legend wrapperStyle={{ fontSize: '12px' }} />
          </PieChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (config.type === 'histogram' && histResult) {
    if (histResult.bins.length === 0) {
      return <EmptyChartMessage message="Select a numeric column to view its distribution histogram." />;
    }
    return (
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <BarChart data={histResult.bins} margin={{ top: 12, right: 16, left: 4, bottom: 28 }} barCategoryGap={2}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: axisColor, fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              angle={-22}
              textAnchor="end"
              height={46}
            />
            <YAxis
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
              stroke={gridColor}
              allowDecimals={false}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Bar dataKey="count" name="Frequency" fill={darkMode ? '#3b82f6' : '#1d4ed8'} radius={[2, 2, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (config.type === 'boxplot' && boxResult) {
    if (boxResult.groups.length === 0) {
      return <EmptyChartMessage message="Select a numeric value column to generate a box plot." />;
    }
    return (
      <BoxPlotSvg
        groups={boxResult.groups}
        globalMin={boxResult.globalMin}
        globalMax={boxResult.globalMax}
        valueLabel={config.yColumn || config.xColumn}
        darkMode={darkMode}
        height={height}
      />
    );
  }

  if (config.type === 'heatmap' && corrResult) {
    if (corrResult.columns.length < 2) {
      return (
        <EmptyChartMessage message="Need at least 2 numeric columns to compute a correlation heatmap. Try auto-casting numeric columns in the left sidebar." />
      );
    }
    return (
      <CorrelationHeatmapView
        columns={corrResult.columns}
        matrix={corrResult.matrix}
        counts={corrResult.counts}
        darkMode={darkMode}
        height={height}
      />
    );
  }

  return <EmptyChartMessage message="Configure chart axes above to render a visualization." />;
}
