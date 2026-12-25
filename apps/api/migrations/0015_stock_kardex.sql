-- ============================================================================
-- Enton Suite — Migración 0015: Kárdex de Movimientos de Stock por Variante SKU
-- Auditoría automática de entradas, salidas, devoluciones COD, importaciones y reposiciones
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS inventory_stock_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  sku_snapshot TEXT NOT NULL,
  product_name_snapshot TEXT NOT NULL,
  variant_label_snapshot TEXT NOT NULL,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN (
      'initial',
      'import',
      'restock',
      'manual_adjustment',
      'sale_won',
      'sale_reverted',
      'return_restored',
      'return_re_shipped'
    )
  ),
  qty_delta INTEGER NOT NULL,
  qty_before INTEGER NOT NULL,
  qty_after INTEGER NOT NULL,
  unit_cost_cents_snapshot INTEGER,
  reference_type TEXT,
  reference_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_tenant_created
  ON inventory_stock_movements (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_tenant_variant
  ON inventory_stock_movements (tenant_id, variant_id, created_at DESC);
