# Technische Architektur

## Stand und Grenzen

Das Projekt enthält ein React-Frontend, einen Node.js-HTTP-/WebSocket-Server, ein gemeinsames Nachrichtenprotokoll und eine initialisierte SQLite-Datei. Im Produktionsbetrieb liefert derselbe Node-HTTP-Server die gebauten Frontenddateien, den Backend-Healthcheck (`GET /api/health`) und `/ws` aus. systemd-, Chromium-Kiosk- und Update-Deployment-Dateien sind unter `deploy/` und `scripts/` vorhanden.

Read-only-Home-Assistant-Verbindung und Dashboard-Verteilung sind implementiert. Noch nicht implementiert sind VictoriaMetrics, HA-Dienstaufrufe, Dashboard-CRUD, Benutzeranmeldung, Widget-Editor und ECharts-Diagramme.

## Bausteine

```text
Chromium / Browser
  apps/web (React, Vite, native WebSocket)
       │ HTTP + WebSocket, gemeinsamer Vertrag aus shared/protocol.ts
       ▼
  apps/server (Node.js, ws, HTTP)
       ├── HomeAssistantDataSource (Read-only-WebSocket-Implementierung)
       ├── MetricsDataSource (Vertrag, noch keine Implementierung)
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

Apache ECharts ist für Diagramme vorgesehen. Wegen Paketumfang und fehlendem Diagramm-Code wird es zunächst nicht installiert. Beim tatsächlichen Einsatz nur benötigte Module registrieren und auf dem Pi Rendering-/Datenmengen messen. React Grid Layout ist als Option für das spätere 24-Spalten-Raster vorgesehen; Touchbedienung, Breakpoints und Laufzeitkosten werden vor Aufnahme geprüft. Der Editor bleibt bis dahin unabhängig von einer konkreten Layoutbibliothek.

### Verbindungs- und Vertrauensmodell

Frontend-Verbindungen werden nach Abbruch mit exponentiellem Backoff bis 15 Sekunden wiederholt. Zukünftige externe Datenquellen benötigen zusätzlich Timeout, Wiederanlauf und Fehlerzustände. Der Entwicklungsserver bindet standardmäßig an `0.0.0.0`, damit Zugriff aus dem Heimnetz möglich ist. Im aktuellen Scaffold fehlt Authentifizierung; nur im vertrauenswürdigen LAN betreiben.

## Laufzeit und Konfiguration

`HOST` (Standard `0.0.0.0`), `PORT` (Standard `3001`), `DATA_DIR` und `WEB_ROOT` konfigurieren den Server. Ohne explizites `DATA_DIR` liegt die Datenbank in der Entwicklung unter `<Repository-Root>/data/ha-dash.sqlite` und in Produktion unter `/var/lib/ha-dash/ha-dash.sqlite`. `NODE_ENV=production` oder `HA_DASH_MODE=production` aktiviert den Produktionsmodus. Relative `DATA_DIR`-Werte werden relativ zum Repository-Root aufgelöst. Der Start meldet den absoluten Datenbankpfad. Unter systemd zeigt `WEB_ROOT` auf `/opt/ha-dash/current/apps/web/dist`.

Das Frontend nutzt Vite-Proxies zu `127.0.0.1:3001` ausschließlich in der Entwicklung.

### Datenpfade und Migrationen

Die Datenpfadauflösung ist in `apps/server/src/config.ts` zentralisiert. Alle Startwege ermitteln denselben Repository-Root und denselben absoluten Datenpfad.

SQLite-Migrationen liegen als nummerierte SQL-Dateien in `apps/server/migrations/`. Der aktuelle Stand wird in `schema_migrations` und `PRAGMA user_version` gespeichert. Jede Migration wird transaktional ausgeführt, auf Dateiname und SHA-256-Prüfsumme geprüft und nur einmal angewendet. Neue Sequenzen werden nicht übersprungen. Downgrades werden abgebrochen.

### WebSocket-Protokoll

Gemeinsame Zod-Schemas in `shared/protocol.ts` validieren eingehende und ausgehende Nachrichten zur Laufzeit. TypeScript-Typen werden daraus abgeleitet. Das Protokoll steht auf Version 1, verwendet Request-IDs für Ping und Snapshot-Anfragen, Sequenznummern für Servernachrichten und strukturierte Fehlercodes. Die maximale Nutzlast beträgt 64 KiB.

Die Basis für Snapshot-/Resync befindet sich in `system.snapshot.request`, `ha.snapshot` und `ha.state_changed`. Die HA-Datenquelle liefert Snapshot-ID, Cursor und Sequenz. VictoriaMetrics ist noch nicht angebunden.

## Home-Assistant Read-only-Phase

`HomeAssistantWebSocketClient` ist ein eigenständiges Backendmodul. Es authentifiziert den HA-Langzeittoken, lädt `get_states`, ersetzt den zentralen In-Memory-Store und abonniert `state_changed`. Nach einem Reconnect wird der Store geleert und ein neuer Snapshot lädt die gültigen Zustände erneut.

`HomeAssistantStateStore` erzeugt Snapshot-ID und Cursor für Konsistenz-/Reconnectzwecke. Das Backend erweitert das vorhandene Dashboard-Protokoll um `ha.status`, `ha.snapshot` und `ha.state_changed`. Mehrere Dashboard-Clients erhalten dieselben Broadcasts.

Das HA-Access-Token ist nur in der Serverkonfiguration. Es wird nicht an Zod-Servernachrichten, Frontend-Umgebungsvariablen oder SQLite gekoppelt.

## Geplante Erweiterungspunkte

1. Home Assistant: bestehende Read-only-WebSocket-Abfrage; spätere REST-Ergänzungen und kontrollierte Dienstaufrufe.
2. VictoriaMetrics: eigener HTTP-Client für Range-Abfragen, der durch den SQLite-Zeitreihen-Cache bedient wird.
3. Dashboard-API und Editor: persistente Dashboard-Definitionen; 24-Spalten-Raster und modulare Widgets.
4. Produktive Integrationen und UI: VictoriaMetrics, Dashboard-CRUD, Widget-Registry und Touch-Editor; Deployment-Basis ist bereits umgesetzt.

## Raspberry-Pi-Deployment

Das Zielsystem ist Raspberry Pi OS 64-bit / ARM64 mit Node.js 22.24.0. ARM32 wird nicht unterstützt. `deploy/systemd/ha-dash.service` startet das Backend als `ha-dash`, während `deploy/systemd/ha-dash-update.service` nur für Systemupdates als root läuft. `deploy/systemd/ha-dash-update.timer` führt regelmäßige Release-/Branch-Prüfungen aus. Der Kiosk wird im vorhandenen Desktopbenutzer über `deploy/kiosk.desktop` gestartet. Installations-, Update- und Rollbackverfahren stehen in `docs/DEPLOYMENT.md`.
