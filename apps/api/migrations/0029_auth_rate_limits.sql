-- ============================================================================
-- Fase 29 (Seguridad): Tabla de control de tasa (rate limiting) para auth y
-- endpoints públicos en Cloudflare D1 (protección contra fuerza bruta).
-- ============================================================================

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_blocked
  ON auth_rate_limits (blocked_until);
