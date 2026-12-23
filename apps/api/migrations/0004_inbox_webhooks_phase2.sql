-- ============================================================================
-- Enton CRM — Migración 0004: Fase 2 (Bandeja Omnicanal, Webhooks, Round-Robin
-- y Puente de Conversiones hacia Enton Marketing)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Canales configurados por empresa cliente (WhatsApp Cloud, Email, Instagram, Webchat)
CREATE TABLE IF NOT EXISTS tenant_channels (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT')),
  provider TEXT NOT NULL DEFAULT 'SANDBOX'
    CHECK (provider IN ('WHATSAPP_CLOUD', 'RESEND_EMAIL', 'META_MESSAGING', 'CUSTOM_WEBHOOK', 'SANDBOX')),
  status TEXT NOT NULL DEFAULT 'sandbox'
    CHECK (status IN ('connected', 'sandbox', 'disconnected')),
  display_name TEXT NOT NULL DEFAULT '',
  external_id TEXT,
  webhook_secret TEXT NOT NULL,
  verify_token TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, channel)
);

-- 2. Configuración de automatización, Round-Robin y Puente de Conversiones por tenant
CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  lead_webhook_secret TEXT NOT NULL,
  round_robin_enabled INTEGER NOT NULL DEFAULT 1 CHECK (round_robin_enabled IN (0, 1)),
  last_assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  conversion_webhook_url TEXT,
  conversion_webhook_secret TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. Conversaciones de la Bandeja de Entrada Omnicanal (B2C y B2B)
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT')),
  external_thread_id TEXT,
  subject TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved')),
  assigned_to_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_inbound_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. Mensajes individuales y Notas Internas
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'internal_note')),
  sender_type TEXT NOT NULL CHECK (sender_type IN ('contact', 'agent', 'system')),
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  subject TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'sent'
    CHECK (delivery_status IN ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  external_message_id TEXT,
  error_message TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. Respuestas rápidas con atajos (/)
CREATE TABLE IF NOT EXISTS quick_replies (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shortcut TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'ALL'
    CHECK (channel IN ('ALL', 'WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. Índices compuestos multi-tenant
CREATE INDEX IF NOT EXISTS idx_conversations_tenant_status_last
  ON conversations (tenant_id, status, last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_contact_channel
  ON conversations (tenant_id, contact_id, channel, status);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_assigned
  ON conversations (tenant_id, assigned_to_user_id, status);

CREATE INDEX IF NOT EXISTS idx_messages_tenant_conv_created
  ON messages (tenant_id, conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_messages_tenant_external_id
  ON messages (tenant_id, external_message_id)
  WHERE external_message_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_quick_replies_tenant_shortcut
  ON quick_replies (tenant_id, lower(shortcut));

-- 7. Habilitar módulo 'inbox' en tenants y usuarios existentes
UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"dashboard"', '"dashboard","inbox"')
WHERE instr(enabled_modules, '"inbox"') = 0;

UPDATE users
SET allowed_modules = REPLACE(allowed_modules, '"dashboard"', '"dashboard","inbox"')
WHERE instr(allowed_modules, '"inbox"') = 0;

-- 8. Aprovisionar tenant_settings por defecto para tenants ya existentes
INSERT OR IGNORE INTO tenant_settings (tenant_id, lead_webhook_secret, round_robin_enabled)
SELECT id, 'whsec_' || replace(lower(id), 'ten_', '') || '_leads', 1
FROM tenants;

