# VictoriaMetrics-Integration

## Ziel und aktueller Status

VictoriaMetrics liefert historische Messwerte für das Dashboard. Serverseitige, ausschließlich lesende Abfragen sind gemäß `AGENTS.md` ausdrücklich erlaubt.

**Implementierungsstatus:** Der Backend-HTTP-Client, der SQLite-Abfragecache,
das WebSocket-Protokoll und ein erstes ECharts-Verlaufswidget sind implementiert.

## Erlaubter Funktionsumfang

Die Integration darf ausschließlich lesende Abfragen über die Prometheus-kompatible HTTP-API ausführen.

Erlaubt:
- Instant Queries (`query`)
- Range Queries (`query_range`)
- Metriknamen, Labelnamen und Labelwerte (`label/__name__/values`, `labels`,
  `label/{name}/values`) sowie Serien (`series`)
- Abruf historischer Zeitreihen
- Serverseitige Cache-Befüllung
- Validierung und Normalisierung zurückgelieferter Messwerte

Nicht erlaubt:
- Schreibzugriffe auf VictoriaMetrics
- Administrative API-Aufrufe
- Änderungen an Konfiguration, Retention oder Datenbestand
- Direkte VictoriaMetrics-Verbindungen aus dem Frontend
- Beliebige, ungeprüfte HTTP-Requests durch Browser oder API-Aufrufer

## Verbindung und Konfiguration

Der HTTP-Client wird ausschließlich im Backend implementiert.

Die Konfiguration erfolgt ausschließlich serverseitig: über den Dialog **Verbindungen** (gespeichert in `DATA_DIR/connections.json`, `0600`, überschreibt die Umgebung) oder über Umgebungsvariablen.
Ohne `VM_URL` ist die Integration deaktiviert. `VM_URL` muss eine HTTP(S)-Basis-URL
ohne Zugangsdaten, Query oder Fragment sein. Optional wird `VM_BEARER_TOKEN`
als Bearer-Token gesendet; Zugangsdaten gehören nur in eine geschützte
Serverumgebung, nicht in Beispielkonfigurationen.

| Variable | Standard | Bedeutung |
| --- | ---: | --- |
| `VM_TIMEOUT_MS` | 10000 | Timeout einschließlich Antwortübertragung |
| `VM_MAX_CONCURRENT` | 4 | maximale gleichzeitige HTTP-Anfragen; weitere erhalten `VM_BUSY` |
| `VM_MAX_RANGE_MS` | 2678400000 | maximaler Zeitraum für Range und Erkundung |
| `VM_MIN_STEP_SECONDS` | 1 | kleinste Range-Schrittweite |
| `VM_MAX_SAMPLES` | 10000 | maximale Punkte pro Antwort |
| `VM_MAX_SERIES` | 1000 | maximale Serien pro Antwort |
| `VM_MAX_RESPONSE_BYTES` | 1048576 | maximale HTTP-Antwortgröße und zusammengeführte Range-Größe |
| `VM_CACHE_TTL_MS` | 60000 | TTL von Range-Ergebnissen |
| `VM_INSTANT_CACHE_TTL_MS` | 60000 | TTL von Instant-Ergebnissen |
| `VM_CACHE_MAX_BYTES` | 33554432 | begrenztes logisches Cache-Budget |

Zugangsdaten dürfen niemals in Frontend-Konfigurationen, WebSocket-Nachrichten, SQLite oder Logs gelangen.

Die Anwendung muss auch bei nicht erreichbarem VictoriaMetrics ohne Absturz weiterlaufen.

## Abfragevalidierung und Sicherheit

Alle Abfrageparameter werden vor dem HTTP-Aufruf validiert.

Insbesondere:
- PromQL-Ausdrücke werden auf Länge, nichtleeren Inhalt und unzulässige
  Steuerzeichen geprüft und ansonsten unverändert übergeben. Dies ist keine
  semantische Prüfung auf Abfragekosten; VictoriaMetrics sollte zusätzlich
  eigene serverseitige Ressourcenlimits einsetzen.
- Zeitstempel müssen gültig sein.
- Startzeit muss vor Endzeit liegen.
- Abfragezeiträume und Schrittweiten müssen begrenzt sein.
- Antwortgrößen und Anzahl der Zeitreihen müssen begrenzt sein.
- HTTP-Timeouts und Fehlerbehandlung sind verpflichtend.
- Weiterleitungen auf andere Hosts werden nicht ungeprüft verfolgt.

Die Implementierung darf ausschließlich die oben genannten Lese-Endpunkte verwenden.
Weiterleitungen werden vollständig abgelehnt.

## Geplante Schnittstelle und Ablauf

Der Backend-HTTP-Client verwendet die Prometheus-kompatible Query-API.

Für historische Zeitreihen wird `query_range` verwendet.

`MetricsDataSource.queryRange()` nimmt entgegen:
- Query-Ausdruck
- Startzeit
- Endzeit
- Schrittweite

Die Antwort wird validiert. Jede Serie enthält alle Labels und Punkte mit
Epoch-Millisekunden; Prometheus-Werte bleiben Zeichenketten, sodass auch `NaN`
und `+Inf` erhalten bleiben.

Das Frontend fragt ausschließlich das ha-dash-Backend an.

## Cache- und Retentionskonzept

Migration 003 ergänzt `metric_query_cache`, ohne die bisherige `metric_cache`-Tabelle
oder Benutzerdaten zu verändern. Cache-Schlüssel umfassen einen Hash der Datenquelle
und Authentifizierung sowie Operation, unveränderte Query, Zeitraum und Auflösung.
Cache-Einträge enthalten vollständige Antworten einschließlich Labels und Coverage.
Range-Anfragen verwenden kompatible frische Bereiche und laden Lücken auf demselben
Zeitraster nach; Samples werden anhand von Labels und Zeitstempeln dedupliziert.
Bei Ausfall kann ein exakter abgelaufener Treffer als `stale` zurückgegeben werden,
solange er noch nicht bereinigt wurde. Ein partieller veralteter Treffer wird nicht
als vollständige Antwort ausgegeben.

Abgelaufene Einträge bleiben höchstens bis zur nächsten Bereinigung nach einer
zusätzlichen Karenz von `max(VM_CACHE_TTL_MS, VM_INSTANT_CACHE_TTL_MS)` nutzbar;
pro Anfrage werden bis zu 256 solche Einträge entfernt. Beim Schreiben werden
älteste Einträge transaktional verdrängt. Das Größenlimit berücksichtigt Antwort,
Query und einen Metadatenzuschlag, nicht den SQLite-Datei-Overhead; die physische
Datei schrumpft nach Löschungen nicht automatisch.

## WebSocket-Vertrag

`metrics.request` trägt `requestId` und `query.operation`: `instant`, `range`,
`metric_names`, `labels`, `label_values` oder `series`. Zeiten sind Epoch-Millisekunden;
Range-Abfragen benötigen `expression`, `startMs`, `endMs` und `stepSeconds`,
Instant-Abfragen `expression` und `timeMs`. Erkundung benötigt `startMs` und
`endMs`; `label_values` zusätzlich `label`, `series` zusätzlich `match`.
`metrics.result` liefert dieselbe Request-ID und entweder Serien, Strings oder
Label-Sets. `cached` und `stale` kennzeichnen Cache-Ergebnisse.
`metrics.cancel` verwendet eine eigene Request-ID und `targetRequestId`; nur
Anfragen derselben Verbindung können abgebrochen werden. Ein Verbindungsabbruch
bricht deren laufende Anfragen ab. Fehler kommen als `system.error` mit Request-ID
und `VM_*`-Code. `metrics.status` meldet `disabled`, `connecting`, `connected`
oder `error`. Ein Hintergrund-Read-only-Check wiederholt Verbindungsversuche
mit Backoff. Jede Verbindung erhält ihre eigenen Sequenznummern.

## Diagramm-Frontend

Das Verlaufswidget verwendet Apache ECharts Core mit LineChart, Grid, Tooltip und
Canvas-Renderer. Der Chart-Code wird erst bei vorhandenen Messdaten geladen.
Diagramme werden im Dialog **Dashboard konfigurieren** ohne PromQL zusammengestellt:
optionale Einheit, Messwert, Entitäten und Zusammenfassung (Mittelwert, Minimum,
Maximum, Summe) sowie „Zuwachs pro Stunde“ für Zählerwerte (`increase(…[1h])`). Darstellung: Linien, Fläche oder Balken. Die Auswahl wird als `builder` im Widget gespeichert und daraus der
Ausdruck erzeugt (`shared/chart-builder.ts`); Messwerte und Entitäten stammen aus den
Erkundungsabfragen `metric_names` und `series` (nur `homeassistant_*`-Metriken). Die
Einheit wird aus dem Metriknamen-Suffix des HA-Prometheus-Exporters abgeleitet
(z. B. `_celsius`). Unter **Erweitert** lässt sich PromQL direkt bearbeiten; das
verwirft die Builder-Auswahl. Keine Zugangsdaten eingeben. Die Zeiträume 1 Stunde,
6 Stunden, 24 Stunden und 7 Tage werden über `metrics.request` abgefragt.
Mehrere Serien und ihre Labels werden dargestellt; nicht numerische Werte
bleiben Lücken. Bei Zeitraumwechsel oder Verlassen wird eine laufende Abfrage
abgebrochen. Eine Aktualisierung erfolgt nur auf Anforderung, nicht durch einen
automatischen Browser-Timer. Ein `stale`-Cachetreffer ist sichtbar gekennzeichnet.

Backend-Grenzen für Zeitraum, Auflösung und Antwortgröße bleiben maßgeblich.
Es gibt noch kein Downsampling; Pi-Leistung und Touchbedienung sind auf
Zielhardware zu prüfen.

## Offene Punkte

- Ein frei gestaltbarer Dashboard-Editor und weitere Widgettypen fehlen.
- Für partielle veraltete Cache-Abdeckung gibt es keinen Offline-Merge.
- Das logische Cache-Limit begrenzt nicht die physische SQLite-Dateigröße.