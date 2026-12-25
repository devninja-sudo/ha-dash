import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CONFIG_KEY, LEGACY_CONFIG_KEY, defaultConfig, newWidget, parseEntityIds, readConfig, validateConfig } from "./dashboard-config.js";
import { EnergyWidget } from "./EnergyWidget.js";
import { EntityWidget } from "./EntityWidget.js";
import { InfoWidget } from "./InfoWidget.js";
import { entityName, entityValue, formatPower, powerWatts, seriesName } from "./values.js";
import type { Entity } from "./use-dashboard.js";
import { buildExpression, unitOfMetric } from "../../../shared/chart-builder.js";
import { gaugeSegments, thresholdColor } from "../../../shared/thresholds.js";
import { canPlace, positionWidgets, updatePosition } from "../../../shared/layout.js";

const entity = (state: string, attributes: Record<string, unknown> = {}): Entity => ({
  entityId: "sensor.room", state, attributes, lastChanged: "", lastUpdated: "", contextId: null,
});

test("places legacy widgets deterministically without changing the saved configuration", () => {
  const legacy = { version: 2 as const, widgets: Array.from({ length: 12 }, (_, index) => newWidget("text", `w${index}`)) };
  const original = JSON.stringify(legacy);
  const positioned = positionWidgets(legacy);
  assert.equal(JSON.stringify(legacy), original);
  assert.deepEqual(positioned, positionWidgets(legacy));
  assert.equal(positioned.widgets.length, 12);
  const occupied: NonNullable<typeof positioned.widgets[number]["layout"]>[] = [];
  for (const widget of positioned.widgets) {
    assert.ok(widget.layout);
    assert.ok(canPlace(widget.layout, occupied));
    occupied.push(widget.layout);
  }
  assert.deepEqual(validateConfig(positioned), positioned);
});

test("rejects overlapping, out-of-bounds and undersized grid positions", () => {
  const widget = newWidget("text", "one");
  const first = { ...widget, layout: { x: 0, y: 0, w: 8, h: 4 } };
  const second = { ...widget, id: "two", layout: { x: 8, y: 0, w: 8, h: 4 } };
  const config = validateConfig({ version: 2, widgets: [first, second] });
  assert.equal(updatePosition(config, "one", { x: 1, y: 0, w: 8, h: 4 }), undefined);
  assert.equal(updatePosition(config, "one", { x: 22, y: 0, w: 4, h: 4 }), undefined);
  assert.equal(updatePosition(config, "one", { x: 0, y: 0, w: 3, h: 4 }), undefined);
  const moved = updatePosition(config, "one", { x: 0, y: 4, w: 12, h: 2 });
  assert.ok(moved);
  assert.deepEqual(moved.widgets[0]?.layout, { x: 0, y: 4, w: 12, h: 2 });
  assert.deepEqual(config.widgets[0]?.layout, first.layout);
  assert.throws(() => validateConfig({ version: 2, widgets: [first, { ...second, layout: first.layout }] }));
  assert.throws(() => validateConfig({ version: 2, widgets: [{ ...first, layout: { x: 23, y: 0, w: 4, h: 2 } }] }));
});

test("keeps explicitly positioned widgets fixed when adding widgets and reports a full grid", () => {
  const existing = { ...newWidget("text", "one"), layout: { x: 0, y: 0, w: 24, h: 16 } };
  const config = validateConfig({ version: 2, widgets: [existing, newWidget("clock", "two")] });
  assert.throws(() => positionWidgets(config), /Nicht genug Platz/);
  assert.deepEqual(positionWidgets({ ...config, widgets: [existing] }).widgets[0]?.layout, existing.layout);
});

test("validates saved widget configuration and reports broken storage", () => {
  assert.deepEqual(readConfig({ getItem: () => null }).config, defaultConfig);
  const config = { version: 2, widgets: [
    { ...newWidget("chart", "first"), presentation: "bar" },
    { ...newWidget("chart", "second"), expression: "sensor_power" },
    { ...newWidget("entities", "third"), ids: ["sensor.room"] },
  ] };
  assert.deepEqual(readConfig({ getItem: () => JSON.stringify(config) }).config, config);
  assert.match(readConfig({ getItem: () => "not json" }).error ?? "", /nicht lesbar/);
  assert.match(readConfig({ getItem: () => JSON.stringify({ ...config, widgets: [{ ...config.widgets[0], size: "huge" }] }) }).error ?? "", /ungültig/);
  assert.throws(() => validateConfig({ ...config, widgets: [config.widgets[0], config.widgets[0]] }));
  assert.throws(() => validateConfig({ ...config, widgets: [{ ...config.widgets[2], ids: Array.from({ length: 31 }, () => "sensor.room") }] }));
  assert.throws(() => validateConfig({
    version: 2,
    widgets: Array.from({ length: 6 }, (_, index) => ({
      ...newWidget("chart", `chart-${index}`),
      expression: "x".repeat(8192),
    })),
  }));
  assert.deepEqual(parseEntityIds("sensor.a, sensor.b\nsensor.a\n\nlight.c"), ["sensor.a", "sensor.b", "light.c"]);
});

test("migrates legacy settings in memory and prefers valid v2 without overwriting v1", () => {
  const legacy = {
    energy: { size: "half", solar: "sensor.pv", grid: "", home: "", battery: "", batteryLevel: "", batteryPositive: "discharge" },
    chart: { size: "compact", expression: "power{area=\"house\"}", unit: "W" },
    entities: { size: "wide", ids: ["sensor.room", "light.kitchen"] },
  };
  const entries = new Map([[LEGACY_CONFIG_KEY, JSON.stringify(legacy)]]);
  const storage = { getItem: (key: string) => entries.get(key) ?? null };
  const migrated = readConfig(storage).config;
  assert.deepEqual(migrated.widgets, [
    { ...legacy.energy, type: "energy", id: "energy" },
    { ...legacy.chart, type: "chart", id: "chart", title: "", presentation: "line" },
    { ...legacy.entities, type: "entities", id: "entities", title: "" },
  ]);
  assert.equal(entries.has(CONFIG_KEY), false);
  entries.set(CONFIG_KEY, JSON.stringify({ version: 2, widgets: [] }));
  assert.deepEqual(readConfig(storage).config.widgets, []);
  entries.set(CONFIG_KEY, "bad");
  assert.match(readConfig(storage).error ?? "", /nicht lesbar/);
  assert.equal(entries.get(LEGACY_CONFIG_KEY), JSON.stringify(legacy));
});

test("validates chart settings and preserves existing chart configurations", () => {
  const chart = newWidget("chart", "chart");
  assert.equal(chart.type, "chart");
  if (chart.type !== "chart") throw new Error("Expected chart");
  assert.deepEqual(validateConfig({ version: 2, widgets: [chart] }).widgets[0], chart);
  const configured = {
    ...chart, defaultRange: "1h", refreshSeconds: 30, lineWidth: 3,
    color: "#123abc", showLegend: false, yMin: -10, yMax: 50,
  };
  assert.deepEqual(validateConfig({ version: 2, widgets: [configured] }).widgets[0], configured);
  assert.throws(() => validateConfig({ version: 2, widgets: [{ ...configured, yMin: 50 }] }));
  assert.throws(() => validateConfig({ version: 2, widgets: [{ ...configured, refreshSeconds: 1 }] }));
  assert.throws(() => validateConfig({ version: 2, widgets: [{ ...configured, color: "red" }] }));
});

test("renders configured text safely and validates clock and text widgets", () => {
  const text = newWidget("text", "text");
  const clock = newWidget("clock", "clock");
  if (text.type !== "text" || clock.type !== "clock") throw new Error("Expected info widgets");
  const config = validateConfig({ version: 2, widgets: [
    { ...text, title: "Notiz", text: "<script>alert(1)</script>" },
    { ...clock, showDate: false, showSeconds: true },
  ] });
  const renderedText = config.widgets[0];
  if (!renderedText || renderedText.type !== "text") throw new Error("Expected text");
  const html = renderToStaticMarkup(createElement(InfoWidget, { config: renderedText }));
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.equal(config.widgets.length, 2);
});

test("formats real entity states and handles missing, unavailable and power units", () => {
  assert.equal(entityName(entity("20", { friendly_name: "Wohnzimmer" }), "sensor.room"), "Wohnzimmer");
  assert.equal(entityValue(entity("21.2", { unit_of_measurement: "°C" })), "21.2 °C");
  assert.equal(entityValue(entity("on")), "An");
  assert.equal(entityValue(entity("unknown")), "Unbekannt");
  assert.equal(entityValue(entity("unavailable")), "Nicht verfügbar");
  assert.equal(entityValue(undefined), "Nicht gefunden");
  assert.equal(powerWatts(entity("-1.5", { unit_of_measurement: "kW" })), -1500);
  assert.equal(powerWatts(entity("unavailable", { unit_of_measurement: "W" })), undefined);
  assert.equal(powerWatts(entity("10", { unit_of_measurement: "V" })), undefined);
  assert.equal(powerWatts(entity("1e308", { unit_of_measurement: "MW" })), undefined);
  assert.equal(formatPower(-1500), "-1,5 kW");
  assert.equal(seriesName({ __name__: "power", room: "one" }, 0), "power (room=one)");
});

test("renders energy direction and offline entity states without fabricated readings", () => {
  const energy = newWidget("energy", "energy");
  assert.equal(energy.type, "energy");
  if (energy.type !== "energy") throw new Error("Expected energy widget");
  const config = { ...energy, solar: "solar", grid: "grid", battery: "battery", batteryLevel: "level" };
  const entities = {
    solar: entity("1500", { unit_of_measurement: "W" }),
    grid: entity("-400", { unit_of_measurement: "W" }),
    battery: entity("300", { unit_of_measurement: "W" }),
    level: entity("65", { unit_of_measurement: "%" }),
  };
  const html = renderToStaticMarkup(createElement(EnergyWidget, { config, entities, connected: true, onConfigure: () => {} }));
  assert.match(html, /1,5 kW/);
  assert.match(html, /Einspeisung/);
  assert.match(html, /65 % · Laden/);
  assert.equal((html.match(/flow-active--reverse/g) ?? []).length, 2);
  assert.equal((html.match(/marker-start=/g) ?? []).length, 2);
  const offline = renderToStaticMarkup(createElement(EntityWidget, {
    config: { type: "entities", id: "entities", size: "wide", title: "", ids: ["sensor.room"] }, entities: {}, connected: false, onCall: async () => {}, onConfigure: () => {},
  }));
  assert.match(offline, /Nicht verfügbar/);
  assert.doesNotMatch(offline, /Nicht gefunden/);
  const light = { entityId: "light.lamp", state: "on", attributes: {}, lastChanged: "", lastUpdated: "", contextId: null };
  const switchable = renderToStaticMarkup(createElement(EntityWidget, {
    config: { type: "entities", id: "entities", size: "wide", title: "", ids: ["light.lamp", "sensor.room"] },
    entities: { "light.lamp": light }, connected: true, onCall: async () => {},
  }));
  assert.equal((switchable.match(/entity-card--switch/g) ?? []).length, 1);
  assert.match(switchable, /aria-pressed="true"/);
});

test("multiple energy widgets use distinct marker IDs and only draw known flows", () => {
  const widget = newWidget("energy", "first");
  if (widget.type !== "energy") throw new Error("Expected energy widget");
  const html = renderToStaticMarkup(createElement("div", null,
    createElement(EnergyWidget, { config: widget, entities: {}, connected: true, onConfigure: () => {} }),
    createElement(EnergyWidget, { config: { ...widget, id: "second" }, entities: {}, connected: true, onConfigure: () => {} }),
  ));
  const ids = [...html.matchAll(/<marker id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.doesNotMatch(html, /flow-active/);
});

test("Diagramm-Builder erzeugt PromQL und erkennt Einheiten", () => {
  assert.equal(buildExpression({ metric: "homeassistant_sensor_temperature_celsius", filters: [], aggregation: "none" }),
    "homeassistant_sensor_temperature_celsius");
  assert.equal(buildExpression({
    metric: "m", filters: [{ label: "entity", values: ["sensor.a", 'b"c'] }, { label: "domain", values: ["sensor"] }], aggregation: "avg",
  }), 'avg(m{entity=~"sensor\\\\.a|b\\"c",domain="sensor"})');
  assert.equal(unitOfMetric("homeassistant_sensor_energy_kwh"), "kWh");
  assert.equal(unitOfMetric("homeassistant_sensor_unknown"), undefined);
});

test("Schwellwerte liefern Farben und Gauge-Segmente; Gauge-Widget wird validiert", () => {
  const set = { base: "#111111", steps: [{ value: 90, color: "#333333" }, { value: 70, color: "#222222" }] };
  assert.equal(thresholdColor(set, 50), "#111111");
  assert.equal(thresholdColor(set, 70), "#222222");
  assert.equal(thresholdColor(set, 95), "#333333");
  assert.equal(thresholdColor(set, Number.NaN), undefined);
  assert.deepEqual(gaugeSegments(set, 0, 100), [[0.7, "#111111"], [0.9, "#222222"], [1, "#333333"]]);
  const gauge = newWidget("gauge", "g");
  validateConfig({ version: 2, widgets: [{ ...gauge, entity: "sensor.x", thresholds: set }] });
  assert.throws(() => validateConfig({ version: 2, widgets: [{ ...gauge, min: 5, max: 5 }] }));
  const tile = { ...newWidget("entities", "e"), ids: ["sensor.a"], thresholds: set, entityThresholds: { "sensor.a": set } };
  validateConfig({ version: 2, widgets: [tile] });
});
