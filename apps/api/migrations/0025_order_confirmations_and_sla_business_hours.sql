-- ============================================================================
-- Enton Suite — Migración 0025: Auto-Confirmación de Envío + Voucher (/confirm/:token),
-- SLA de Atención en Bandeja, Horario Laboral y Auto-Respuesta Fuera de Horario
-- (100% D1-safe: solo defaults constantes en ALTER TABLE)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Enlaces mágicos de Auto-Confirmación de Pedido + Subida de Voucher (/confirm/:token)
CREATE TABLE IF NOT EXISTS order_confirmations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
  deal_offer_sale_id TEXT REFERENCES deal_offer_sales(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'expired', 'cancelled')),
  order_summary_text TEXT NOT NULL DEFAULT '',
  expected_amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'PEN',
  -- Datos confirmados directamente por el cliente final
  customer_full_name TEXT,
  customer_document_id TEXT,
  customer_phone TEXT,
  shipping_type TEXT
    CHECK (shipping_type IS NULL OR shipping_type IN ('lima_delivery', 'provincia_shalom', 'provincia_olva', 'pickup', 'other')),
  courier_name TEXT,
  city TEXT,
  district TEXT,
  shipping_address TEXT,
  shipping_reference TEXT,
  selected_variant_notes TEXT,
  payment_mode TEXT
    CHECK (payment_mode IS NULL OR payment_mode IN ('cod', 'yape_plin', 'transfer', 'card', 'other')),
  paid_amount_cents INTEGER NOT NULL DEFAULT 0,
  payment_reference_code TEXT,
  voucher_media_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
  payment_applied_id TEXT REFERENCES deal_payments(id) ON DELETE SET NULL,
  customer_notes TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_order_confirmations_tenant_status
  ON order_confirmations (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_confirmations_conv
  ON order_confirmations (tenant_id, conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_confirmations_sale
  ON order_confirmations (tenant_id, deal_offer_sale_id, created_at DESC);

-- 2. Configuración de SLA, Reasignación Inteligente y Horario Laboral en tenant_settings
ALTER TABLE tenant_settings ADD COLUMN sla_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN sla_warning_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE tenant_settings ADD COLUMN sla_breach_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE tenant_settings ADD COLUMN sla_auto_reassign_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN sla_auto_reassign_minutes INTEGER NOT NULL DEFAULT 20;
ALTER TABLE tenant_settings ADD COLUMN business_hours_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN business_hours_json TEXT NOT NULL DEFAULT '{"days":[1,2,3,4,5,6],"start":"09:00","end":"20:00"}';
ALTER TABLE tenant_settings ADD COLUMN off_hours_auto_reply_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN off_hours_auto_reply_text TEXT NOT NULL DEFAULT '¡Hola! Gracias por escribirnos. En este momento estamos fuera de nuestro horario de atención, pero ya registramos tu mensaje y un asesor te responderá apenas abramos.';

-- 3. Métricas de espera SLA y Tiempo de Primera Respuesta (FRT) en conversations
ALTER TABLE conversations ADD COLUMN last_outbound_at TEXT;
ALTER TABLE conversations ADD COLUMN waiting_since TEXT;
ALTER TABLE conversations ADD COLUMN first_inbound_at TEXT;
ALTER TABLE conversations ADD COLUMN first_human_response_at TEXT;
ALTER TABLE conversations ADD COLUMN first_response_seconds INTEGER;
ALTER TABLE conversations ADD COLUMN off_hours_replied_at TEXT;
ALTER TABLE conversations ADD COLUMN sla_reassigned_at TEXT;

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_waiting
  ON conversations (tenant_id, status, waiting_since);

-- Backfill suave para conversaciones abiertas que ya tenían mensajes entrantes sin leer
UPDATE conversations
SET waiting_since = last_inbound_at,
    first_inbound_at = COALESCE(first_inbound_at, last_inbound_at)
WHERE status = 'open'
  AND last_inbound_at IS NOT NULL
  AND waiting_since IS NULL
  AND unread_count > 0;
