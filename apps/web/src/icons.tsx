import type { SVGProps } from "react";

type IconName = "home" | "sun" | "grid" | "battery" | "chart" | "devices" | "settings" | "light" | "switch" | "sensor" | "temperature" | "humidity" | "close" | "arrow" | "menu";

const paths: Record<IconName, string> = {
  home: "M3 10.5 12 3l9 7.5M5.5 9.5V21h13V9.5M9.5 21v-7h5v7",
  sun: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  grid: "M7 21h10M9 21l3-18 3 18M10.4 8h3.2M9.7 12h4.6M9 16h6M5 10 3 13m16-3 2 3",
  battery: "M4 8h15v10H4zM19 11h2v4h-2M9 10l-2 4h3l-1 3 4-5h-3l1-2",
  chart: "M4 4v16h16M7 15l4-4 3 2 5-6",
  devices: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  settings: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM19 12l1.5-1-1.5-3-1.8.4-1.5-1L15.5 5h-3L12 6.8l-1.8.5-1.5-1L6.5 8.5l.8 1.7L6 11.5v3l1.8.5.5 1.8-1 1.5 2.2 2.2 1.7-.8 1.3 1.3h3l.5-1.8 1.8-.5 1.5 1 2.2-2.2-.8-1.7 1.3-1.3v-3L19 12Z",
  light: "M9 18h6M10 21h4M8 14.5a6 6 0 1 1 8 0c-.9.8-1.5 1.4-1.5 2.5h-5c0-1.1-.6-1.7-1.5-2.5Z",
  switch: "M7 8h10a4 4 0 0 1 0 8H7a4 4 0 0 1 0-8Zm0 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z",
  sensor: "M4 17a8 8 0 1 1 16 0M6 17h12M12 14l3-4M12 7v1M6.5 10.5l.7.7M17.5 10.5l-.7.7",
  temperature: "M12 3v10m-3 3a3 3 0 1 0 6 0c0-1.1-.6-2-1.5-2.6V5a1.5 1.5 0 0 0-3 0v8.4A3 3 0 0 0 9 16Z",
  humidity: "M12 3C9 7 6.5 10.5 6.5 14a5.5 5.5 0 0 0 11 0C17.5 10.5 15 7 12 3Z",
  close: "M5 5l14 14M19 5 5 19",
  arrow: "M5 12h14M14 7l5 5-5 5",
  menu: "M4 7h16M4 12h16M4 17h16",
};

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name]} /></svg>;
}
