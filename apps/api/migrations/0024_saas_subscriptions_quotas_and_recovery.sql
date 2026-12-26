-- ============================================================================
-- Enton Suite — Migración 0024: Núcleo SaaS (Planes con Límites Reales,
-- Suscripciones/MRR/Cobranza, Onboarding Guiado y Recuperación de Contraseña)
-- (100% D1-safe: solo defaults constantes en ALTER TABLE)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Campos de suscripción, cobranza y límites reales por empresa en `tenants`
ALTER TABLE tenants ADD COLUMN monthly_price_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN billing_currency TEXT NOT NULL DEFAULT 'PEN';
ALTER TABLE tenants ADD COLUMN billing_cycle TEXT NOT NULL DEFAULT 'monthly';
ALTER TABLE tenants ADD COLUMN billing_status TEXT NOT NULL DEFAULT 'current';
ALTER TABLE tenants ADD COLUMN trial_ends_at TEXT;
ALTER TABLE tenants ADD COLUMN next_billing_at TEXT;
ALTER TABLE tenants ADD COLUMN last_paid_at TEXT;
ALTER TABLE tenants ADD COLUMN billing_contact_phone TEXT;
ALTER TABLE tenants ADD COLUMN billing_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN max_users INTEGER NOT NULL DEFAULT 5;
ALTER TABLE tenants ADD COLUMN max_monthly_conversations INTEGER NOT NULL DEFAULT 1500;
ALTER TABLE tenants ADD COLUMN max_storage_mb INTEGER NOT NULL DEFAULT 500;
ALTER TABLE tenants ADD COLUMN onboarding_dismissed INTEGER NOT NULL DEFAULT 0;

-- Backfill seguro de límites iniciales coherentes con el plan existente
UPDATE tenants
SET max_users = CASE plan WHEN 'Prueba' THEN 2 WHEN 'Escala' THEN 15 ELSE 5 END,
    max_monthly_conversations = CASE plan WHEN 'Prueba' THEN 300 WHEN 'Escala' THEN 6000 ELSE 1500 END,
    max_storage_mb = CASE plan WHEN 'Prueba' THEN 200 WHEN 'Escala' THEN 4000 ELSE 1000 END,
    billing_status = CASE status WHEN 'trial' THEN 'trial' WHEN 'suspended' THEN 'suspended' ELSE 'current' END
WHERE monthly_price_cents = 0;

-- 2. Historial de pagos de suscripción SaaS cobrados por la Agencia
CREATE TABLE IF NOT EXISTS tenant_billing_payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'PEN',
  payment_method TEXT NOT NULL DEFAULT 'TRANSFER'
    CHECK (payment_method IN ('TRANSFER', 'YAPE_PLIN', 'CARD', 'CASH', 'OTHER')),
  period_label TEXT NOT NULL,
  reference_code TEXT,
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tenant_billing_payments_tenant_paid
  ON tenant_billing_payments (tenant_id, paid_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_billing_payments_paid
  ON tenant_billing_payments (paid_at DESC);

-- 3. Tokens seguros de recuperación de contraseña (hash SHA-256, 1 uso, TTL 1h)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_exp
  ON password_reset_tokens (user_id, expires_at DESC);
