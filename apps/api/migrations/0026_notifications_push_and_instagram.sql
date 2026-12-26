-- ============================================================================
-- Enton Suite — Migración 0026: Centro de Notificaciones Desktop/Móvil,
-- Preferencias Granulares por Usuario, Web Push (VAPID P-256) e Instagram DM Real
-- (100% D1-safe: solo defaults constantes)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Preferencias de notificaciones configurables por usuario
CREATE TABLE IF NOT EXISTS user_notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  inbox_scope TEXT NOT NULL DEFAULT 'assigned_and_unassigned'
    CHECK (inbox_scope IN ('assigned_only', 'assigned_and_unassigned', 'all', 'none')),
  notify_sla_breach INTEGER NOT NULL DEFAULT 1 CHECK (notify_sla_breach IN (0, 1)),
  notify_order_confirmations INTEGER NOT NULL DEFAULT 1 CHECK (notify_order_confirmations IN (0, 1)),
  notify_automations INTEGER NOT NULL DEFAULT 1 CHECK (notify_automations IN (0, 1)),
  notify_deals_won INTEGER NOT NULL DEFAULT 1 CHECK (notify_deals_won IN (0, 1)),
  in_app_enabled INTEGER NOT NULL DEFAULT 1 CHECK (in_app_enabled IN (0, 1)),
  desktop_push_enabled INTEGER NOT NULL DEFAULT 1 CHECK (desktop_push_enabled IN (0, 1)),
  sound_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sound_enabled IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Bandeja de notificaciones importantes (Campana Desktop & Móvil)
CREATE TABLE IF NOT EXISTS user_notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL
    CHECK (category IN ('inbox_message', 'sla_breach', 'order_confirmation', 'automation', 'deal_won', 'system')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  action_url TEXT,
  entity_type TEXT,
  entity_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_read_created
  ON user_notifications (user_id, tenant_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_notifications_tenant_created
  ON user_notifications (tenant_id, created_at DESC);

-- 3. Suscripciones Web Push por dispositivo (Android PWA, iOS PWA, Desktop Chrome/Edge/Firefox)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_label TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  last_sent_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON push_subscriptions (user_id, tenant_id);

-- 4. Llaves VAPID P-256 auto-gestionadas (privada cifrada con AES-256-GCM)
CREATE TABLE IF NOT EXISTS platform_vapid_keys (
  id TEXT PRIMARY KEY DEFAULT 'default',
  subject TEXT NOT NULL DEFAULT 'mailto:soporte@monniagency.com',
  public_key_b64url TEXT NOT NULL,
  private_jwk_enc TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
