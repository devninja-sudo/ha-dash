# SQLite-Datenbank

## Standort und Zugriff

Der Server öffnet den aufgelösten absoluten Pfad `${DATA_DIR}/ha-dash.sqlite`. Ohne `DATA_DIR` ist der Entwicklungspfad `<Repository-Root>/data/ha-dash.sqlite` und der Produktionspfad `/var/lib/ha-dash/ha-dash.sqlite`. `NODE_ENV=production` oder `HA_DASH_MODE=production` aktiviert den Produktionsmodus. Relative `DATA_DIR`-Werte werden relativ zum Repository-Root aufgelöst. Beim Start wird der absolute Datenbankpfad protokolliert. `data/` ist durch `.gitignore` ausgeschlossen. Beim Start werden Verzeichnisrechte auf `0700` angelegt und die Datenbankdatei auf `0600` gesetzt. SQLite verwendet WAL, `synchronous=NORMAL`, Foreign Keys und eine Wartezeit von fünf Sekunden.

Das Schema wird durch nummerierte SQL-Dateien in `apps/server/migrations/` erstellt und aktualisiert. Jede Migration läuft in einer SQLite-Transaktion, wird in `schema_migrations` mit Versionsnummer, Dateiname und SHA-256-Prüfsumme protokolliert und setzt `PRAGMA user_version` auf dieselbe Version. Bereits ausgeführte Migrationen werden anhand von Tabelle und Prüfsumme erkannt. Eine höhere Datenbank-/Migration-Version als vom Programm unterstützt führt zu einem sichtbaren, nicht destruktiven Downgrade-Abbruch.

Für ältere Datenbanken mit `user_version = 1`, aber noch ohne `schema_migrations`, markiert der Startablauf die initiale Migration als bereits ausgeführt und führt anschließend nur fehlende spätere Migrationen aus.

## Schema Version 1

### `dashboards`

| Spalte | Typ | Bedeutung |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | stabile Dashboard-ID |
| `name` | `TEXT NOT NULL` | sichtbarer Name |
| `layout_json` | `TEXT NOT NULL`, Standard `[]` | versionierte Widgetkonfiguration als JSON |
| `created_at`, `updated_at` | `TEXT NOT NULL` | SQLite-Zeitstempel |

Die UI speichert jedes Dashboard in einer eigenen Zeile; das Standarddashboard
hat die ID `default` und kann nicht gelöscht werden.
Lesen und Schreiben laufen über validierte WebSocket-Nachrichten; das gemeinsame
Zod-Schema liegt in `shared/dashboard.ts`. Das Datenbankschema bleibt dabei
unabhängig von der Anwendungskonfigurationsversion (`version: 2`). Widgets
können optionale ganzzahlige `layout`-Koordinaten `x`, `y`, `w`, `h` im
24×16-Raster enthalten. Alte Konfigurationen ohne diese Felder bleiben gültig
und werden erst beim expliziten Speichern ergänzt; eine Datenbankmigration ist
nicht erforderlich. Grenzen und Überschneidungen werden beim Speichern validiert.
Speichern und Löschen prüfen transaktional eine Revision aus Name und Inhalt;
veraltete Bearbeitungen werden abgelehnt statt andere Änderungen zu überschreiben.
Gelöscht wird ausschließlich nach expliziter Bestätigung in der Oberfläche.

### `app_settings`

| Spalte | Typ | Bedeutung |
| --- | --- | --- |
| `key` | `TEXT PRIMARY KEY` | Einstellungsschlüssel |
| `value_json` | `TEXT NOT NULL` | JSON-Wert |
| `updated_at` | `TEXT NOT NULL` | SQLite-Zeitstempel |

Zugangsdaten sollen nicht unverschlüsselt als generische Einstellung gespeichert werden. Die spätere Credential-Ablage ist gesondert zu entwerfen.

### `metric_cache`

| Spalte | Typ | Bedeutung |
| --- | --- | --- |
| `series_key` | `TEXT NOT NULL` | stabiler Schlüssel für Abfrage/Serie |
| `resolution_seconds` | `INTEGER NOT NULL` | Cache-Auflösung, muss positiv sein |
| `timestamp_ms` | `INTEGER NOT NULL` | UTC-Epoch-Millisekunden des Samples |
| `value` | `REAL NOT NULL` | numerischer Messwert |
| `expires_at_ms` | `INTEGER NOT NULL` | Ablaufzeit zur Retention-Bereinigung |

Primärschlüssel: `(series_key, resolution_seconds, timestamp_ms)`. Diese ursprüngliche Tabelle bleibt unverändert und wird von der VictoriaMetrics-Integration nicht verwendet.

## Schema Version 3: `metric_query_cache`

Migration 003 ergänzt einen persistenten Abfragecache mit Quellhash, Operation,
Query, Zeitraum, Auflösung, vollständiger JSON-Antwort einschließlich Labels,
Größe und Ablaufzeit. Der eindeutige Schlüssel berücksichtigt alle diese
Abfrageparameter. Ein Coverage-Index erlaubt das Nachladen fehlender Zeitbereiche.
TTL-Bereinigung und größenbasierte Verdrängung entfernen nur Cache-Daten.
Das logische Budget begrenzt nicht die physische SQLite-Dateigröße. Konfiguration
und Details stehen in [VictoriaMetrics](VICTORIAMETRICS.md).

## Datenschutz und Backups

Die Datenbankdatei sowie SQLite-WAL-/SHM-Dateien sind Laufzeitdaten und dürfen nie committet oder durch Softwareupdates ersetzt werden. Vor Migrationen empfiehlt sich eine SQLite-konsistente Sicherung. Anwendungen sollen Schemaänderungen transaktional ausführen und Nutzerdaten niemals implizit zurücksetzen.
