-- ============================================================================
-- Enton Suite — Migración 0012: Módulo Rentabilidad (Productos con Variantes
-- multi-nicho, 5 Modalidades de Oferta incl. Pack Libre, IGV / Régimen Perú,
-- Snapshot inmutable al cerrar Ganado y Cruce ctwa_ad_id -> Oferta Vendida)
-- (Todas las sentencias ALTER TABLE usan defaults constantes 100% D1-safe)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Configuración tributaria (IGV Perú) y reglas del módulo Rentabilidad por empresa
ALTER TABLE tenant_settings ADD COLUMN tax_regime TEXT NOT NULL DEFAULT 'MYPE';
ALTER TABLE tenant_settings ADD COLUMN igv_rate_pct REAL NOT NULL DEFAULT 18;
ALTER TABLE tenant_settings ADD COLUMN prices_include_igv INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN costs_include_igv INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN tax_configured INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN require_offer_on_won INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN niche_preset TEXT NOT NULL DEFAULT 'fashion';
ALTER TABLE tenant_settings ADD COLUMN manual_ad_spend_cents INTEGER NOT NULL DEFAULT 0;

-- 2. Evolución de Productos padre (multi-nicho: físicos con variantes/stock o servicios)
ALTER TABLE products ADD COLUMN product_kind TEXT NOT NULL DEFAULT 'physical';
ALTER TABLE products ADD COLUMN unit_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN packaging_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN shipping_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN has_variants INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN track_inventory INTEGER NOT NULL DEFAULT 1;
ALTER TABLE products ADD COLUMN stock_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN low_stock_threshold INTEGER NOT NULL DEFAULT 5;
ALTER TABLE products ADD COLUMN variant_axes_json TEXT NOT NULL DEFAULT '[]';

-- 3. Variantes con SKU propio (ej. Moda: Track Pant · Negro · M, Belleza: 50ml, Suplementos: Vainilla · 1kg)
CREATE TABLE IF NOT EXISTS product_variants (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  variant_label TEXT NOT NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}',
  unit_price_cents INTEGER,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, sku)
);

CREATE INDEX IF NOT EXISTS idx_product_variants_tenant_product
  ON product_variants (tenant_id, product_id, active);

CREATE INDEX IF NOT EXISTS idx_product_variants_tenant_stock
  ON product_variants (tenant_id, active, stock_qty);

-- Backfill seguro: crear variante por defecto para productos existentes sin variantes
INSERT OR IGNORE INTO product_variants (
  id, tenant_id, product_id, sku, variant_label, attributes_json,
  unit_price_cents, unit_cost_cents, stock_qty, low_stock_threshold, is_default, active
)
SELECT
  'var_def_' || p.id,
  p.tenant_id,
  p.id,
  COALESCE(NULLIF(TRIM(p.sku), ''), UPPER(SUBSTR(p.id, 1, 16))),
  'Estándar',
  '{}',
  p.unit_price_cents,
  p.unit_cost_cents,
  p.stock_qty,
  p.low_stock_threshold,
  1,
  p.active
FROM products p
WHERE NOT EXISTS (
  SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.tenant_id = p.tenant_id
);

-- 4. Ofertas Comerciales (5 modalidades: single, fixed_pack, combo, tiered_volume, free_pack)
CREATE TABLE IF NOT EXISTS sales_offers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  offer_type TEXT NOT NULL
    CHECK (offer_type IN ('single', 'fixed_pack', 'combo', 'tiered_volume', 'free_pack')),
  sale_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (sale_price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'PEN',
  required_qty INTEGER NOT NULL DEFAULT 1 CHECK (required_qty >= 1),
  free_pack_scope TEXT NOT NULL DEFAULT 'all'
    CHECK (free_pack_scope IN ('all', 'categories', 'products')),
  free_pack_categories_json TEXT NOT NULL DEFAULT '[]',
  free_pack_product_ids_json TEXT NOT NULL DEFAULT '[]',
  tiers_json TEXT NOT NULL DEFAULT '[]',
  allow_price_override INTEGER NOT NULL DEFAULT 0 CHECK (allow_price_override IN (0, 1)),
  min_margin_pct REAL NOT NULL DEFAULT 15,
  estimated_shipping_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_shipping_cents >= 0),
  payment_fee_pct REAL NOT NULL DEFAULT 0 CHECK (payment_fee_pct >= 0),
  sales_commission_pct REAL NOT NULL DEFAULT 0 CHECK (sales_commission_pct >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_sales_offers_tenant_active
  ON sales_offers (tenant_id, active, offer_type);

-- Componentes fijos de una oferta (para single, fixed_pack, combo, tiered_volume)
CREATE TABLE IF NOT EXISTS sales_offer_components (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  offer_id TEXT NOT NULL REFERENCES sales_offers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sales_offer_components_offer
  ON sales_offer_components (tenant_id, offer_id, position);

-- 5. Snapshot inmutable de cada venta cerrada con Oferta (congelado al pasar a Ganado)
--    Incluye fulfillment_status (default 'delivered' en MVP; listo para Fase 2 Entregas)
CREATE TABLE IF NOT EXISTS deal_offer_sales (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  offer_id TEXT REFERENCES sales_offers(id) ON DELETE SET NULL,
  offer_code_snapshot TEXT NOT NULL,
  offer_name_snapshot TEXT NOT NULL,
  offer_type_snapshot TEXT NOT NULL,
  quantity_packs INTEGER NOT NULL DEFAULT 1 CHECK (quantity_packs >= 1),
  total_units INTEGER NOT NULL DEFAULT 1 CHECK (total_units >= 1),
  gross_revenue_cents INTEGER NOT NULL DEFAULT 0,
  net_revenue_cents INTEGER NOT NULL DEFAULT 0,
  igv_sales_cents INTEGER NOT NULL DEFAULT 0,
  igv_credit_cents INTEGER NOT NULL DEFAULT 0,
  igv_net_payable_cents INTEGER NOT NULL DEFAULT 0,
  cogs_gross_cents INTEGER NOT NULL DEFAULT 0,
  cogs_net_cents INTEGER NOT NULL DEFAULT 0,
  shipping_cents INTEGER NOT NULL DEFAULT 0,
  commission_cents INTEGER NOT NULL DEFAULT 0,
  contribution_margin_cents INTEGER NOT NULL DEFAULT 0,
  tax_regime_snapshot TEXT NOT NULL DEFAULT 'MYPE',
  igv_rate_snapshot REAL NOT NULL DEFAULT 18,
  costs_include_igv_snapshot INTEGER NOT NULL DEFAULT 1,
  fulfillment_status TEXT NOT NULL DEFAULT 'delivered'
    CHECK (fulfillment_status IN ('pending', 'shipped', 'delivered', 'returned', 'cancelled')),
  stock_deducted INTEGER NOT NULL DEFAULT 0 CHECK (stock_deducted IN (0, 1)),
  ctwa_ad_id_snapshot TEXT,
  utm_campaign_snapshot TEXT,
  source_snapshot TEXT NOT NULL DEFAULT 'MANUAL',
  sold_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_deal_offer_sales_tenant_deal
  ON deal_offer_sales (tenant_id, deal_id);

CREATE INDEX IF NOT EXISTS idx_deal_offer_sales_tenant_date
  ON deal_offer_sales (tenant_id, fulfillment_status, sold_at DESC);

CREATE INDEX IF NOT EXISTS idx_deal_offer_sales_tenant_offer
  ON deal_offer_sales (tenant_id, offer_id, sold_at DESC);

CREATE INDEX IF NOT EXISTS idx_deal_offer_sales_tenant_ctwa
  ON deal_offer_sales (tenant_id, ctwa_ad_id_snapshot)
  WHERE ctwa_ad_id_snapshot IS NOT NULL;

-- Variantes exactas elegidas por el cliente en cada oferta vendida (descuento real de stock + COGS exacto)
CREATE TABLE IF NOT EXISTS deal_offer_sale_variants (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  deal_offer_sale_id TEXT NOT NULL REFERENCES deal_offer_sales(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
  sku_snapshot TEXT NOT NULL,
  product_name_snapshot TEXT NOT NULL,
  variant_label_snapshot TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  unit_cost_cents_snapshot INTEGER NOT NULL DEFAULT 0,
  line_cost_cents_snapshot INTEGER NOT NULL DEFAULT 0,
  stock_deducted INTEGER NOT NULL DEFAULT 0 CHECK (stock_deducted IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_deal_offer_sale_variants_sale
  ON deal_offer_sale_variants (tenant_id, deal_offer_sale_id);

CREATE INDEX IF NOT EXISTS idx_deal_offer_sale_variants_variant
  ON deal_offer_sale_variants (tenant_id, variant_id);
