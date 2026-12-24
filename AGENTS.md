# Entwicklungsrichtlinien für ha-dash

Diese Regeln gelten für alle Änderungen an diesem Repository.

## Projektumfang

- Das Produkt ist eine **lokale** Dashboard-Anwendung. Der normale Betrieb muss ohne Internetverbindung funktionieren; GitHub ist ausschließlich für Entwicklung und Softwareupdates vorgesehen.
- Home Assistant ist eine externe Datenquelle im lokalen Netz. Das Frontend kommuniziert nur mit dem ha-dash-Backend und erhält niemals Home-Assistant-Langzeittokens.
- Noch nicht implementierte Integrationen und UI-Funktionen dürfen nicht als fertig dokumentiert oder im UI als verfügbar dargestellt werden.

## Architektur und Abhängigkeiten

- Frontend: React + TypeScript + Vite in `apps/web/`. Backend: Node.js + TypeScript in `apps/server/`. Gemeinsame, serialisierbare Nachrichtenverträge liegen in `shared/`.
- Nutze Browser-WebSocket im Frontend und `ws` serverseitig. Änderungen an Nachrichten müssen in den gemeinsamen Typen nachvollziehbar sein.
- Datenquellen werden hinter typisierten Verträgen abstrahiert; Integrationscode darf nicht in React-Komponenten oder Datenbankrouten verankert werden.
- SQLite ist die persistente lokale Datenbank. Schemaänderungen sind versioniert, rückwärts nachvollziehbar und dürfen vorhandene Benutzerdaten nicht löschen.
- SQLite-Migrationen liegen als nummerierte SQL-Dateien in `apps/server/migrations/`. Jede Änderung läuft transaktional und wird in `schema_migrations` sowie `PRAGMA user_version` verfolgt.
- Das gemeinsame WebSocket-Protokoll wird mit Zod-Schemas in `shared/protocol.ts` validiert. Dashboardkonfigurationen verwenden das gemeinsame Schema in `shared/dashboard.ts`; Typen werden aus Schemas abgeleitet. Neue Nachrichten benötigen Request-ID, Fehlercode oder Sequenzregel entsprechend ihrem Zweck.
- Bevor neue Pakete hinzugefügt werden: Wartungszustand, aktuelle Version, Node-/React-Kompatibilität, Peer-Abhängigkeiten und Raspberry-Pi-/ARM-Auswirkungen prüfen. Kleine und gezielte Abhängigkeiten bevorzugen.
- ECharts ist die Diagrammbibliothek. Das feste Dashboardraster verwendet CSS Grid und Pointer Events ohne zusätzliche Layout-Abhängigkeit. Änderungen müssen Touch- und Tastaturbedienung, Rastervalidierung und alte Konfigurationen erhalten.
- Keine Zugangsdaten, SQLite-Dateien, Cache-Dateien oder Laufzeitkonfigurationen in das Git-Repository aufnehmen.
- Das primäre Ziel ist Linux ARM64. ARM32 wird nicht unterstützt. Native Pakete werden nur für ARM64 und x64 geprüft.

## Sicherheit und Datenschutz

- Keine Geheimnisse im Frontend, in Beispielkonfigurationen, Tests, Fixtures, Logs, Screenshots oder Commits.
- Home-Assistant-Zugangsdaten serverseitig speichern, mit restriktiven Dateirechten und einer klaren Trennung von ausführbaren Programmdateien.
- Backend-Endpunkte und WebSockets nur im vertrauenswürdigen lokalen Netz bereitstellen. Vor Nutzung in anderen Netzen Authentifizierung und Transportabsicherung ergänzen.
- Eingaben von Browser, Home Assistant und VictoriaMetrics validieren. Fehler nachvollziehbar protokollieren, aber niemals Tokens, vollständige sensible URLs oder vertrauliche Messdaten loggen.
- Netzwerkclients müssen Verbindungsabbrüche, Backoff, Timeouts und sauberes Herunterfahren berücksichtigen.

## Code- und Testqualität

- TypeScript ist strikt konfiguriert. Bevorzuge genaue Typen, `unknown` plus Guards und schmale Schnittstellen gegenüber `any` oder Typumgehungen.
- Komponenten und Module klein sowie zuständigkeitsbezogen halten. Keine vorsorglichen Abstraktionsschichten ohne konkreten Bedarf.
- Touch ist ein primäres Eingabemittel: ausreichend große Ziele, sichtbare Zustände und keine Hover-only-Interaktionen. Dashboard-Layout zielt auf 1920 × 1080, muss aber auch kleinere Browserfenster berücksichtigen.
- Dashboardkonfigurationen müssen serverseitig in SQLite gespeichert werden; Browser-Speicher ist nur für die Übernahme älterer Installationen zulässig.
- Neue Logik muss testbar sein. Tests verwenden temporäre Datenverzeichnisse und dürfen keine Benutzerdaten verändern.
- Dokumentation bei Architektur-, Schema-, Konfigurations- oder Betriebsänderungen im selben Änderungssatz aktualisieren.

## Lokale Befehle

- `npm run dev` – Frontend und Backend lokal starten
- `npm test` – automatisierte Tests ausführen
- `npm run typecheck` – TypeScript-Prüfung
- `npm run build` – Produktions-Builds erzeugen

Vor Übergabe alle vier Befehle ausführen, sofern die Änderung nicht ausschließlich Dokumentation betrifft. Generierte Builds und `data/` gehören nicht in Commits.

## Persistente Daten und Updates

- Der Backend-Datenpfad kommt aus `DATA_DIR`; lokal ist `./data` ignoriert, im Pi-Betrieb ist `/var/lib/ha-dash` vorgesehen.
- Entwicklung: Standard `<Repository-Root>/data`; Produktion: `/var/lib/ha-dash`. Relative `DATA_DIR`-Werte werden relativ zum Repository-Root aufgelöst.
- Programmupdates dürfen ausschließlich versionierte Programmdateien aktualisieren. Benutzerdaten, Zugangsdaten, Cache und Einstellungen liegen außerhalb des Update-Ziels und werden weder gelöscht noch durch Repository-Inhalte ersetzt.
- Keine Update-Routine hinzufügen, die `DATA_DIR`, `/var/lib/ha-dash` oder andere Laufzeitdaten rekursiv bereinigt.
- Produktions-Updates werden in eine separate Version gebaut, SQLite und `/etc/ha-dash` werden vor Aktivierung gesichert und `/opt/ha-dash/current` wird atomar umgeschaltet. Healthcheck-Fehler müssen Programmversion und Datenbankbackup zurückrollen.
- Das Update-Repository muss in `owner/repository` konfiguriert sein; der Updatekanal ist ausschließlich `release` oder ein explizit konfigurierter Branch. Keine PR-Refs oder unvalidierten Git-Refs aktualisieren.

## Deployment

- Produktionsbetrieb liefert `apps/web/dist` über denselben Node-HTTP-Port wie API und WebSocket aus. Vite-Devserver sind ausschließlich für Entwicklung.
- Raspberry Pi Zielplattform ist Linux ARM64 / Raspberry Pi OS 64-bit mit Node.js 22.24.0; ARM32 wird nicht unterstützt.
- Backend läuft unter dem unprivilegierten Benutzer `ha-dash`, Programmdaten liegen unter `/opt/ha-dash`, Benutzerdaten unter `/var/lib/ha-dash`.
- npm-Installations-/Build-Skripte aus heruntergeladenen Programmversionen müssen unter `ha-dash-build` ohne Zugriff auf `/var/lib/ha-dash` laufen.
- systemd und Kiosk-Konfigurationen liegen in `deploy/`; Änderungen daran müssen mit `systemd-analyze verify` und passenden Update-/Rollbacktests validiert werden.

## Home-Assistant Read-only-Integration

- HA-Zugangsdaten werden aus `HA_ACCESS_TOKEN`/`HA_TOKEN`, einer geschützten `HA_TOKEN_FILE` oder der über die UI gepflegten Datei `DATA_DIR/connections.json` (Modus `0600`) geladen. Keine HA-Tokens in SQLite, Frontend, API-Antworten oder WebSocket-Nachrichten; die UI darf Tokens nur schreiben, nie lesen.
- Der HA-Client bleibt ein eigenständiges Backendmodul mit Verbindungszustand, Reconnect und geordnetem Shutdown. Keine React-Komponente darf direkt mit HA kommunizieren.
- Zustände werden zentral im In-Memory-Store gehalten. Ein neuer Snapshot ersetzt alle alten Zustände; inkrementelle Events ändern nur ihre Entität.
- `unknown` und `unavailable` bleiben gültige Entitätszustände. `new_state: null` bedeutet Entfernung der Entität.
- Schaltbefehle sind ausschließlich als `ha.call_service` mit Allowlist (`ALLOWED_SERVICES` in `shared/protocol.ts`) erlaubt: ein/aus/umschalten (`light`, `switch`, `input_boolean`, `fan`), Auslösen (`scene`, `script`, `button`, `input_button`), `cover` (auf/zu/stopp), `select`/`input_select` (`select_option`) `number`/`input_number` (`set_value`), `climate` (`set_temperature`, `set_hvac_mode`) und `media_player` (Play/Pause, Titel vor/zurück, lauter/leiser); jeweils nur auf eine einzelne `entity_id`, Optionen/Werte werden serverseitig gegen die Entität geprüft. Das Frontend sendet nie beliebige HA-Dienste; Erweiterungen der Allowlist erfordern Doku- und Testanpassung.
- Serverseitige, ausschließlich lesende HTTP-Abfragen an VictoriaMetrics sind ausdrücklich erlaubt. Dazu gehören Instant- und Range-Queries über die Prometheus-kompatible API.
- VictoriaMetrics-Schreibzugriffe, administrative API-Aufrufe und Änderungen an VictoriaMetrics-Konfiguration oder -Daten sind verboten.
- VictoriaMetrics-Zugangsdaten und URLs bleiben serverseitig. Das Frontend kommuniziert ausschließlich mit dem ha-dash-Backend.
- VictoriaMetrics-Abfragen müssen validiert, zeitlich begrenzt und mit Timeouts sowie Größenlimits versehen werden.
- Die erlaubten VictoriaMetrics-Abfragen müssen dem dokumentierten Integrationsvertrag in `VICTORIAMETRICS.md` entsprechen.
