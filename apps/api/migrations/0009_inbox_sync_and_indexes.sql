-- ============================================================================
-- Enton Suite — Migración 0009: Sincronización O(1) para Bandeja de Alto Volumen
-- (300+ chats diarios por campaña: contador atómico inbox_version + índices
-- parciales de no leídos y mensajes por fecha/actualización)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Versión monotónica del inbox por empresa (lectura O(1) de 1 sola fila en /inbox/pulse)
ALTER TABLE tenant_settings ADD COLUMN inbox_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN inbox_last_event_at TEXT;

UPDATE tenant_settings
SET inbox_last_event_at = COALESCE(updated_at, datetime('now'))
WHERE inbox_last_event_at IS NULL;

-- 2. Índice parcial para sumar no leídos escaneando SOLO conversaciones con unread_count > 0
CREATE INDEX IF NOT EXISTS idx_conversations_tenant_unread_active
  ON conversations (tenant_id, assigned_to_user_id, unread_count)
  WHERE status != 'resolved' AND unread_count > 0;

-- 3. Índice para detectar conversaciones actualizadas recientemente (deltas y acuses de lectura)
CREATE INDEX IF NOT EXISTS idx_conversations_tenant_updated
  ON conversations (tenant_id, updated_at DESC);

-- 4. Índice para deltas de mensajes por conversación + orden cronológico inverso (cargar últimos N)
CREATE INDEX IF NOT EXISTS idx_messages_tenant_conv_created_desc
  ON messages (tenant_id, conversation_id, created_at DESC);
