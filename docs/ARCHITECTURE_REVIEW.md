# Architektur-Review

Datum: 2026-12-21

## Bewertungsschema

- **P0 - Kritisch:** muss vor der ersten produktiven Nutzung oder vor Abhängigkeiten von Benutzerdaten behoben werden.
- **P1 - Hoch:** kann Architektur, Datenintegrität, Sicherheit oder Pi-Betrieb unmittelbar gefährden.
- **P2 - Mittel:** ist vor dem nächsten größeren Funktionsschritt oder für Wartbarkeit erforderlich.
- **P3 - Niedrig:** ist sinnvoll, aber keine Voraussetzung für den Basisbetrieb.

Die folgenden Abschnitte unterscheiden ausdrücklich zwischen **Ist-Problemen** (durch den aktuellen Stand bestätigt) und **Zukunftsrisiken** (noch nicht vollständig implementierte Bereiche).

## Zusammenfassung

Das Repository ist ein sauberes, schlankes Initialgerüst. Frontend und Backend sind in klar getrennten Workspaces, Datenquellen haben eine erste Schnittstellenschicht und SQLite wird außerhalb des Programmbaums konfigurierbar geöffnet. Die wichtigsten Lücken sind jedoch kein UI-/Feature-Defizit, sondern fehlende Produktionsmechanismen:

- Es gibt noch kein Migrationssystem für SQLite.
- Das WebSocket-Protokoll ist nur eine Minimalform und besitzt weder Runtime-Validierung noch belastbare Erweiterungssemantik.
- Der Produktbetrieb auf ARM, insbesondere ARM32, ist nicht bewiesen.
- Die dauerhafte Home-Assistant-Verbindung und die VictoriaMetrics-Abfrage sind noch nicht implementiert.
- Das Frontend ist derzeit nur ein Responsive-Scaffold und noch keine Full-HD-Dashboard-Anwendung.

## Gefundene Ist-Probleme

### P1: Datenverzeichnis hängt vom aktuellen Arbeitsverzeichnis ab

**Problem:** `DATA_DIR` wird standardmäßig mit `resolve(environment.DATA_DIR ?? "data")` aufgelöst. Das ist relativ zum Prozess-Arbeitspfad. `npm run dev:server` startet das Workspace normalerweise mit `apps/server` als Arbeitsverzeichnis, während ein manueller Start aus Repository-Root einen anderen Pfad erwarten könnte. Eine Datenbank kann dadurch je nach Startweg an verschiedenen Orten liegen.

**Auswirkung:** Dashboard-, Credential- und Cache-Daten könnten bei geänderten Startwegen verloren wirken oder versehentlich in einem Programmverzeichnis landen.

**Korrekturvorhaben:** einen absoluten, dokumentierten Standardpfad festlegen und Startwege normalisieren. Für Entwicklung etwa `<repository>/data`, für Produktion `/var/lib/ha-dash`. Ein DB-Startprotokoll soll den aufgelösten absoluten Pfad ausgeben.

### P1: Keine Datenbankmigrationen

**Problem:** Der Code prüft `PRAGMA user_version` und kann ein Schema der Version 1 initialisieren. Es gibt keine Migrationsbibliothek, kein Migration-Verzeichnis, keine Export-/Importlogik für einzelne Upgrades und keine Rollback-/Transaktionsstrategie.

**Auswirkung:** Jede spätere Dashboard- oder Cache-Feldänderung wäre nur durch ad-hoc-`ALTER TABLE`-Logik oder riskante Wiederherstellung möglich. Der bestehende Check verweigert nur neue Schemaversionen, führt aber keine Migration von Version 1 zu Version 2 aus.

**Korrekturvorhaben:** eine kleine interne Migrationstabelle/-sequenz einführen. Jede Migration enthält `up` und optional `down`, läuft in einer SQLite-Transaktion und aktualisiert `PRAGMA user_version` beziehungsweise einen eigenen Migrationsstatus atomar. Seed-, Backup- und Downgrade-Verhalten muss getestet werden.

### P1: WebSocket-Nachrichten werden nicht zur Laufzeit validiert

**Problem:** Die gemeinsamen TypeScript-Typen existieren, werden aber nicht als Runtime-Schema verwendet. Das Backend prüft nur das Feld `type === "system.ping"` und toleriert bei unbekannten Nachrichten stillschweigend alles Weitere. Das Frontend erzwingt ebenfalls kein vollständiges Schema und castet `JSON.parse(...)` direkt auf `ServerMessage`.

**Auswirkung:** Malformed- oder inkompatible Nachrichten werden nicht zuverlässig erkannt; Erweiterungen können nach einem Geräte-/Softwareupdate zwischen Server und Browser inkonsistent bleiben.

**Korrekturvorhaben:** für eingehende und ausgehende Nachrichten kleine Runtime-Guards oder ein kleines JSON-Schema verwenden. Zusätzlich Fehlercode, Nachricht-ID, Sequenznummer, Protokollversion und evtl. Korrelation für Requests/Responses einführen.

### P1: Das aktuelle Browser-WebSocket-Reconnect ist nicht ausreichend zustandsvoll

**Problem:** Das Frontend wiederholt die Verbindung mit Backoff, setzt den Zustand zurück und speichert keine Abonnement-/Synchronisationssequenz. Der Browser erhält beim Wiederverbinden lediglich eine neue `system.hello`-Nachricht.

**Auswirkung:** Ein Wiederaufbau von späteren Home-Assistant-Abonnements oder das sichere Fortsetzen eines Dashboards kann ohne vollständigen Re-Snapshot verlorene Ereignisse oder veraltete Zustände zeigen.

**Korrekturvorhaben:** separates Backend-/Datenquellen-Healthstatusmodell, initiales State-Snapshot plus inkrementelle Events und eine Sequenz-/Resync-Regel verwenden.

### P1: Produktive Bereitstellung und Update-Mechanismus fehlen

**Problem:** Es gibt keinen lokalen Produktions-Webserver für das Frontend, kein systemd-Unit, kein Kiosk-Setup und keinen Update-Timer. Das Deployment ist in der Dokumentation nur ein Plan.

**Auswirkung:** Der Start ist nur als Entwicklerbetrieb technisch belegt. Der zuerst genannte Zielbetrieb auf dem Raspberry Pi ist damit noch nicht reproduzierbar.

**Korrekturvorhaben:** erst einen minimalen systemd-/Kiosk-Betrieb aus einem festen Programmpfad plus `/var/lib/ha-dash` herstellen. Danach einen separaten, atomaren Update-Prozess mit Backup und Rollback hinzufügen.

### P2: Keine Widget-, Layout- oder Dashboard-Nachrichtenstruktur

**Problem:** Das Dashboard-Konzept existiert in der Datenbank nur als JSON-Feld `layout_json` ohne Version, validiertes Widget-Modell oder getrennte Typ-/Konfigurationsdefinition. Das Frontend hat noch kein 24-Spalten-Raster oder Editor.

**Auswirkung:** JSON kann später ungültige Widget-Typen oder Layoutwerte enthalten. Softwareupdates könnten die Speicherung weiter verändern, ohne formalen Upgradepfad.

**Korrekturvorhaben:** das Layout mit einer versionierten Konfigurationsmetadatenstruktur und expliziten Widget-Types/Configs planen. SQLite kann dabei JSON-Text behalten, wenn eine Backend-Validierung und Migration vorhanden ist.

### P2: Cache-Schema behandelt Serien nicht vollständig

**Problem:** `metric_cache` hat keinen ausdrücklichen Datenquellen-/VictoriaMetrics-Identifikator, keine Query-Signatur, keine Versionierung, keine Coverage-/Lückenmetadaten und keine Retention-Klasse. `expires_at_ms` ist eine einheitliche Ablaufzeit pro Sample.

**Auswirkung:** Mehrere zukünftige VictoriaMetrics-Abfragen können denselben seriellen Schlüssel kollidieren oder Cachetreffer liefern, deren Auflösung, Zeitgrenzen oder Query-Varianten nicht eindeutig sind.

**Korrekturvorhaben:** Cache-Key auf Datenquelle, normalisierte Expression, Query-Parameter und Auflösung aufteilen. Zusätzlich Tabellen für Abfrage-/Refreshstatus oder Zeitbereiche (`coverage_start_ms`, `coverage_end_ms`) erwägen.

### P2: Keine Tests für Fehler, Wiederverbindung und Grenzfälle

**Problem:** Es gibt jeweils einen Datenbank- und einen Serverbasis-Test. Keine Tests prüfen Ping/Pong, ungültiges JSON, unbekannte Nachrichten, Ports, Datenbankmigrationen, Shutdown, Reconnect oder Datenquellenfehler.

**Auswirkung:** Die vorhandenen grünen Tests decken nur die Initialisierung und Begrüßung ab.

**Korrekturvorhaben:** gezielte Tests für Protokoll-Guards, Verbindungsabbrüche, Cache-Transaktionen, Migrationen und den Crash-/Shutdownpfad ergänzen.

### P2: Das Frontend enthält keine Full-HD-optimierte Dashboard-Positionierung

**Problem:** Das Scaffold begrenzt den Hauptbereich auf `1120px` und bietet nur Platzhaltertext sowie einen leeren Bereich. Es gibt keine 24-Spalten-Rasterdarstellung, keine Touch-Größenberechnung für 1920 × 1080 und keine Definiertheit für 1920 × 1080 bei unterschiedlichen Browser-Skalierungen.

**Auswirkung:** Die aktuelle Darstellung ist nicht repräsentativ für die spätere Dashboarddichte und kann Touch-, Auflösungs- oder Rasterentscheidungen noch nicht validieren.

**Korrekturvorhaben:** zuerst ein statisches 24-Spalten-Layout mit festen Zeilenhöhen und `1920 × 1080`-Viewport-Test ergänzen; danach Touch-Targets und 1920-Pixel-Positionierung messen.

## Mögliche zukünftige Probleme

### P1: Raspberry Pi 3 ARM32 und Node.js/native Module

**Arm64 ist wahrscheinlicher realistisch als ARM32.** Der Pi 3 kann 64-Bit-Linux ausführen, aber auch klassische 32-Bit-Raspbian-/Raspberry-Pi-OS-Installationen haben eine `armv7l`/`armhf`-Architektur.

Die aktuelle Konfiguration fordert Node.js >=22.12. Für 32-Bit-ARM ist Node.js 22 nur nutzbar, wenn eine kompatible 32-Bit-Build-/Distribution verfügbar ist. Zusätzlich besitzt `better-sqlite3@13.2.0` laut installiertem Paket keine lokale Linux-`armv7`/`armhf`-Prebuild-Datei. Der Code kann somit auf ARM32 ohne Toolchain/C++-Build nicht angenommen werden.

Vite 8 und dessen Rolldown-/esbuild-/LightningCSS-Native-Abhängigkeiten benötigen pro Architektur ein passendes natives Paket. Das aktuelle Entwicklungsumfeld enthält Linux-x64-Binaries und beweist ARM-Kompatibilität nicht. Ein statischer Frontend-Build kann auf einem stärkeren Build-Rechner erfolgen, das Backend wird jedoch direkt auf dem Zielgerät ausgeführt und benötigt dort native Module.

**Empfehlung:** ARM64 als primäres Pi-3-Ziel festlegen, ARM32 offiziell nur unterstützen, wenn ein eigener Cross-/Native-Build, Smoke-Test und Prebuild-Prozess etabliert sind. Beide Architektur-/OS-/Node-Versionen in einer Matrix dokumentieren.

### P1: better-sqlite3 und native Installation auf dem Pi

Mögliche Risiken:

- Fehlende Linux-ARM32-Prebuilds führen zu einem lokalen N-API-Kompilierungsprozess.
- Node-Major-, libc-, OS- oder ABI-Updates können das native Modul unbrauchbar machen.
- Fehlendes `python3`, `make`, `g++`, passende Headers oder Speicher können den ersten Installations-/Update-Lauf abbrechen.
- Native Build-/Prebuild-Dateien werden bei Node- oder Architekturwechsel nicht automatisch mit aktualisiert.
- WAL-Dateien auf einer SD-Karte erhöhen Schreibaufwand und können bei Stromausfall oder hoher Cache-Last korruptions-/wear-bezogen problematisch werden.
- Keine Backup-/SQLite-Checkpoint-Sicherung ist vorgesehen.

**Empfehlung:** native Pakete in einem Architektur-Installationsjob vorab bauen/testen, Paket-ABI in der Deployment-Matrix erfassen, Node-Version und better-sqlite3 gemeinsam pinnen. WAL- und Datenbankdateien regelmäßig konsistent sichern und einen Restore-Test durchführen.

### P1: Hardwarebegrenzung Raspberry Pi 3

Ein Pi 3 hat begrenzte CPU-, RAM- und SD-Karten-Ressourcen. Node.js 22, Chromium mit Vite-Entwicklungslauf, native Module, Home-Assistant-Reconnect, Cache-Befüllung und später ECharts können gemeinsam zu Memory Pressure führen.

**Empfehlung:** Produktion mit Node ohne Watch-Mode, statischen Assets, Chromium-Kiosk und begrenztem Daten-/Refresh-Volumen betreiben. ECharts als modulare Core-Ausgabe, Daten-Downsampling und Batch-Datenupdates verwenden. Speicher-/CPU-/SD-Kartenschwellwerte vor Go-live messen.

### P1: Dauerhafte Home-Assistant-Verbindung

Das geplante HA-Modell ist grundsätzlich geeignet: Das Backend als einziger Owner einer dauerhaften Verbindungen trennt Credentials und Browser sauber. Die bisherige Schnittstelle enthält jedoch keinen Verbindungszustand, kein Initial-Snapshot-/Resync-Konzept, keine Versionierung, keine Heartbeat-/Pong-Policy und keine typisierten Fehler.

Eine spätere Implementierung braucht mindestens:

- eine explizite State Machine (`disconnected`, `authenticating`, `connected`, `resyncing`);
- Authentifizierung, Protokoll-/Server-Feature-Erkennung;
- Heartbeat/Pong und Connect-/Receive-/Response-Timeout;
- Exponential-Backoff mit Deckel und Jitter;
- Abort-/Reconnect-/Re-subscribe-Hierarchie;
- Initiale Entitätsliste als Snapshot und Event-Stream mit Sequenz oder Reconciliation;
- `unknown`/`unavailable` getrennt behandeln;
- Request-ID für Dienstaufrufe und deren Zeitlimit;
- Subscription-Model oder effektive Abonnementgruppen.

Ohne diese Struktur würde ein einfacher HA-WS-Wrapper bei Netzwerkproblemen oder Multi-Client-Zuständen wahrscheinlich doppelte Ereignisse, veraltete Entitäten oder Hänger erzeugen.

### P1: VictoriaMetrics-Integration

Die Flat-`MetricPoint[]`-Schnittstelle kann für eine einzelne Serie ohne größere Veränderung funktionieren, ist aber für mehrere Expressions/Labels nicht ausreichend dimensioniert. VictoriaMetrics-Abfragefehler, Lücken, Aliase und Downsampling sind weder typisiert noch im Cache modelliert.

**Empfehlung:** ein typisiertes VM-Resultmodel mit Serie (`labels`, `metricName`, `sourceId`), Datenpunkte und Query-Coverage einführen. Cache und Eventtyp auf diese Mehrserienstruktur vorbereiten. Abfragegröße begrenzen und keinen kompletten `MetricPoint[]`-Rahmen als ungesichertes JSON durch alle Schichten verwenden.

### P1: Zugangsdaten

Es sind aktuell keine Zugangsdaten implementiert oder gespeichert. `app_settings` bietet jedoch Platz für eine spätere unsichere Ablage. Nur Dateirechte sind kein Ersatz für eine klare Secret-Speicherung. Eine einzelne JSON-Datei oder SQLite-Eintrag muss Secret-Rotation, Berechtigungen und Backups berücksichtigen.

**Empfehlung:** HA-URL/Port, Benutzerkonfiguration und Secret getrennt halten. Token in einer nur für den Dienst lesbaren Datei oder einem geeigneten lokalen Secret-Mechanismus speichern. Niemals Token in `app_settings`, WebSocket-Nachrichten, Frontend, Logs oder Git aufnehmen.

### P2: Produktions-WebSocket-Sicherheit

Der Server bindet auf `0.0.0.0`; die WebSocket-/HTTP-Schnittstelle hat keine Authentifizierung, keine Größenbegrenzung, kein Rate-Limit und kein Ping-Timeout. Das lokale Heimnetz ist das vorgesehene Vertrauensmodell, aber Dienstaufrufe werden später sensible Aktionen ermöglichen.

**Empfehlung:** vor Exponierung außerhalb des vertrauenswürdigen LAN eine lokalisierte Authentisierung, Verbindungs-/Nachrichtenlimits und eine Transportabsicherung festlegen. Der Browser darf keine HA-Credentials erhalten.

## Konkrete Verbesserungsvorschläge

1. **Zuerst Daten- und Startpfade vereinheitlichen:** feste absolute Pfade für Entwicklung und Produktion, Boot-/Startintegration und sichtbare Datenbankpfadausgabe.
2. **Migrationsrahmen implementieren:** Versionierung, atomare Upgrades, Seed-/Rollbacktest und Migration-Dokumentation.
3. **WebSocket-Protokoll stabilisieren:** Runtime-Validation, Request-ID, Sequenznummern, Resync, Error-Nachricht, Payloadbegrenzung und Heartbeat.
4. **HA-Verbindung als eigenständige State-Machine implementieren:** Verbindungslebenszyklus, Snapshot, Reconciliation, Reconnect/Jitter, Dienst-Request-Timeout.
5. **VictoriaMetrics-Contract ausbauen:** Mehrserien-/Label-Modell, Query-Coverage, Downsampling und Cache-Key.
6. **ARM-Buildmatrix verifizieren:** ARM64- und ARM32-Binary-/Native-Paket-Test, Node-ABI-Dokumentation und Pi-3-Smoke-Test.
7. **Produktionsbetrieb ergänzen:** statisches Frontend-Serving, systemd-Unit, unprivilegierten Dienst, Kiosk und Datenpfad.
8. **Dashboard-Schema versionieren:** `layout_json` durch explizites, validiertes und migrierbares Widget-/Layout-Modell ergänzen.
9. **Touch-/1920 × 1080-E2E-Test hinzufügen:** Navigationsziele, Raster, Scrollfreiheit, Dichte, Render- und Memory-Check.
10. **Updates erst nach Datenpfad-Freeze implementieren:** atomarer Programmwechsel, Backup-/Rollback, kein Zugriff auf `/var/lib/ha-dash` aus dem Updateprozess.

## Bewertung der Trennung

**Frontend/Backend:** Die Trennung ist im gerüsthaften Stand sauber. React importiert keine Backend-/HA-Interna und hält nur den gemeinsamen Protocol-Typ. Das Backend besitzt noch keine externen Integrationen. Eine spätere Business-/HA-Logik sollte in Backend-Diensten statt in HTTP-/WebSocket-Callbacks liegen.

**Datenquellen:** Die Schnittstellen sind klein und modular. Sie sind für eine erste HA-/VictoriaMetrics-Abstraktion geeignet, müssen für echte Integrationen aber um Lifecycle-, Health-, Error- und Resultdetails erweitert werden.

**SQLite:** Der Datenbankzugriff ist backendseitig und separat von Programmdateien konzipiert. Der zentrale Persistenzpunkt ist verständlich, aber Migrationen fehlen.

**Raspberry Pi:** Die Architektur enthält keine prinzipielle Unmöglichkeit für ARM64 oder 32-Bit-Systeme. Die native- und ARM32-Reife ist jedoch für das konkrete Pi-3-Ziel nicht bewiesen.

**VictoriaMetrics:** Die geplante Backend-Client-/Cache-Integration erfordert keine grundlegende Umstrukturierung. Das Datenmodell sollte vor der ersten Implementierung für Mehrserien erweitert werden.

**Full-HD-Touch:** Das Projekt ist technisch auf 1920 × 1080 erweiterbar, der aktuelle Stand ist aber kein belastbarer Touch-Dashboard-Nachweis.

## Priorisierung nach Kritikalität

| Priorität | Befund | Status |
| --- | --- | --- |
| P0 | Noch keine produktiven Secrets, kein Docker-/Pi-/HA-/VM-Laufbetrieb | Aktuell nicht produktiv eingesetzt, kein sofortiges Datenverlust-/Sicherheitsrisiko |
| P1 | Relativer `DATA_DIR` kann Datenpfade je nach Startweg verändern | Ist-Problem |
| P1 | Kein SQLite-Migrationssystem | Ist-Problem |
| P1 | Kein Runtime-Schema für WebSocket-Nachrichten | Ist-Problem |
| P1 | Kein vollständiges Reconnect-/Resync-Protokoll | Ist-Problem + künftiges Integrationsrisiko |
| P1 | Kein bewiesener ARM64-/ARM32-Betrieb und native better-sqlite3-Abdeckung | Zukunftsrisiko |
| P1 | Home-Assistant-/VictoriaMetrics-Status und Lifecycle nicht implementiert | Erwarteter Funktionsmangel |
| P2 | Dashboard-JSON und Cache-Schema nicht ausreichend validiert/versioniert | Ist- und Zukunftsproblem |
| P2 | Produktive Deployment-/Update-/Kiosk-Schicht fehlt | Ist-Problem |
| P2 | Frontend ohne echtes 24-Spalten-/Full-HD-Layout | Ist-Problem im aktuellen Scaffold |
| P2 | Produktions-WebSocket nicht abgesichert oder begrenzt | Zukunftsrisiko |
| P3 | Weitere Abhängigkeiten sind derzeit nicht unnötig | Aktueller Befund |

## Unnötige Abhängigkeiten und Komplexität

Aktuell gibt es keine erkennbare unnötige Produktabhängigkeit:

- `react` und `react-dom` bilden das Frontend.
- `ws` ist klein und passend für das Backend.
- `better-sqlite3` ist für lokale transaktionale SQLite-Nutzung nachvollziehbar.
- `tsx` wird nur für Entwicklung/Tests verwendet.
- Vite und TypeScript sind für die geforderten Workspaces erforderlich.

Die zusätzliche `scripts/dev.mjs`-Skriptlogik ist für den Basisstand angemessen. Eine spätere Docker-/Webserver-/Framework-Abhängigkeit sollte erst bei konkretem Bedarf eingeführt werden. Die Datenquellenverträge sind nicht übermäßig abstrahierend.

## Empfehlungen für die nächsten Entwicklungsschritte

1. Keine neuen Widgets oder Diagramme implementieren, bevor die Datenpfad-, Migrations- und Protocol-Basis geprüft wurde.
2. Absolute Datenpfade und einen ersten realen Migrationsablauf einführen.
3. Das gemeinsame WebSocket-Protokoll um Runtime-Validation, Fehler-/Request-/Sequenzsemantik und Payloadlimits erweitern.
4. Einen isolierten, testbaren Home-Assistant-Client als State-Machine mit Fake-Server implementieren.
5. VictoriaMetrics-Mehrserien-/Cache-Verträge vor der ersten Range-Query festlegen.
6. Eine ARM64-/ARM32-Buildmatrix auf echter Pi-3-Hardware inklusive better-sqlite3-Installations- und Restore-Test erstellen.
7. Danach das minimale systemd-/Kiosk-/Produktionsauslieferungsmodell implementieren.
8. Erst anschließend Dashboard-Schema, 24-Spalten-Raster und Widget-Registry integrieren.

## Prüfungshinweis

Der Review ändert keine Implementierung. Die in dieser Datei genannten Zustände beruhen auf dem aktuell vorhandenen Repositorybestand. Noch geplante Funktionen sind daher ausdrücklich als Empfehlungen oder Zukunftsrisiken behandelt, nicht als bereits implementiert.

## Korrekturstand nach Entwicklungsauftrag 2

- **Behoben:** Datenpfadauflösung ist zentral, für Entwicklung standardmäßig am Repository-Root und in Produktion standardmäßig unter `/var/lib/ha-dash`.
- **Behoben:** SQLite besitzt separate nummerierte SQL-Migrationen, Transaktionen, Prüfsummen, Schemaversion und Downgrade-Abbruch. Neuinstallation und Upgrade sind getestet.
- **Behoben:** das gemeinsame WebSocket-Protokoll verwendet Zod-Schemas, abgeleitete Typen, Protokoll-/Request-/Sequenzinformationen, Fehlercodes, 64-KiB-Begrenzung und Snapshot-/Resync-Basisnachrichten.
- **Behoben:** der Zielplattform-Standard ist Linux ARM64; ARM32 wird nicht unterstützt und native Abhängigkeiten sind in der Deployment-Dokumentation erfasst.
- **Noch offen:** Produktives Systemd/Kiosk/Update-Deployment.
- **Noch offen:** echte Home-Assistant-WebSocket-Integration und HA-Reconnect-State-Machine.
- **Noch offen:** echte VictoriaMetrics-Abfrage und Mehrserien-Cache-Implementierung.
- **Noch offen:** Dashboard-Editor, 24-Spalten-Raster, Widget-Registry und Full-HD-Touchvalidierung.
- **Noch offen:** Produktionsauthentifizierung und Transportabsicherung für spätere Dienstaufrufe.

## Korrekturstand nach Home-Assistant-Phase-1

- **Behoben:** Der offizielle HA-WebSocket-Client authentifiziert, lädt einen vollständigen Zustandssnapshot, abonniert `state_changed` und verwaltet Reconnect/Shutdown.
- **Behoben:** Ein zentraler In-Memory-StateStore ersetzt bei Reconnect den alten Bestand und verarbeitet inkrementelle Änderungen. `unknown`, `unavailable`, Löschung und fehlende Entitäten werden getrennt behandelt.
- **Behoben:** Zod-Protokolle erweitern das Dashboard um HA-Status, Snapshot und State-Change-Nachrichten. Mehrere Dashboard-Clients erhalten dieselben Broadcasts.
- **Behoben:** HA-Credentials werden nur aus Environment oder geschützter Datei geladen und nicht in SQLite oder Dashboard-Nachrichten übernommen.
- **Behoben:** Mock-WebSocket-Tests prüfen Authentifizierung, ungültige Tokens, Snapshot/Change, Reconnect, Multi-Client und Shutdown ohne echte HA-Instanz.
- **Noch offen:** HA-Dienstaufrufe bleiben absichtlich nicht implementiert.
- **Noch offen:** VictoriaMetrics-Integration und Dashboard-Widgets/-Editor bleiben außerhalb dieses Auftrags.

## Deployment-Korrekturstand nach Entwicklungsauftrag 3

- **Behoben:** der Node-Server liefert im Produktionsbetrieb `apps/web/dist`, API und WebSocket auf demselben Port aus; Vite bleibt Entwicklungsserver.
- **Behoben:** systemd-Service, ARM64-Installationsskript, Desktop-Autostart für Chromium-Kiosk und Update-Timer sind vorhanden.
- **Behoben:** Updates werden in separaten Versionsverzeichnissen gebaut, SQLite und `/etc/ha-dash` werden gesichert und der aktive Symlink wird atomar geschaltet. Ein fehlgeschlagener Healthcheck löst Version-/Datenbank-Rollback aus.
- **Noch offen:** Deployment und Native-Builds müssen auf echter Raspberry Pi 3 ARM64-Hardware getestet werden.
- **Noch offen:** systemd- und Netzwerkzugriff haben noch keine Anwendungsauthentifizierung oder TLS; nur im vertrauenswürdigen LAN betreiben.
