# Home-Assistant-Integration: Read-only Phase 1

## Ziel und aktueller Status

Home Assistant ist die primäre Read-only-Datenquelle. Das Backend-Modul `apps/server/src/home-assistant/client.ts` nutzt die offizielle Home-Assistant-WebSocket-API. `apps/server/src/home-assistant/state-store.ts` hält die aktuellen Zustände im Arbeitsspeicher. Das Frontend erhält Daten ausschließlich über das ha-dash-Backend.

Diese Phase implementiert nur Lesen und Live-Verteilung von Entitätszuständen. Einzige Ausnahme sind Befehle (`ha.call_service`) aus einer festen Allowlist: `light`/`switch`/`input_boolean`/`fan` (`turn_on`, `turn_off`, `toggle`), `scene`/`script` (`turn_on`), `button`/`input_button` (`press`), `cover` (`open_cover`, `close_cover`, `stop_cover`), `select`/`input_select` (`select_option`, nur Optionen der Entität) und `number`/`input_number` (`set_value`, innerhalb min/max; im Dashboard per −/+ um `step`). `climate` (`set_temperature` innerhalb `min_temp`/`max_temp`, `set_hvac_mode` nur aus `hvac_modes`) und `media_player` (`media_play_pause`, `media_previous_track`, `media_next_track`, `volume_up`, `volume_down`). Alles andere wird abgelehnt. Der HA-Token muss das Schalten erlauben (Standard bei Langzeit-Zugriffstoken). Im Dashboard sind passende Karten im Anzeigemodus antippbar.

Für den Raumfilter der Entitätssuche liest das Backend ausschließlich lesend `config/area_registry/list`, `config/device_registry/list` und `config/entity_registry/list` (Ergebnis 5 Minuten gecacht; Frontend-Nachricht `ha.areas.request` → `ha.areas` mit Entitäts-ID → Raumname). Liefert HA die Registries nicht (z. B. Token ohne Admin-Rechte), bleibt die Antwort leer und das Frontend blendet den Raumfilter aus; die Suche funktioniert weiterhin.

## Verbindung

Nach dem Öffnen der WebSocket-Verbindung:

1. Der Client erwartet `auth_required`.
2. Er sendet `{"type":"auth","access_token":"..."}` serverseitig.
3. `auth_ok` führt zu `get_states`.
4. Der vollständige Ergebnisdatensatz ersetzt den alten Zustandsspeicher.
5. Danach wird `subscribe_events` mit `event_type=state_changed` ausgeführt.
6. Bei einer Wiederverbindung wird der In-Memory-Bestand zuerst geleert und anschließend ein neuer vollständiger Snapshot geladen.

Der Client unterscheidet Verbindungs- und Timeoutfehler von `auth_invalid`. Ungültige Zugangsdaten führen zu `auth_error` ohne Endlos-Reconnect. Andere Fehler verwenden exponentiellen Backoff mit Jitter und einen optionalen Gesamtversuchsgrenzwert.

Beim Empfang eines Close/Shutdown-Signals werden Reconnect-Timer, Heartbeat und Socket geordnet geschlossen. Alte Sockets können keine späteren Nachrichten in den neuen Reconnect-Zustand einspeisen.

## Zustandsmodell

Jede Entität wird normalisiert als:

```text
entityId
state
attributes
lastChanged
lastUpdated
contextId
```

Der zentrale Store ersetzt bei jedem erfolgreichen Snapshot den gesamten Bestand. `state_changed` aktualisiert nur die betroffene Entität. Wenn `new_state` fehlt, wird die Entität entfernt. `unknown` und `unavailable` bleiben echte Zustandsnamen; sie werden nicht als fehlende Entität behandelt. Eine fehlende Entität liefert `undefined` beziehungsweise wird in Dashboard-Snapshots nicht enthalten.

## Dashboard-Schnittstelle

Das bestehende Dashboard-WebSocket-Protokoll wurde um folgende Zod-typisierte Servernachrichten erweitert:

- `ha.status`: Verbindungsstatus des HA-Clients
- `ha.snapshot`: vollständiger Entitätsbestand mit Snapshot-ID und Cursor
- `ha.state_changed`: inkrementelle Änderung einer Entität

Ein neuer Dashboard-Client erhält sofort einen HA-Status und einen aktuellen Snapshot. Mehrere Browser-Clients werden über denselben Backend-StateStore bedient. Jede Servernachricht erhält eine Sequenznummer. `system.snapshot.request` kann einen vollständigen HA-Snapshot für einen konkreten Request-ID angefordert werden. Die Frontend-Implementierung stellt keine direkte HA-Verbindung her.

Das Dashboard-Protokoll bleibt auf Version 1. Neue Typen werden über dieselben Zod-Schemas validiert.

Das Touch-Frontend zeigt ausgewählte Entitäten und Energie-Leistungssensoren
aus diesem Snapshot und den State-Change-Ereignissen. Die Zuordnung erfolgt
browserlokal über **Dashboard einrichten**. Bei unterbrochener HA-Verbindung
werden alte Messwerte nicht als aktuell angezeigt. Außer den oben genannten
Schaltbefehlen werden keine HA-Dienste aufgerufen.

## Serverkonfiguration

Die Verbindung kann im Dashboard unter **Verbindungen** eingetragen werden; sie wird in `DATA_DIR/connections.json` (`0600`) gespeichert, vom API nie zurückgegeben und überschreibt die Umgebungsvariablen. Die Variablen bleiben als Alternative bestehen.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `HA_WEBSOCKET_URL` | nicht gesetzt | HA-URL; `http(s)://` wird in `ws(s)://` konvertiert |
| `HA_ACCESS_TOKEN` oder `HA_TOKEN` | nicht gesetzt | Long-Lived Access Token |
| `HA_TOKEN_FILE` | `<Repository-Root>/data/ha-token` in Entwicklung; `/etc/ha-dash/ha-token` in Produktion | geschützte Alternative zur Environment-Variable |
| `HA_CONNECTION_TIMEOUT_MS` | `10000` | Gesamt-Timeout für Verbindung, Authentifizierung und Snapshot |
| `HA_RECONNECT_BASE_MS` | `500` | Anfangsabstand für Wiederverbindung |
| `HA_RECONNECT_MAX_MS` | `30000` | maximaler exponentieller Backoff |
| `HA_RECONNECT_JITTER_MS` | `500` | zufälliger zusätzlicher Abstand |
| `HA_RECONNECT_MAX_ATTEMPTS` | `0` | `0` bedeutet unbegrenzte Reconnect-Versuche |

URL und Token müssen gemeinsam konfiguriert sein. Ein fehlendes oder nicht lesbares Paar führt zu einem sichtbaren Konfigurationsfehler. Wenn keine HA-Konfiguration vorhanden ist, meldet der Server `disabled` und verbindet nicht.

Environment-Konfiguration:

```sh
HA_WEBSOCKET_URL=ws://homeassistant.local:8123/api/websocket \
HA_ACCESS_TOKEN='<long-lived-token>' \
npm run dev:server
```

Empfohlene serverseitige Datei auf dem Raspberry Pi:

```sh
sudo install -d -o root -g ha-dash -m 0750 /etc/ha-dash
sudo sh -c "umask 077; printf '%s' '<long-lived-token>' > /etc/ha-dash/ha-token"
sudo chown root:ha-dash /etc/ha-dash/ha-token
sudo chmod 0600 /etc/ha-dash/ha-token
```

Die Token-Datei muss regulär sein und darf keine Gruppierungs-/Weltrechte besitzen. Der Server prüft Dateirechte. Das Token wird nicht in SQLite, `.env.example`, Frontend-Bundles, API-Antworten, Dashboard-WebSocket-Nachrichten oder Logs abgelegt.

## Tests

Mock-WebSocket-Tests simulieren `auth_required`, `auth_ok`, `auth_invalid`, `get_states`, `subscribe_events`, `state_changed`, Verbindungsabbrüche und Reconnects. Es ist keine echte Home-Assistant-Instanz erforderlich. Die Tests prüfen außerdem mehrere Dashboard-Clients, Snapshot-Ersetzung und Shutdown.
