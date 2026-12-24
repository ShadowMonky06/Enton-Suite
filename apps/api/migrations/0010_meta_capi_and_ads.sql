-- ============================================================================
-- Enton Suite — Migración 0010: Meta Conversions API (CAPI) y Meta Marketing API
-- reales dentro de EntonGrowth (tokens cifrados AES-256-GCM, trazabilidad de
-- envío CAPI y sincronización idempotente de anuncios + gasto por Cron)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Configuración oficial Meta CAPI + Meta Ads por empresa cliente
CREATE TABLE IF NOT EXISTS growth_meta_integrations (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  pixel_id TEXT,
  capi_access_token_enc TEXT,
  capi_test_event_code TEXT,
  capi_enabled INTEGER NOT NULL DEFAULT 0 CHECK (capi_enabled IN (0, 1)),
  ad_account_id TEXT,
  ads_access_token_enc TEXT,
  ads_account_name TEXT,
  ads_currency TEXT,
  ads_sync_enabled INTEGER NOT NULL DEFAULT 0 CHECK (ads_sync_enabled IN (0, 1)),
  last_capi_sent_at TEXT,
  last_capi_error TEXT,
  last_ads_sync_at TEXT,
  last_ads_sync_status TEXT,
  last_ads_sync_summary TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Trazabilidad real de despacho hacia graph.facebook.com en eventos CAPI
--    (solo valores por defecto constantes o NULL para total compatibilidad con D1)
ALTER TABLE growth_capi_events ADD COLUMN meta_delivery_status TEXT NOT NULL DEFAULT 'local_only';
ALTER TABLE growth_capi_events ADD COLUMN meta_fbtrace_id TEXT;
ALTER TABLE growth_capi_events ADD COLUMN meta_error TEXT;
ALTER TABLE growth_capi_events ADD COLUMN dispatched_at TEXT;

-- 3. Identificador externo del anuncio en Meta para upsert idempotente sin duplicados
ALTER TABLE growth_ad_creatives ADD COLUMN external_ad_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_growth_creatives_tenant_external_ad
  ON growth_ad_creatives (tenant_id, external_ad_id)
  WHERE external_ad_id IS NOT NULL;
