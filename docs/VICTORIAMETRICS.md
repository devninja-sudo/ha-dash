# VictoriaMetrics-Integration

## Ziel und aktueller Status

VictoriaMetrics ist im lokalen Netz vorhanden und soll historische Messwerte liefern. Die Anwendung enthält bislang nur den `MetricsDataSource`-Vertrag und die `metric_cache`-Tabelle. Es gibt **noch keinen** HTTP-Client, keine PromQL-Abfragen, Cache-Befüllung oder Diagramme.

## Geplante Schnittstelle und Ablauf

- Backend-HTTP-Client gegen die VictoriaMetrics-kompatible Prometheus-Query-API implementieren; für Zeitreihen wird die Range-Query (`query_range`) verwendet.
- URL, Timeouts, erlaubte Abfragen und optionale Authentifizierung ausschließlich serverseitig konfigurieren.
- Eingabeparameter (`expression`, Start-/Endzeit, `step`) validieren und Antwortschema prüfen; Zeitbereiche und Schrittweite begrenzen, damit der Raspberry Pi nicht mit großen Antworten belastet wird.
- Frontend fragt das ha-dash-Backend an, nicht VictoriaMetrics direkt. Das Backend kann Cache-Treffer liefern und fehlende Zeitbereiche gezielt nachladen.
- Zeitstempel in UTC/Epoch-Millisekunden normieren. Eine Serie wird über einen stabilen Cache-Schlüssel samt Auflösung identifiziert.

`MetricsDataSource.queryRange()` nimmt Query, Start-/Endzeit und Schrittweite entgegen. Der Cache-Schlüssel muss Abfrageausdruck und relevante Auflösungsparameter eindeutig abbilden. Cache-Lücken und Randbereiche dürfen keine doppelten Samples erzeugen.

## Cache- und Retentionskonzept

`metric_cache` speichert Werte mit `series_key`, `resolution_seconds`, `timestamp_ms`, `value` und `expires_at_ms`. Der zusammengesetzte Primärschlüssel erlaubt mehrere Auflösungen derselben Zeitreihe. Ein Ablaufindex unterstützt das Entfernen abgelaufener Messpunkte.

Abfragefenster, Aktualisierungsintervalle, Auflösungen und Aufbewahrungszeiten sind derzeit nicht konfigurierbar und noch nicht implementiert. Die Implementierung soll mehrere Cache-Auflösungen sowie unterschiedliche Retention-Zeiträume unterstützen, Bereinigung begrenzen und SQLite-Schreibvorgänge bündeln. Wertebereiche, Cache-Invalidierung bei Query-Änderungen und Verhalten bei nicht erreichbarem VictoriaMetrics sind durch Tests festzulegen.

## Diagramm-Frontend

Apache ECharts ist vorgesehen, aber bewusst nicht Teil des ersten Builds. Bei der späteren Einbindung bevorzugt ECharts-Core mit expliziter Registrierung benötigter Komponenten, begrenzter Punktzahl/Downsampling und inkrementellen Datenupdates statt unnötigem vollständigem Neuaufbau des Charts. Darstellung darf die Backend-Abfrageintervalle nicht eigenmächtig vervielfachen.
