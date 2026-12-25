import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";

/** Legt eine ECharts-Instanz im Container an, passt sie an die Größe an und räumt sie beim Verlassen auf. */
export function useEChart() {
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
  return { container, chartRef };
}
