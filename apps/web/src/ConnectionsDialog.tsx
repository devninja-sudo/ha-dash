import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./icons.js";

interface Source { url: string | null; tokenSet: boolean; source: "ui" | "env" | "none" }
interface View { homeAssistant: Source; victoriaMetrics: Source }

const haText: Record<string, string> = {
  connected: "Verbunden", connecting: "Verbindet …", authenticating: "Meldet an …", snapshotting: "Lädt Daten …",
  auth_error: "Token abgelehnt", timeout: "Zeitüberschreitung", connection_error: "Nicht erreichbar",
  disconnected: "Nicht erreichbar", disabled: "Nicht konfiguriert",
};
const vmText: Record<string, string> = {
  connected: "Verbunden", connecting: "Verbindet …", error: "Nicht erreichbar", disabled: "Nicht konfiguriert",
};

async function request(method: "GET" | "PUT", body?: unknown): Promise<View> {
  const response = await fetch("/api/connections", {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({})) as { error?: string } & Partial<View>;
  if (!response.ok || !data.homeAssistant || !data.victoriaMetrics) {
    throw new Error(data.error ?? "Die Verbindungseinstellungen konnten nicht geladen oder gespeichert werden.");
  }
  return data as View;
}

export function ConnectionsDialog({ haStatus, metricsStatus, onClose }: {
  haStatus: string;
  metricsStatus: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clearVmToken, setClearVmToken] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    request("GET").then(setView).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Laden fehlgeschlagen"));
    return () => { dialog.current?.close(); };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const update: Record<string, unknown> = {};
    if (text("haUrl") || text("haToken")) {
      update.homeAssistant = { url: text("haUrl"), ...(text("haToken") ? { token: text("haToken") } : {}) };
    }
    if (text("vmUrl")) {
      update.victoriaMetrics = {
        url: text("vmUrl"),
        ...(text("vmToken") ? { bearerToken: text("vmToken") } : {}),
        ...(clearVmToken ? { clearToken: true } : {}),
      };
    }
    if (Object.keys(update).length === 0) { onClose(); return; }
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      setView(await request("PUT", update));
      setSaved(true);
      formElement.reset();
      setClearVmToken(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Speichern fehlgeschlagen");
    } finally {
      setBusy(false);
    }
  };
  const reset = async (target: "homeAssistant" | "victoriaMetrics") => {
    setBusy(true);
    setError("");
    try { setView(await request("PUT", { [target]: null })); setSaved(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Zurücksetzen fehlgeschlagen"); }
    finally { setBusy(false); }
  };

  const hint = (source: Source) => source.source === "env" ? " (aus Server-Umgebung)" : "";
  return <dialog ref={dialog} className="settings-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }} aria-labelledby="connections-heading">
    <form onSubmit={(event) => void submit(event)} autoComplete="off">
      <div className="dialog-heading"><h2 id="connections-heading">Verbindungen</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Schließen"><Icon name="close" /></button></div>
      <fieldset>
        <legend>Home Assistant – {haText[haStatus] ?? haStatus}</legend>
        <p>Adresse wie <code>http://homeassistant.local:8123</code>. Das Token erzeugst du in Home Assistant unter Profil → Sicherheit → Langlebige Zugriffstokens.</p>
        <div className="form-grid">
          <label>Adresse<input name="haUrl" type="text" inputMode="url" maxLength={512} placeholder={view?.homeAssistant.url ?? "http://homeassistant.local:8123"} /></label>
          <label>Zugriffstoken<input name="haToken" type="password" maxLength={4096} placeholder={view?.homeAssistant.tokenSet ? "gespeichert – leer lassen zum Behalten" : "Token einfügen"} /></label>
        </div>
        {view?.homeAssistant.url && <p>Aktuell: {view.homeAssistant.url.replace(/^ws/, "http")}{hint(view.homeAssistant)}</p>}
        {view?.homeAssistant.source === "ui" && <button type="button" className="secondary-button" disabled={busy} onClick={() => void reset("homeAssistant")}>Gespeicherte Verbindung entfernen</button>}
      </fieldset>
      <fieldset>
        <legend>VictoriaMetrics (Verlaufsdaten) – {vmText[metricsStatus] ?? metricsStatus}</legend>
        <p>Adresse wie <code>http://victoriametrics.local:8428</code>. Ein Token ist nur nötig, falls VictoriaMetrics eines verlangt.</p>
        <div className="form-grid">
          <label>Adresse<input name="vmUrl" type="text" inputMode="url" maxLength={512} placeholder={view?.victoriaMetrics.url ?? "http://victoriametrics.local:8428"} /></label>
          <label>Bearer-Token (optional)<input name="vmToken" type="password" maxLength={4096} placeholder={view?.victoriaMetrics.tokenSet ? "gespeichert – leer lassen zum Behalten" : "kein Token"} /></label>
        </div>
        {view?.victoriaMetrics.tokenSet && <label className="checkbox-field"><input type="checkbox" checked={clearVmToken} onChange={(event) => setClearVmToken(event.currentTarget.checked)} />Gespeichertes Token löschen</label>}
        {view?.victoriaMetrics.url && <p>Aktuell: {view.victoriaMetrics.url}{hint(view.victoriaMetrics)}</p>}
        {view?.victoriaMetrics.source === "ui" && <button type="button" className="secondary-button" disabled={busy} onClick={() => void reset("victoriaMetrics")}>Gespeicherte Verbindung entfernen</button>}
      </fieldset>
      <p className="dialog-note">Zugangsdaten werden nur auf dem Dashboard-Gerät gespeichert und nie wieder angezeigt. Nur im vertrauenswürdigen Heimnetz verwenden.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {saved && !error && <p role="status">Gespeichert. Verbindung wird neu aufgebaut.</p>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Schließen</button>
        <button type="submit" className="primary-button" disabled={busy}>{busy ? "Speichert …" : "Speichern"}</button></div>
    </form>
  </dialog>;
}
