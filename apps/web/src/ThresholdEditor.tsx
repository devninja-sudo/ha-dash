import { DEFAULT_THRESHOLDS, type ThresholdSet } from "../../../shared/thresholds.js";

export function ThresholdEditor({ value, onChange, enableLabel = "Schwellwerte festlegen", removeLabel = "Schwellwerte entfernen" }: {
  value: ThresholdSet | undefined;
  onChange: (value: ThresholdSet | undefined) => void;
  enableLabel?: string;
  removeLabel?: string;
}) {
  if (!value) return <button type="button" className="secondary-button" onClick={() => onChange(structuredClone(DEFAULT_THRESHOLDS))}>{enableLabel}</button>;
  const setStep = (index: number, patch: Partial<ThresholdSet["steps"][number]>) =>
    onChange({ ...value, steps: value.steps.map((step, position) => position === index ? { ...step, ...patch } : step) });
  return <div className="threshold-editor">
    <label>Grundfarbe (darunter)<input type="color" value={value.base} onChange={(event) => onChange({ ...value, base: event.currentTarget.value })} /></label>
    {value.steps.map((step, index) => <div className="threshold-row" key={index}>
      <label>Ab Wert<input type="number" step="any" value={step.value}
        onChange={(event) => { const number = event.currentTarget.valueAsNumber; if (Number.isFinite(number)) setStep(index, { value: number }); }} /></label>
      <label>Farbe<input type="color" value={step.color} onChange={(event) => setStep(index, { color: event.currentTarget.value })} /></label>
      <button type="button" className="secondary-button" onClick={() => onChange({ ...value, steps: value.steps.filter((_, position) => position !== index) })}>Stufe entfernen</button>
    </div>)}
    <div className="widget-edit-actions">
      <button type="button" className="secondary-button" disabled={value.steps.length >= 8}
        onClick={() => onChange({ ...value, steps: [...value.steps, { value: (value.steps.at(-1)?.value ?? 0) + 10, color: "#e5a89a" }] })}>Stufe hinzufügen</button>
      <button type="button" className="secondary-button" onClick={() => onChange(undefined)}>{removeLabel}</button>
    </div>
  </div>;
}
