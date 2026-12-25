# Technische Architektur

## Stand und Grenzen

Das Projekt enthält ein React-Frontend, einen Node.js-HTTP-/WebSocket-Server, ein gemeinsames Nachrichtenprotokoll und eine initialisierte SQLite-Datei. Im Produktionsbetrieb liefert derselbe Node-HTTP-Server die gebauten Frontenddateien, den Backend-Healthcheck (`GET /api/health`) und `/ws` aus. systemd-, Chromium-Kiosk- und Update-Deployment-Dateien sind unter `deploy/` und `scripts/` vorhanden.

Read-only-Home-Assistant-Verbindung, mehrere persistente Dashboards und die serverseitige VictoriaMetrics-Read-only-Integration sind implementiert. Das Frontend zeigt ein konfigurierbares Touch-Raster mit Energiefluss, historischen ECharts-Zeitreihen, HA-Entitäten, Text und Uhren. Entitäten-Kacheln können Schwellwerte (Grafana-ähnlich: Grundfarbe plus Stufen, je Kachel mit Überschreibung je Entität) auf den Wert anwenden; das Gauge-Widget (ECharts `GaugeChart`, erst bei Bedarf geladen) zeigt eine numerische Entität mit farbigen Bereichen (`shared/thresholds.ts`). HA-Dienstaufrufe sind per Allowlist (`ALLOWED_SERVICES` in `shared/protocol.ts`) begrenzt; Optionen und Werte prüft der Server gegen die Entität (`ha.call_service` → `ha.service_result`). Der Dialog „Updates“ liest `/api/update` (Version, `update-status.json`) und kann über die Datei `/var/lib/ha-dash/update-request` und die systemd-Unit `ha-dash-update.path` eine sofortige Prüfung auslösen. Eine Benutzeranmeldung ist für den lokalen Kiosk nicht vorgesehen.

## Bausteine

```text
Chromium / Browser
  apps/web (React, Vite, native WebSocket)
       │ HTTP + WebSocket, gemeinsamer Vertrag aus shared/protocol.ts
       ▼
  apps/server (Node.js, ws, HTTP)
       ├── HomeAssistantDataSource (Read-only-WebSocket-Implementierung)
       ├── MetricsDataSource (VictoriaMetrics-HTTP-Client, Read-only)
       └── SQLite (Dashboards, Einstellungen, Metrik-Cache)
```

- `apps/web`: responsive Touch-Oberfläche und Anzeige der Backend-Verbindung. Das Frontend erhält keine Zugangsdaten externer Systeme.
- `apps/server`: künftiger Integrations- und Persistenzpunkt. HTTP-Endpunkte bleiben klein; Live-Ereignisse werden über WebSocket übertragen.
- `shared/protocol.ts`: versionierte, JSON-serialisierbare WebSocket-Nachrichtentypen.
- `apps/server/src/data-sources/contracts.ts`: unabhängig implementierbare Verträge für Entitäts- und Messdaten.
- `DATA_DIR`: Laufzeitdatenverzeichnis, nicht Teil der ausgelieferten Programmdateien.

## Entscheidungen

### Monorepo, TypeScript und Vite

npm workspaces halten Frontend und Backend in einem Repository und vermeiden doppelte Toolchains. Gemeinsame Nachrichtentypen werden direkt importiert. Vite unterstützt lokale Entwicklung und statische Frontend-Ausgaben, ohne dem späteren Dashboard zur Laufzeit einen zusätzlichen Server-Framework-Stack aufzuzwingen.

### WebSocket und Node-HTTP

Das Frontend nutzt die native Browser-API; `ws` ist eine kleine, etablierte Backend-Implementierung. Im Buildmodus liefert derselbe Server HTTP-API, `apps/web/dist` und WebSocket-Upgrade aus. Im Entwicklungsmodus proxyt Vite API und WebSocket an Backend-Port 3001. Statische Dateien erhalten MIME-Typen und Cache-Header; unbekannte clientseitige Pfade fallen auf `index.html` zurück.

### SQLite und lokale Speicherung

SQLite passt zum Einzelgerät und erfordert keinen separaten Datenbankdienst. `better-sqlite3` vereinfacht kleine transaktionale Schreibvorgänge; auf ARM kann ein lokaler nativer Build nötig sein. WAL-Modus unterstützt parallele Leser, während der Backendprozess die einzige Schreibinstanz bleibt. Datenbankdatei ist auf Modus `0600` gesetzt; das Datenverzeichnis wird mit `0700` angelegt.

### Diagramme und Layout

Apache ECharts 6.1.0 wird für Zeitreihen verwendet; nur LineChart, BarChart, Grid,
Tooltip und Canvas-Renderer werden registriert. Der Chart-Code wird erst bei
vorhandenen Ergebnissen dynamisch geladen. npm-Metadaten vom 23. Dezember 2026:
keine deklarierten Engine- oder React-Peer-Einschränkungen, keine nativen
Laufzeitmodule, rund 60 MB Paketgröße entpackt. Rendering, Speicherbedarf und Touch auf
dem Pi bleiben auf realer Hardware zu messen.

Ein festes 24×16-CSS-Raster verwendet Pointer Events für Touch und Maus sowie
Pfeiltasten für Tastaturbedienung. Widgets benötigen mindestens 4×2 Zellen;
Kollisionen werden abgelehnt. Auf schmalen Viewports werden sie im Lesemodus
untereinander dargestellt, im Bearbeitungsmodus ist das Raster horizontal
scrollbar. Die validierte V2-Konfiguration unterstützt bis zu zwölf
Widgets mit stabilen IDs, optionalen Rasterkoordinaten und HA-IDs beziehungsweise PromQL. Das
gemeinsame Zod-Schema liegt in `shared/dashboard.ts`; das Frontend lädt und
speichert Dashboardkonfigurationen über WebSocket in der SQLite-Tabelle
`dashboards`. Eine vorhandene Browser-V1/V2-Konfiguration wird nur bei einer
noch leeren Serverkonfiguration angezeigt und erst beim Speichern übernommen;
die Browserkopie bleibt erhalten. Eine Inhaltsrevision verhindert, dass ein
veralteter Client oder ein konkurrierender Erstimport Daten überschreibt.
Diagramme unterstützen einstellbare Zeiträume, Intervalle, Farben, Linienbreite,
Legende und Achsengrenzen. Bei neuen Daten wird die ECharts-Instanz aktualisiert,
statt sie für jede Antwort neu zu erstellen.
Alte Konfigurationen ohne Koordinaten werden nur im Speicher automatisch
platziert und erst durch explizites Speichern geändert. Bearbeitungen bleiben
bis zum Speichern ein lokaler Entwurf; Wechsel und Verwaltung anderer
Dashboards sind bei Änderungen gesperrt. Die gemeinsamen Rasterregeln validieren
Grenzen und Überschneidungen auch serverseitig. CSS Grid und Pointer Events
vermeiden eine zusätzliche Layout-Bibliothek.

### Verbindungs- und Vertrauensmodell

Frontend-Verbindungen werden nach Abbruch mit exponentiellem Backoff bis 15 Sekunden wiederholt. Externe Datenquellen verwenden Timeouts und Fehlerzustände. Der Entwicklungsserver bindet standardmäßig an `0.0.0.0`, damit Zugriff aus dem Heimnetz möglich ist. Im aktuellen Scaffold fehlt Authentifizierung; nur im vertrauenswürdigen LAN betreiben.

## Laufzeit und Konfiguration

`HOST` (Standard `0.0.0.0`), `PORT` (Standard `3001`), `DATA_DIR` und `WEB_ROOT` konfigurieren den Server. Ohne explizites `DATA_DIR` liegt die Datenbank in der Entwicklung unter `<Repository-Root>/data/ha-dash.sqlite` und in Produktion unter `/var/lib/ha-dash/ha-dash.sqlite`. `NODE_ENV=production` oder `HA_DASH_MODE=production` aktiviert den Produktionsmodus. Relative `DATA_DIR`-Werte werden relativ zum Repository-Root aufgelöst. Der Start meldet den absoluten Datenbankpfad. Unter systemd zeigt `WEB_ROOT` auf `/opt/ha-dash/current/apps/web/dist`.

Das Frontend nutzt Vite-Proxies zu `127.0.0.1:3001` ausschließlich in der Entwicklung.

### Datenpfade und Migrationen

Die Datenpfadauflösung ist in `apps/server/src/config.ts` zentralisiert. Alle Startwege ermitteln denselben Repository-Root und denselben absoluten Datenpfad.

SQLite-Migrationen liegen als nummerierte SQL-Dateien in `apps/server/migrations/`. Der aktuelle Stand wird in `schema_migrations` und `PRAGMA user_version` gespeichert. Jede Migration wird transaktional ausgeführt, auf Dateiname und SHA-256-Prüfsumme geprüft und nur einmal angewendet. Neue Sequenzen werden nicht übersprungen. Downgrades werden abgebrochen.

### WebSocket-Protokoll

Gemeinsame Zod-Schemas in `shared/protocol.ts` validieren Nachrichten zur Laufzeit. TypeScript-Typen werden daraus abgeleitet. Das Protokoll steht auf Version 1, verwendet Request-IDs für Ping, Snapshot-, Dashboard- und Metrikanfragen, Sequenznummern für Servernachrichten und strukturierte Fehlercodes. Eingehende Nutzlasten sind auf 64 KiB begrenzt; Dashboardkonfigurationen zusätzlich auf 48 KiB und Metrikantworten auf das konfigurierte Größenlimit.

Die Basis für Snapshot-/Resync befindet sich in `system.snapshot.request`, `ha.snapshot` und `ha.state_changed`. `dashboard.list.request`, `dashboard.config.request`, `dashboard.config.save` und `dashboard.delete` verwalten bis zu 20 Dashboardkonfigurationen persistent in SQLite; Schreib- und Löschvorgänge prüfen die Inhaltsrevision. Die HA-Datenquelle liefert Snapshot-ID, Cursor und Sequenz. `metrics.request`, `metrics.cancel`, `metrics.result` und `metrics.status` stellen die Read-only-Metrikabfragen bereit. Sequenzen werden pro WebSocket-Verbindung vergeben.

Der VictoriaMetrics-Client nutzt ausschließlich die dokumentierten Lese-Endpunkte, begrenzt Zeiträume, Anfragen, Antworten und Parallelität und hält vollständige Serien mit Labels in einem persistenten SQLite-Cache. Konfiguration, Grenzen und Offline-Verhalten stehen in `docs/VICTORIAMETRICS.md`.

## Home-Assistant Read-only-Phase

`HomeAssistantWebSocketClient` ist ein eigenständiges Backendmodul. Es authentifiziert den HA-Langzeittoken, lädt `get_states`, ersetzt den zentralen In-Memory-Store und abonniert `state_changed`. Nach einem Reconnect wird der Store geleert und ein neuer Snapshot lädt die gültigen Zustände erneut.

`HomeAssistantStateStore` erzeugt Snapshot-ID und Cursor für Konsistenz-/Reconnectzwecke. Das Backend erweitert das vorhandene Dashboard-Protokoll um `ha.status`, `ha.snapshot` und `ha.state_changed`. Mehrere Dashboard-Clients erhalten dieselben Broadcasts.

Das HA-Access-Token ist nur in der Serverkonfiguration. Es wird nicht an Zod-Servernachrichten, Frontend-Umgebungsvariablen oder SQLite gekoppelt.

## Geplante Erweiterungspunkte

1. Home Assistant: bestehende Read-only-WebSocket-Abfrage; spätere REST-Ergänzungen und kontrollierte Dienstaufrufe.
2. VictoriaMetrics: bestehender HTTP-Client für Instant-, Range- und Erkundungsabfragen mit SQLite-Cache.
3. Dashboard-Ausbau: zusätzliche Widgettypen und Layout-Bedienkomfort.
4. Produktive UI: Widget-Registry und vollständiger Touch-Editor; Deployment-Basis ist bereits umgesetzt.

## Raspberry-Pi-Deployment

Das Zielsystem ist Raspberry Pi OS 64-bit / ARM64 mit Node.js 22.24.0. ARM32 wird nicht unterstützt. `deploy/systemd/ha-dash.service` startet das Backend als `ha-dash`, während `deploy/systemd/ha-dash-update.service` nur für Systemupdates als root läuft. `deploy/systemd/ha-dash-update.timer` führt regelmäßige Release-/Branch-Prüfungen aus. Der Kiosk wird im vorhandenen Desktopbenutzer über `deploy/kiosk.desktop` gestartet. Installations-, Update- und Rollbackverfahren stehen in `docs/DEPLOYMENT.md`.
