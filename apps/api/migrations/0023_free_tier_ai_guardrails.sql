-- ============================================================================
-- Enton Suite — Migración 0023: Blindaje Plan Cloudflare Free ($0/mes)
-- - Cuota diaria suave de Workers AI por empresa (`ai_daily_limit = 150` por defecto;
--   0 = ilimitado) para proteger los 10,000 Neurons/día compartidos del plan Free.
-- (100% D1-safe: solo defaults constantes)
-- ============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE tenant_settings ADD COLUMN ai_daily_limit INTEGER NOT NULL DEFAULT 150;
ALTER TABLE tenant_settings ADD COLUMN ai_daily_usage_date TEXT;
ALTER TABLE tenant_settings ADD COLUMN ai_daily_usage_count INTEGER NOT NULL DEFAULT 0;
