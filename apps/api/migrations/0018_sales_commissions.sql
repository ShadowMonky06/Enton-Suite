-- ============================================================================
-- Enton Suite — Migración 0018: Liquidación Automática de Comisiones de Asesores
-- Reglas configurables por asesor (% oferta, % fijo, monto por pedido o híbrido),
-- elegibilidad estricta (Entregado + Cobrado COD / Entregado / Ganado),
-- meta mensual con bono, penalidad opcional por devolución y candado anti doble pago.
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rep_commission_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  commission_mode TEXT NOT NULL DEFAULT 'offer_default'
    CHECK (commission_mode IN ('offer_default', 'fixed_pct', 'per_order_fixed', 'hybrid')),
  rate_pct REAL NOT NULL DEFAULT 5 CHECK (rate_pct >= 0 AND rate_pct <= 100),
  fixed_per_order_cents INTEGER NOT NULL DEFAULT 0 CHECK (fixed_per_order_cents >= 0),
  eligibility_rule TEXT NOT NULL DEFAULT 'delivered_and_paid'
    CHECK (eligibility_rule IN ('delivered_and_paid', 'delivered_only', 'won_any')),
  monthly_goal_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_goal_cents >= 0),
  goal_bonus_cents INTEGER NOT NULL DEFAULT 0 CHECK (goal_bonus_cents >= 0),
  return_penalty_cents INTEGER NOT NULL DEFAULT 0 CHECK (return_penalty_cents >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_rep_commission_rules_tenant
  ON rep_commission_rules (tenant_id, user_id);

CREATE TABLE IF NOT EXISTS commission_settlements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rep_name_snapshot TEXT NOT NULL,
  rep_email_snapshot TEXT NOT NULL DEFAULT '',
  period_month TEXT NOT NULL,
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PEN',
  eligibility_rule_snapshot TEXT NOT NULL DEFAULT 'delivered_and_paid',
  eligible_orders_count INTEGER NOT NULL DEFAULT 0,
  returned_orders_count INTEGER NOT NULL DEFAULT 0,
  gross_sales_cents INTEGER NOT NULL DEFAULT 0,
  base_commission_cents INTEGER NOT NULL DEFAULT 0,
  bonus_cents INTEGER NOT NULL DEFAULT 0,
  penalties_cents INTEGER NOT NULL DEFAULT 0,
  manual_adjustment_cents INTEGER NOT NULL DEFAULT 0,
  total_payout_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'approved'
    CHECK (status IN ('approved', 'paid', 'voided')),
  payment_method TEXT,
  payment_reference TEXT,
  paid_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_commission_settlements_tenant_period
  ON commission_settlements (tenant_id, period_month DESC, status);

CREATE INDEX IF NOT EXISTS idx_commission_settlements_tenant_user
  ON commission_settlements (tenant_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS commission_settlement_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  settlement_id TEXT NOT NULL REFERENCES commission_settlements(id) ON DELETE CASCADE,
  deal_offer_sale_id TEXT NOT NULL REFERENCES deal_offer_sales(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  offer_name_snapshot TEXT NOT NULL,
  gross_revenue_cents INTEGER NOT NULL DEFAULT 0,
  commission_cents INTEGER NOT NULL DEFAULT 0,
  item_kind TEXT NOT NULL DEFAULT 'earned'
    CHECK (item_kind IN ('earned', 'return_penalty')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, deal_offer_sale_id)
);

CREATE INDEX IF NOT EXISTS idx_commission_items_settlement
  ON commission_settlement_items (tenant_id, settlement_id);
