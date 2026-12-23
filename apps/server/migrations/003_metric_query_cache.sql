CREATE TABLE metric_query_cache (
  cache_key TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  expression TEXT NOT NULL,
  start_ms INTEGER,
  end_ms INTEGER,
  step_seconds REAL,
  response_json TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX metric_query_cache_expiry ON metric_query_cache(expires_at_ms);
CREATE INDEX metric_query_cache_coverage ON metric_query_cache(source_key, operation, expression, step_seconds, start_ms, end_ms);
