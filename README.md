# ha-dash

Ein lokal betriebenes, erweiterbares Smart-Home-Dashboard mit Home Assistant als geplanter primärer Datenquelle. Das Repository enthält das erste Projektgerüst: ein React-/TypeScript-Frontend, einen TypeScript-Backend-HTTP-/WebSocket-Server und eine lokale SQLite-Datenbank. Es gibt noch keine Home-Assistant- oder VictoriaMetrics-Verbindung, Widgets oder Dashboard-Bearbeitung.

## Architekturentscheidungen

- **Monorepo mit npm workspaces:** Frontend und Backend lassen sich getrennt entwickeln und bauen; das kleine WebSocket-Protokoll wird aus `shared/` gemeinsam typisiert.
- **Vite, React und TypeScript:** schnelle Entwicklung und schlanker Produktions-Build. Vite 8 unterstützt Node.js 20.19+ bzw. 22.12+; für den Pi ist Node.js 22 LTS vorgesehen.
- **Node.js-HTTP-Server und `ws`:** vermeidet ein zusätzliches Web-Framework für die wenigen Grundlagen-Endpunkte. Das Frontend nutzt die eingebaute Browser-WebSocket-API.
- **SQLite über `better-sqlite3`:** synchroner Zugriff passt zu den kleinen lokalen Transaktionen und hält den Datenbank-Layer einfach. Das native Modul muss auf ARM ggf. auf dem Pi kompiliert werden; dafür sind Compiler-Werkzeuge erforderlich.
- **ECharts und React Grid Layout:** als spätere Darstellungs- und Layout-Bibliotheken vorgesehen. Sie werden noch nicht installiert oder gebündelt, bis Diagramme bzw. der Editor umgesetzt werden: ECharts ist ein großes Paket (derzeit rund 60 MB entpackt) und unnötige Laufzeit-/Build-Abhängigkeiten sollen vermieden werden. Vor Aufnahme erneut Versions-, Peer- und ARM-Kompatibilität prüfen.
- **Persistente Daten getrennt vom Programm:** `DATA_DIR` zeigt auf den Datenordner; lokale `data/`-Dateien sind ignoriert. Für einen Systembetrieb ist `/var/lib/ha-dash` vorgesehen. Ein Softwareupdate darf diesen Ordner nicht ersetzen.

Die genauen Architekturgrenzen und noch nicht implementierten Funktionen sind in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) beschrieben.

## Voraussetzungen

- Node.js **22.12 oder neuer** (empfohlen: eine aktuelle Node.js-22-LTS-Version)
- npm aus der Node.js-Installation
- Für `better-sqlite3` auf ARM-Systemen gegebenenfalls `python3`, `make` und einen C/C++-Compiler

## Lokal starten

```sh
npm install
npm run dev
```

Das Frontend ist unter `http://localhost:5173` erreichbar. Der Backend-Healthcheck liegt unter `http://localhost:3001/api/health`; die WebSocket-Verbindung läuft über `/ws`. `npm run dev` startet Frontend und Backend in einem Terminal. Beide Entwicklungsserver binden standardmäßig an alle Netzwerkinterfaces, damit ein anderer Rechner im vertrauenswürdigen Heimnetz den Touchscreen-Aufbau testen kann. Das Gerüst enthält noch keine Anmeldung; nicht in öffentliche oder nicht vertrauenswürdige Netze freigeben.

Für separate Terminals: `npm run dev:server` und `npm run dev:web`.

## Prüfen und bauen

```sh
npm test
npm run typecheck
npm run build
```

Produktionsserver mit gebauten Assets starten:

```sh
DATA_DIR=/var/lib/ha-dash npm run start --workspace @ha-dash/server
```

Das Frontend-Build liegt unter `apps/web/dist` und wird vom Node-Backend auf demselben Port wie `/api` und `/ws` ausgeliefert. Die Entwicklungs-Proxy-Konfiguration von Vite wird im Produktionsbetrieb nicht verwendet.

## Konfiguration und Datenschutz

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Adresse, an der der Backend-Server lauscht |
| `PORT` | `3001` | Backend-Port |
| `DATA_DIR` | `./data` | Verzeichnis für SQLite-Datei und persistente Nutzerdaten |
| `WEB_ROOT` | `<Repository-Root>/apps/web/dist` | Verzeichnis mit gebauten Frontenddateien |
| `NODE_ENV=production` | nicht gesetzt | Aktiviert den Produktions-Datenpfad `/var/lib/ha-dash` |
| `HA_DASH_MODE=production` | nicht gesetzt | Alternative Aktivierung des Produktionsmodus |
| `HA_WEBSOCKET_URL` | nicht gesetzt | Offizielle HA-WebSocket-URL |
| `HA_ACCESS_TOKEN` / `HA_TOKEN` | nicht gesetzt | Serverseitiger HA-Langzeittoken |
| `HA_TOKEN_FILE` | Produktionsstandard `/etc/ha-dash/ha-token` | Geschützte Token-Datei |
| `HA_CONNECTION_TIMEOUT_MS` | `10000` | HA-Verbindungs-/Auth-/Snapshot-Timeout |
| `HA_RECONNECT_BASE_MS` | `500` | Exponentieller Reconnect-Anfangswert |
| `HA_RECONNECT_MAX_MS` | `30000` | Maximaler Reconnect-Abstand |
| `HA_RECONNECT_JITTER_MS` | `500` | Zufälliger Reconnect-Zusatz |
| `HA_RECONNECT_MAX_ATTEMPTS` | `0` | `0` bedeutet unbegrenzte Reconnect-Versuche |

Ohne `DATA_DIR` verwendet der Server in der Entwicklung immer `<Repository-Root>/data`, unabhängig vom Startarbeitsverzeichnis. Im Produktionsmodus ist der Standard `/var/lib/ha-dash`. Die Startausgabe meldet den aufgelösten absoluten SQLite-Pfad.

Es sind keine Zugangsdaten enthalten. Der HA-Read-only-Client kann per Environment oder geschützter Token-Datei konfiguriert werden. Einzelheiten stehen in [Home Assistant](docs/HOME_ASSISTANT.md). Tokens dürfen niemals in Frontend-Bundles, Git oder Logs gelangen.

## Verzeichnisstruktur

```text
apps/
  server/       Node.js-Backend, SQLite-Schema und Tests
  web/          React/Vite-Frontend
docs/           Architektur- und Betriebsdokumentation
scripts/        Entwicklungswerkzeuge ohne zusätzliche Laufzeit-Abhängigkeiten
shared/         versionierte Frontend-/Backend-Protokolltypen
```

## Dokumentation

- [Architektur](docs/ARCHITECTURE.md)
- [Datenbank](docs/DATABASE.md)
- [Home Assistant](docs/HOME_ASSISTANT.md)
- [VictoriaMetrics](docs/VICTORIAMETRICS.md)
- [Entwicklungsrichtlinien](AGENTS.md)
- [Produktionsdeployment auf Raspberry Pi 3](docs/DEPLOYMENT.md)

## Raspberry Pi ARM64

Für die Installation auf Raspberry Pi OS 64-bit siehe [Deployment-Anleitung](docs/DEPLOYMENT.md). Das Projekt enthält ein Installationsskript unter `scripts/install-rpi.sh`, systemd Units, Chromium-Autostart und einen abgesicherten Release-/Branch-Updater. ARM32 wird nicht unterstützt.
