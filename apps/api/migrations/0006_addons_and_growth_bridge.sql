-- ============================================================================
-- Enton Suite — Migración 0006 (Fase 4: Catálogo de Add-Ons, Modo Standalone,
-- Plantillas Editables de Negocio y Federación Segura con EntonGrowth)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Modo de entrega (Suite vs Standalone) y configuración de enlace a EntonGrowth
ALTER TABLE tenant_settings ADD COLUMN workspace_mode TEXT NOT NULL DEFAULT 'suite';
ALTER TABLE tenant_settings ADD COLUMN standalone_addon_id TEXT;
ALTER TABLE tenant_settings ADD COLUMN growth_api_url TEXT;
ALTER TABLE tenant_settings ADD COLUMN growth_tenant_id TEXT;
ALTER TABLE tenant_settings ADD COLUMN growth_interop_secret TEXT;

-- 2. Add-Ons activos por empresa cliente (comerciales + sub-módulos EntonGrowth)
CREATE TABLE IF NOT EXISTS tenant_addons (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  addon_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'trial', 'inactive')),
  billing_mode TEXT NOT NULL DEFAULT 'addon'
    CHECK (billing_mode IN ('included', 'addon', 'standalone')),
  trial_ends_at TEXT,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, addon_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_addons_status
  ON tenant_addons(tenant_id, status);

-- 3. Plantillas de Negocio (Globales o exclusivas para un cliente, 100% editables y renombrables)
CREATE TABLE IF NOT EXISTS agency_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target_tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL,
  business_model TEXT NOT NULL DEFAULT 'B2C'
    CHECK (business_model IN ('B2C', 'B2B', 'HYBRID')),
  workspace_mode TEXT NOT NULL DEFAULT 'suite'
    CHECK (workspace_mode IN ('suite', 'standalone')),
  standalone_addon_id TEXT,
  enabled_modules_json TEXT NOT NULL,
  addons_json TEXT NOT NULL DEFAULT '[]',
  default_stages_json TEXT,
  default_custom_fields_json TEXT,
  restrict_reps_to_own_records INTEGER NOT NULL DEFAULT 0,
  allow_member_csv_export INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_agency_templates_target
  ON agency_templates(target_tenant_id, updated_at DESC);

-- 4. Backfill seguro de Add-Ons comerciales según módulos actualmente activos en cada tenant
INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode)
SELECT id, 'addon_inbox', 'active', 'addon' FROM tenants WHERE instr(enabled_modules, '"inbox"') > 0;

INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode)
SELECT id, 'addon_appointments', 'active', 'addon' FROM tenants WHERE instr(enabled_modules, '"appointments"') > 0;

INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode)
SELECT id, 'addon_catalog', 'active', 'addon' FROM tenants WHERE instr(enabled_modules, '"catalog"') > 0;

INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode)
SELECT id, 'addon_companies', 'active', 'addon' FROM tenants WHERE instr(enabled_modules, '"companies"') > 0;
