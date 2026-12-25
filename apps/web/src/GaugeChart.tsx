import { useEffect } from "react";
import * as echarts from "echarts/core";
import { GaugeChart as EChartsGauge } from "echarts/charts";
import { CanvasRenderer } from "echarts/renderers";
import { gaugeSegments } from "../../../shared/thresholds.js";
import { useEChart } from "./use-echart.js";
import type { GaugeConfig } from "./dashboard-config.js";

echarts.use([EChartsGauge, CanvasRenderer]);

export default function GaugeChart({ config, value, unit }: { config: GaugeConfig; value: number; unit: string }) {
  const { container, chartRef } = useEChart();
  useEffect(() => {
    chartRef.current?.setOption({
      animation: false,
      series: [{
        type: "gauge", min: config.min, max: config.max, startAngle: 210, endAngle: -30, radius: "90%",
        axisLine: { lineStyle: { width: 18, color: gaugeSegments(config.thresholds, config.min, config.max) } },
        progress: { show: false }, pointer: { width: 6, length: "60%" }, itemStyle: { color: "#e8efec" },
        axisTick: { show: false }, splitLine: { length: 10, lineStyle: { color: "#8b9a95" } },
        axisLabel: { color: "#abb9b8", fontSize: 13, distance: 24 },
        detail: { valueAnimation: false, offsetCenter: [0, "70%"], fontSize: 28, color: "#e8efec",
          formatter: (shown: number) => `${shown.toLocaleString("de-DE", { maximumFractionDigits: 1 })}${unit ? ` ${unit}` : ""}` },
        data: [{ value }],
      }],
    });
  }, [config, value, unit]);
  return <div ref={container} className="chart-canvas gauge-canvas" role="img" aria-label={`Messwert ${value}${unit ? ` ${unit}` : ""}`} />;
}
