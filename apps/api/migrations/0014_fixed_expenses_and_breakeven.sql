-- ============================================================================
-- Enton Suite — Migración 0014: Gastos Fijos Mensuales y Punto de Equilibrio
-- (P&L completo de la empresa con duplicación mensual en 1 clic)
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS business_fixed_expenses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_month TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Operativo',
  name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  recurring INTEGER NOT NULL DEFAULT 1 CHECK (recurring IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_fixed_expenses_tenant_month
  ON business_fixed_expenses (tenant_id, period_month, category);
