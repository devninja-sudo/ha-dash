CREATE TABLE IF NOT EXISTS dashboards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  layout_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS metric_cache (
  series_key TEXT NOT NULL,
  resolution_seconds INTEGER NOT NULL CHECK (resolution_seconds > 0),
  timestamp_ms INTEGER NOT NULL,
  value REAL NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  PRIMARY KEY (series_key, resolution_seconds, timestamp_ms)
);

CREATE INDEX IF NOT EXISTS metric_cache_expiration
  ON metric_cache (expires_at_ms);
