import { useEffect, useRef, type ReactNode } from "react";
import type { WidgetConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  return <dialog ref={dialog} className="settings-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }} aria-label={title}>
    <div className="dialog-body">
      <div className="dialog-heading"><h2>{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Schließen"><Icon name="close" /></button></div>
      {children}
    </div>
  </dialog>;
}

export function AddWidgetDialog({ type, onType, onAdd, onClose }: {
  type: WidgetConfig["type"]; onType: (type: WidgetConfig["type"]) => void; onAdd: () => void; onClose: () => void;
}) {
  return <Modal title="Widget hinzufügen" onClose={onClose}>
    <label>Typ<select value={type} onChange={(event) => onType(event.currentTarget.value as WidgetConfig["type"])}>
      <option value="chart">Diagramm</option><option value="gauge">Anzeige (Gauge)</option><option value="entities">Entitäten / Steuerung</option>
      <option value="energy">Energiefluss</option><option value="text">Text</option><option value="clock">Uhr</option>
    </select></label>
    <p className="dialog-note">Danach im Raster verschieben und an der Ecke auf die gewünschte Größe ziehen.</p>
    <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Abbrechen</button>
      <button type="button" className="primary-button" onClick={onAdd}>Hinzufügen</button></div>
  </Modal>;
}

export function DashboardsDialog({ name, onName, newName, onNewName, canRename, canCreate, canDelete, onRename, onCreate, onDelete, onClose }: {
  name: string; onName: (value: string) => void; newName: string; onNewName: (value: string) => void;
  canRename: boolean; canCreate: boolean; canDelete: boolean;
  onRename: () => void; onCreate: () => void; onDelete: () => void; onClose: () => void;
}) {
  return <Modal title="Dashboards verwalten" onClose={onClose}>
    <label>Name dieses Dashboards<input maxLength={80} value={name} onChange={(event) => onName(event.currentTarget.value)} /></label>
    <div className="dialog-actions">
      <button type="button" className="secondary-button" disabled={!canDelete} onClick={onDelete}>Löschen</button>
      <button type="button" className="primary-button" disabled={!canRename} onClick={onRename}>Umbenennen</button>
    </div>
    <label>Neues Dashboard<input maxLength={80} placeholder="Name" value={newName} onChange={(event) => onNewName(event.currentTarget.value)} /></label>
    <div className="dialog-actions"><button type="button" className="primary-button" disabled={!canCreate} onClick={onCreate}>Anlegen</button></div>
    <p className="dialog-note">Umbenennen, Löschen und Anlegen sind erst möglich, wenn keine ungespeicherten Änderungen vorliegen.</p>
  </Modal>;
}
