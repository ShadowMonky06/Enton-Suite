-- ============================================================================
-- Enton Suite — Migración 0022: Logística de Rótulos / Guías de Despacho y
-- Campañas / Broadcasts de Recompra con Plantillas Meta (CPA S/ 0)
-- (100% D1-safe: solo defaults constantes en ALTER TABLE)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Datos logísticos de rótulo / courier por pedido en deal_offer_sales
ALTER TABLE deal_offer_sales ADD COLUMN courier_name TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN shipping_address TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN shipping_reference TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN courier_tracking_code TEXT;
ALTER TABLE deal_offer_sales ADD COLUMN label_printed_at TEXT;

-- 2. Campañas / Broadcasts de Recompra con Plantillas Meta aprobadas
CREATE TABLE IF NOT EXISTS broadcast_campaigns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'WHATSAPP'
    CHECK (channel IN ('WHATSAPP')),
  campaign_type TEXT NOT NULL DEFAULT 'repurchase'
    CHECK (campaign_type IN ('repurchase', 'manual')),
  template_name TEXT NOT NULL,
  template_language TEXT NOT NULL DEFAULT 'es',
  template_body_preview TEXT NOT NULL DEFAULT '',
  template_params_json TEXT NOT NULL DEFAULT '[]',
  min_days_since_delivery INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('draft', 'sending', 'completed', 'partial', 'failed')),
  delivery_mode TEXT NOT NULL DEFAULT 'sandbox'
    CHECK (delivery_mode IN ('live', 'sandbox')),
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_broadcast_campaigns_tenant_created
  ON broadcast_campaigns (tenant_id, created_at DESC);

-- 3. Destinatarios individuales de cada campaña (para enfriamiento y atribución CPA S/ 0)
CREATE TABLE IF NOT EXISTS broadcast_recipients (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES broadcast_campaigns(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  recipient_address TEXT,
  rendered_body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  delivery_mode TEXT NOT NULL DEFAULT 'sandbox'
    CHECK (delivery_mode IN ('live', 'sandbox')),
  external_message_id TEXT,
  error_message TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_campaign
  ON broadcast_recipients (tenant_id, campaign_id, status);

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_contact_sent
  ON broadcast_recipients (tenant_id, contact_id, sent_at DESC);
