import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./icons.js";

interface Info { supported: boolean; version: string | null; status: string; at: string | null; failed: boolean }

const text: Record<string, string> = {
  checking: "Suche nach Updates …", updating: "Update wird installiert …", "up-to-date": "Auf dem neuesten Stand",
  updated: "Zuletzt erfolgreich aktualisiert", failed: "Letztes Update fehlgeschlagen (alte Version läuft weiter)",
  "rolled-back": "Update fehlgeschlagen, vorherige Version wiederhergestellt",
  "rollback-failed": "Update fehlgeschlagen – bitte Hilfe holen", unknown: "Noch keine Prüfung durchgeführt",
};

export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<Info>();
  const [error, setError] = useState("");
  const load = useCallback(() => fetch("/api/update").then((response) => response.json() as Promise<Info>).then(setInfo)
    .catch(() => setError("Status konnte nicht geladen werden (Dashboard wird eventuell gerade neu gestartet).")), []);
  useEffect(() => {
    dialog.current?.showModal();
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => { window.clearInterval(timer); dialog.current?.close(); };
  }, [load]);

  const busy = info?.status === "checking" || info?.status === "updating";
  const check = async () => {
    setError("");
    const response = await fetch("/api/update", { method: "POST", headers: { "x-requested-with": "ha-dash" } }).catch(() => undefined);
    if (!response?.ok) { setError("Die Prüfung konnte nicht gestartet werden."); return; }
    setInfo((await response.json()) as Info);
    setInfo((current) => current && { ...current, status: "checking" });
  };

  return <dialog ref={dialog} className="settings-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }} aria-labelledby="update-heading">
    <div className="dialog-body">
      <div className="dialog-heading"><h2 id="update-heading">Version &amp; Updates</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Schließen"><Icon name="close" /></button></div>
      <p className="dialog-note">Installierte Version: <strong>{info?.version ?? "Entwicklung / unbekannt"}</strong></p>
      <p className="dialog-note">Status: {info ? text[info.status] ?? info.status : "Lädt …"}
        {info?.at && <> · {new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(info.at))}</>}</p>
      <p className="dialog-note">Das Dashboard prüft automatisch einmal täglich. Beim Update startet es kurz neu; Einstellungen und Dashboards bleiben erhalten.</p>
      {info && !info.supported && <p className="form-error">Updates sind nur auf einer Raspberry-Pi-Installation verfügbar.</p>}
      {info?.failed && <p className="form-error" role="alert">{text[info.status]}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Schließen</button>
        <button type="button" className="primary-button" disabled={!info?.supported || busy} onClick={() => void check()}>{busy ? "Läuft …" : "Jetzt nach Updates suchen"}</button></div>
    </div>
  </dialog>;
}
