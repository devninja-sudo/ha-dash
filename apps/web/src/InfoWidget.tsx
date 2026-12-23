import { useEffect, useState } from "react";
import type { ClockConfig, TextConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";

export function InfoWidget({ config, onConfigure }: {
  config: TextConfig | ClockConfig;
  onConfigure?: (() => void) | undefined;
}) {
  return <section className={`widget info-widget span-${config.size}`} aria-label={config.title || (config.type === "clock" ? "Uhr" : "Text")}>
    <div className="widget-heading">
      <h2>{config.title || (config.type === "clock" ? "Uhr" : "Text")}</h2>
      {onConfigure && <button className="icon-button" onClick={onConfigure} aria-label={`${config.type === "clock" ? "Uhr" : "Text"} konfigurieren`}><Icon name="settings" /></button>}
    </div>
    {config.type === "text" ? <p className="info-text">{config.text}</p> : <WidgetClock config={config} />}
  </section>;
}

function WidgetClock({ config }: { config: ClockConfig }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), config.showSeconds ? 1000 : 10_000);
    return () => window.clearInterval(timer);
  }, [config.showSeconds]);
  return <div className="info-clock">
    <time dateTime={now.toISOString()}>{new Intl.DateTimeFormat("de-DE", {
      hour: "2-digit", minute: "2-digit", ...(config.showSeconds ? { second: "2-digit" } : {}),
    }).format(now)}</time>
    {config.showDate && <span>{new Intl.DateTimeFormat("de-DE", {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
    }).format(now)}</span>}
  </div>;
}
