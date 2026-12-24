-- ============================================================================
-- Enton Suite — Migración 0011: Atribución Click-to-WhatsApp (CTWA) y
-- Conversions API for Business Messaging (ctwa_clid + action_source)
-- (Todas las columnas nuevas usan NULL o constantes para 100% compatibilidad D1)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Guardar atribución de anuncio Click-to-WhatsApp en el primer mensaje entrante
ALTER TABLE contacts ADD COLUMN ctwa_clid TEXT;
ALTER TABLE contacts ADD COLUMN ctwa_ad_id TEXT;
ALTER TABLE contacts ADD COLUMN ctwa_headline TEXT;
ALTER TABLE contacts ADD COLUMN ctwa_source_url TEXT;
ALTER TABLE contacts ADD COLUMN ctwa_captured_at TEXT;

CREATE INDEX IF NOT EXISTS idx_contacts_tenant_ctwa_ad
  ON contacts (tenant_id, ctwa_ad_id)
  WHERE ctwa_ad_id IS NOT NULL;

-- 2. Trazabilidad Business Messaging en eventos CAPI (qué anuncio trajo la venta)
ALTER TABLE growth_capi_events ADD COLUMN action_source TEXT NOT NULL DEFAULT 'system_generated';
ALTER TABLE growth_capi_events ADD COLUMN messaging_channel TEXT;
ALTER TABLE growth_capi_events ADD COLUMN ctwa_clid TEXT;
ALTER TABLE growth_capi_events ADD COLUMN ctwa_ad_id TEXT;
