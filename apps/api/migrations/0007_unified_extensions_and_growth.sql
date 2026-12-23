-- ============================================================================
-- Enton Suite — Migración 0007 (Consolidación Unificada: Bandeja Estándar,
-- Add-On Rentabilidad Independiente, EntonGrowth Nativo en D1 y Catálogo
-- de Extensiones con Peticiones y Evaluación de Costos en Agencia)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Promover Bandeja de Conversaciones ("inbox") a Base Estándar en todos los tenants
UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"dashboard"', '"dashboard","inbox"')
WHERE instr(enabled_modules, '"inbox"') = 0;

UPDATE tenant_addons
SET billing_mode = 'included', status = 'active'
WHERE addon_id = 'addon_inbox';

-- 2. Extensiones activas por empresa cliente (sistemas completos dentro de Enton Suite)
CREATE TABLE IF NOT EXISTS tenant_extensions (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  extension_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'trial', 'inactive')),
  activated_at TEXT NOT NULL DEFAULT (datetime('now')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, extension_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_extensions_status
  ON tenant_extensions(tenant_id, status);

-- Backfill: tenants con módulo "growth" reciben la extensión nativa ext_entongrowth
INSERT OR IGNORE INTO tenant_extensions (tenant_id, extension_id, status)
SELECT id, 'ext_entongrowth', 'active'
FROM tenants
WHERE instr(enabled_modules, '"growth"') > 0;

-- 3. Peticiones de Extensiones y Add-Ons desde el Catálogo del Cliente hacia la Agencia
CREATE TABLE IF NOT EXISTS extension_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('extension', 'addon')),
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  requested_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  requested_by_name TEXT NOT NULL,
  client_notes TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_review', 'quoted', 'approved', 'rejected')),
  quoted_setup_cents INTEGER,
  quoted_monthly_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'USD',
  agency_notes TEXT NOT NULL DEFAULT '',
  reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_extension_requests_status
  ON extension_requests(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_extension_requests_tenant
  ON extension_requests(tenant_id, created_at DESC);

-- ============================================================================
-- 4. TABLAS NATIVAS DE RENTABILIDAD Y ENTONGROWTH (100% dentro de Enton Suite)
-- ============================================================================

CREATE TABLE IF NOT EXISTS growth_goals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_label TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'ALL',
  revenue_target REAL NOT NULL DEFAULT 0,
  net_profit_target REAL NOT NULL DEFAULT 0,
  roas_target REAL NOT NULL DEFAULT 0,
  max_cpa_target REAL NOT NULL DEFAULT 0,
  min_emq_target REAL NOT NULL DEFAULT 7.5,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, period_label, channel)
);

CREATE TABLE IF NOT EXISTS growth_commission_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL', 'CHANNEL', 'PAYMENT_GATEWAY', 'PRODUCT')),
  scope_value TEXT NOT NULL,
  rate_pct REAL NOT NULL DEFAULT 0 CHECK (rate_pct >= 0),
  fixed_fee REAL NOT NULL DEFAULT 0 CHECK (fixed_fee >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_growth_commissions_tenant
  ON growth_commission_rules(tenant_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS growth_product_economics (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'META',
  units_sold INTEGER NOT NULL DEFAULT 0,
  avg_sale_price REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  shipping_cost REAL NOT NULL DEFAULT 0,
  commission_cost REAL NOT NULL DEFAULT 0,
  ad_spend REAL NOT NULL DEFAULT 0,
  refund_rate_pct REAL NOT NULL DEFAULT 0,
  period_label TEXT NOT NULL DEFAULT '2026-12',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_growth_economics_tenant
  ON growth_product_economics(tenant_id, channel, period_label);

CREATE TABLE IF NOT EXISTS growth_capi_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  event_name TEXT NOT NULL CHECK (event_name IN ('ViewContent', 'AddToCart', 'InitiateCheckout', 'Purchase')),
  channel TEXT NOT NULL DEFAULT 'META',
  source TEXT NOT NULL DEFAULT 'PIXEL_AND_CAPI',
  deduplicated INTEGER NOT NULL DEFAULT 1 CHECK (deduplicated IN (0, 1)),
  emq_score REAL NOT NULL DEFAULT 8.0,
  value REAL NOT NULL DEFAULT 0,
  event_time TEXT NOT NULL DEFAULT (datetime('now')),
  deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
  raw_payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_growth_capi_tenant_time
  ON growth_capi_events(tenant_id, event_time DESC);

CREATE TABLE IF NOT EXISTS growth_ad_creatives (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ad_name TEXT NOT NULL,
  campaign_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'META',
  creative_format TEXT NOT NULL DEFAULT 'Video UGC',
  angle TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT 'testing' CHECK (tag IN ('winner', 'fatigue', 'pause', 'scale', 'testing')),
  spend REAL NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  hook_rate_pct REAL NOT NULL DEFAULT 0,
  purchases INTEGER NOT NULL DEFAULT 0,
  attributed_revenue REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_growth_creatives_tenant
  ON growth_ad_creatives(tenant_id, channel, tag);

CREATE TABLE IF NOT EXISTS growth_cohorts_lta (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cohort_month TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'META',
  customers_acquired INTEGER NOT NULL DEFAULT 0,
  avg_cpa REAL NOT NULL DEFAULT 0,
  lta_30d REAL NOT NULL DEFAULT 0,
  lta_60d REAL NOT NULL DEFAULT 0,
  lta_90d REAL NOT NULL DEFAULT 0,
  lta_180d REAL NOT NULL DEFAULT 0,
  repeat_rate_90d_pct REAL NOT NULL DEFAULT 0,
  calculated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_growth_cohorts_tenant
  ON growth_cohorts_lta(tenant_id, cohort_month DESC);

CREATE TABLE IF NOT EXISTS growth_recommendations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_code TEXT NOT NULL,
  priority_tier INTEGER NOT NULL CHECK (priority_tier BETWEEN 1 AND 4),
  tier_label TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'opportunity')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  recommended_action TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'ALL',
  entity_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  impact_delta_pct REAL,
  current_sample INTEGER NOT NULL DEFAULT 0,
  min_sample INTEGER NOT NULL DEFAULT 50,
  cooldown_hours INTEGER NOT NULL DEFAULT 48,
  is_blocked INTEGER NOT NULL DEFAULT 0 CHECK (is_blocked IN (0, 1)),
  blockers_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_growth_recs_tenant
  ON growth_recommendations(tenant_id, status, priority_tier);
