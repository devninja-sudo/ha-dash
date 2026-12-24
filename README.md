# ha-dash

Ein lokal betriebenes, erweiterbares Smart-Home-Dashboard mit Home Assistant als primärer Datenquelle. Das Repository enthält ein React-/TypeScript-Frontend, einen TypeScript-Backend-HTTP-/WebSocket-Server und eine lokale SQLite-Datenbank. Home Assistant und VictoriaMetrics sind serverseitig lesend angebunden. Dashboard-Konfiguration und Rasterbearbeitung sind vorhanden; Lampen, Schalter, Szenen, Skripte, Rollläden, Dropdowns (`select`/`input_select`) Zahlenwerte (`number`/`input_number`), Heizung/Klima (`climate`) und Mediaplayer können direkt im Dashboard bedient werden; der Dialog **Updates** zeigt Version und Update-Status.

![ha-dash Dashboard „Energie“ (ohne konfigurierte Datenquellen)](docs/images/dashboard.png)

## Architekturentscheidungen

- **Monorepo mit npm workspaces:** Frontend und Backend lassen sich getrennt entwickeln und bauen; das kleine WebSocket-Protokoll wird aus `shared/` gemeinsam typisiert.
- **Vite, React und TypeScript:** schnelle Entwicklung und schlanker Produktions-Build. Vite 8 unterstützt Node.js 20.19+ bzw. 22.12+; für den Pi ist Node.js 22 LTS vorgesehen.
- **Node.js-HTTP-Server und `ws`:** vermeidet ein zusätzliches Web-Framework für die wenigen Grundlagen-Endpunkte. Das Frontend nutzt die eingebaute Browser-WebSocket-API.
- **SQLite über `better-sqlite3`:** synchroner Zugriff passt zu den kleinen lokalen Transaktionen und hält den Datenbank-Layer einfach. Das native Modul muss auf ARM ggf. auf dem Pi kompiliert werden; dafür sind Compiler-Werkzeuge erforderlich.
- **ECharts und Raster:** ECharts 6.1.0 liefert Linien- und Balkendiagramme, modular und erst bei vorhandenen Messdaten geladen. Die reine JavaScript-Bibliothek hat keine React-Peer-Abhängigkeit; das Paket ist rund 60 MB groß. Für das feste Raster reichen CSS Grid und Pointer Events ohne zusätzliche Abhängigkeit. Pi-CPU-/RAM- und Touch-Tests auf echter Hardware stehen aus.
- **Persistente Daten getrennt vom Programm:** `DATA_DIR` zeigt auf den Datenordner; lokale `data/`-Dateien sind ignoriert. Für einen Systembetrieb ist `/var/lib/ha-dash` vorgesehen. Ein Softwareupdate darf diesen Ordner nicht ersetzen.

Die genauen Architekturgrenzen und noch nicht implementierten Funktionen sind in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) beschrieben.

## Voraussetzungen

- Node.js **22.12 oder neuer** (empfohlen: eine aktuelle Node.js-22-LTS-Version)
- npm aus der Node.js-Installation
- Für `better-sqlite3` auf ARM-Systemen gegebenenfalls `python3`, `make` und einen C/C++-Compiler

## Repository herunterladen

```sh
git clone https://github.com/devninja-sudo/ha-dash.git
cd ha-dash
```

Mit GitHub CLI (z. B. für private Repositories): `gh repo clone devninja-sudo/ha-dash`.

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

Es sind keine Zugangsdaten enthalten. Der HA-Read-only-Client wird über den Dialog **Verbindungen**, per Environment oder geschützter Token-Datei konfiguriert. Einzelheiten stehen in [Home Assistant](docs/HOME_ASSISTANT.md). Tokens dürfen niemals in Frontend-Bundles, Git oder Logs gelangen.

## Home Assistant und VictoriaMetrics verbinden

Adressen und Zugangsdaten lassen sich direkt im Dashboard eintragen:

![Dialog „Verbindungen“](docs/images/verbindungen.png)

1. **Token in Home Assistant erzeugen:** Profil (unten links) → Reiter *Sicherheit* → *Langlebige Zugriffstokens* → *Token erstellen*. Das Token wird nur einmal angezeigt.
2. Im Dashboard links unten **Verbindungen** öffnen, Adresse (z. B. `http://homeassistant.local:8123`) und Token eintragen. Für Verlaufsdiagramme zusätzlich die VictoriaMetrics-Adresse (z. B. `http://victoriametrics.local:8428`) und nur falls nötig ein Bearer-Token.
3. **Speichern**. Die Verbindung wird sofort neu aufgebaut; der Status steht neben der Überschrift. Ein Neustart ist nicht nötig.

Die Werte liegen serverseitig in `DATA_DIR/connections.json` (Modus `0600`, nicht in SQLite, nicht in Git). Gespeicherte Token werden nie wieder angezeigt; leere Tokenfelder behalten das gespeicherte Token. UI-Werte haben Vorrang vor den Umgebungsvariablen unten; **Gespeicherte Verbindung entfernen** stellt die Umgebungswerte wieder her. Die lokale SQLite-Datenbank für Dashboards braucht keine Einrichtung (`DATA_DIR`).

Alternativ (z. B. für Automatisierung) lassen sich weiterhin `HA_WEBSOCKET_URL`, `HA_ACCESS_TOKEN`/`HA_TOKEN_FILE`, `VM_URL` und `VM_BEARER_TOKEN` setzen, siehe [Home Assistant](docs/HOME_ASSISTANT.md) und [VictoriaMetrics](docs/VICTORIAMETRICS.md). `VM_URL` darf keine Zugangsdaten, Query oder Fragment enthalten.

## Dashboard einrichten

Nach der Installation sind alle Dashboards leer: Oben stehen nur Uhrzeit und Datum; das Raster nutzt die ganze Fläche. Die Dashboards erreichst du über das Menü (☰) oben links, das sich nach der Auswahl wieder schließt. Einzige Ausnahme ist das Dashboard **Energie**, das bereits ein Energiefluss-Widget enthält. Alles Weitere wird ausschließlich selbst hinzugefügt: Menü → **Bearbeiten** → in der Leiste unten **+ Widget** (Pop-up) → im Raster auf Größe ziehen → **Speichern**. Neue Dashboards mit eigenem Namen legst du im Bearbeitungsmodus über **Dashboards** (Pop-up) an; das Raster bleibt dabei in voller Größe.

Über **Bearbeiten** und anschließend **Widgets konfigurieren** lassen sich Home-Assistant-Entitäts-IDs für
Solar, Netz, Haus, Batteriespeicher und Ladezustand zuordnen. Leistungssensoren
benötigen die Einheit `W`, `kW` oder `MW`. Für das Netz bedeutet ein positiver
Wert Bezug, ein negativer Einspeisung; das Vorzeichen der Batterieleistung
ist im Dialog wählbar. Animationen laufen nur bei bekannter Datenrichtung.

Für jedes Diagramm können Titel, PromQL-Abfrage, Achseneinheit, Diagrammtyp,
Standard-Zeitraum, Aktualisierungsintervall, Linienbreite, erste Serienfarbe,
Legende und optionale Achsengrenzen konfiguriert werden. Eine PromQL-Abfrage
kann mehrere Zeitreihen liefern. HA-Entitäten können aus der Liste ausgewählt
oder als IDs eingegeben werden; sie werden ausschließlich lesend angezeigt.
Bis zu zwölf Energiefluss-, Diagramm-, Entitäts-, Text- und Uhrwidgets lassen sich hinzufügen,
und entfernen. Im Bearbeitungsmodus lassen sich Widgets an den Griffen mit
Maus oder Touch in einem festen 24×16-Raster verschieben und skalieren;
Pfeiltasten bedienen den jeweils fokussierten Griff. Widgets dürfen sich nicht
überlappen. Kleine Widgets können intern scrollen. Auf schmalen Bildschirmen
wird die Anzeige untereinander dargestellt; beim Bearbeiten ist das Raster
horizontal scrollbar. Umfangreiche Konfigurationen benötigen Bildlauf.
Über die linke Navigation können bis zu 20 Dashboards gewechselt werden. Im
Bearbeitungsmodus lassen sich weitere Dashboards anlegen, umbenennen und nach
Bestätigung löschen; das Dashboard „Übersicht“ bleibt erhalten. Widget- und Layoutänderungen
werden zunächst als Entwurf gehalten und erst mit **Speichern** übernommen.
Mit **Verwerfen** kann der Entwurf nach Bestätigung verworfen werden.
Dashboardwechsel und Verwaltung sind bei ungespeicherten Änderungen gesperrt.

Die Konfiguration wird lokal in SQLite auf dem Dashboard-Backend gespeichert,
nicht in Git. Dadurch ist sie auf Clients verfügbar, die denselben Server
verwenden. Wenn noch keine Serverkonfiguration existiert, werden vorhandene
Browser-Zuordnungen aus V1/V2 beim Öffnen angezeigt und erst durch **Speichern**
in SQLite übernommen; die Browserkopie bleibt erhalten. Parallel bearbeitete
Konfigurationen werden gegen Überschreiben geschützt: bei einem Konflikt die
eigenen Eingaben sichern und die Seite neu laden. Keine Zugangsdaten oder
vertraulichen Werte in die PromQL-Konfiguration eintragen. Ohne konfigurierte
Sensoren beziehungsweise erreichbare Datenquellen zeigt das Dashboard
entsprechende Hinweise statt Beispielwerten. HA-Schaltbefehle sind per Allowlist beschränkt (siehe [Home Assistant](docs/HOME_ASSISTANT.md)).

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
- [Einrichtungsanleitung für Einsteiger (PDF)](docs/raspberry-pi-anleitung.pdf)

## Raspberry Pi ARM64

Für die Installation auf Raspberry Pi OS 64-bit siehe [Deployment-Anleitung](docs/DEPLOYMENT.md). Das Projekt enthält ein Installationsskript unter `scripts/install-rpi.sh`, systemd Units, Chromium-Autostart und einen abgesicherten Release-/Branch-Updater. ARM32 wird nicht unterstützt.
