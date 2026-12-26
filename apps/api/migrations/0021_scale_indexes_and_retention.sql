-- ============================================================================
-- Enton Suite — Migración 0021: Optimización de escala D1/R2
-- - Elimina índice redundante en `messages` (SQLite recorre el índice DESC en
--   ambos sentidos, ahorrando ~150k+ escrituras de índice/mes por cuenta heavy)
-- - Retención automática configurable de adjuntos efímeros de Bandeja en R2
--   (`inbox_attachment`), preservando siempre vouchers fiscales, logos y archivos
-- ============================================================================

PRAGMA foreign_keys = ON;

DROP INDEX IF EXISTS idx_messages_tenant_conv_created;

ALTER TABLE tenant_settings ADD COLUMN media_retention_days INTEGER NOT NULL DEFAULT 180;

CREATE INDEX IF NOT EXISTS idx_media_files_retention
  ON media_files(tenant_id, category, created_at);
