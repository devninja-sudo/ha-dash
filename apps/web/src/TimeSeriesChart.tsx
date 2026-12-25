import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { MetricsResult } from "../../../shared/protocol.js";
import type { ChartConfig } from "./dashboard-config.js";
import { seriesName } from "./values.js";

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, CanvasRenderer]);
type SeriesResult = Extract<MetricsResult, { kind: "series" }>;

export default function TimeSeriesChart({ result, config }: { result: SeriesResult; config: ChartConfig }) {
  const container = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const chart = echarts.init(container.current, undefined, { renderer: "canvas" });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(container.current);
    return () => { observer.disconnect(); chart.dispose(); chartRef.current = null; };
  }, []);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption({
      animation: false,
      color: [config.color ?? "#83cbb0", "#8dbce3", "#e7c889", "#bdade2", "#e5a89a"],
      grid: { top: 28, right: 18, bottom: 35, left: 66 },
      tooltip: { trigger: "axis", renderMode: "richText", confine: true },
      xAxis: {
        type: "time", axisLine: { lineStyle: { color: "#3d464a" } },
        axisLabel: { color: "#abb9b8", fontSize: 13, hideOverlap: true },
        axisTick: { show: false }, splitLine: { show: false },
      },
      yAxis: {
        type: "value", name: config.unit, min: config.yMin ?? null, max: config.yMax ?? null,
        nameTextStyle: { color: "#abb9b8", fontSize: 13 },
        axisLabel: { color: "#abb9b8", fontSize: 13, hideOverlap: true },
        splitLine: { lineStyle: { color: "#2b3437", type: "dashed" } },
      },
      series: result.series.map((series, index) => ({
        name: seriesName(series.labels, index), type: config.presentation === "bar" ? "bar" : "line",
        ...(config.presentation === "area" ? { areaStyle: { opacity: 0.25 } } : {}), showSymbol: false, connectNulls: false,
        lineStyle: { width: config.lineWidth ?? 2 },
        data: series.points.map((point) => {
          const value = Number(point.value);
          return [point.timestampMs, Number.isFinite(value) ? value : null];
        }),
      })),
    }, { replaceMerge: ["series"] });
  }, [result, config]);
  return <div ref={container} className="chart-canvas" role="img" aria-label="Zeitreihen historischer Messwerte" />;
}
