-- ============================================================================
-- Enton Suite — Migración 0019: Tipo de cambio Meta Ads -> Moneda Empresa y
-- seguimiento de ventana de sincronización para prorrateo por periodo
-- (100% D1-safe: solo defaults constantes)
-- ============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE growth_meta_integrations ADD COLUMN ads_fx_rate_to_tenant REAL NOT NULL DEFAULT 1;
ALTER TABLE growth_meta_integrations ADD COLUMN last_ads_sync_preset TEXT NOT NULL DEFAULT 'last_30d';
