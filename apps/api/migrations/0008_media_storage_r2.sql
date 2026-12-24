-- ============================================================================
-- Enton Suite — Migración 0008: Almacenamiento de Archivos Cloudflare R2
-- (Logos de branding, comprobantes/vouchers de pago, archivos de negocio y
-- adjuntos de Bandeja de Entrada, con respaldo automático D1 si R2 aún no está activo)
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS media_files (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('logo', 'voucher', 'inbox_attachment', 'deal_file')),
  entity_type TEXT,
  entity_id TEXT,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  storage_backend TEXT NOT NULL CHECK (storage_backend IN ('r2', 'd1')),
  r2_key TEXT,
  data_b64 TEXT,
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_media_files_tenant_entity
  ON media_files (tenant_id, entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_files_tenant_category
  ON media_files (tenant_id, category, created_at DESC);

-- Comprobante / voucher adjunto a abonos y pagos
ALTER TABLE deal_payments ADD COLUMN voucher_media_id TEXT REFERENCES media_files(id) ON DELETE SET NULL;

-- Archivo adjunto en mensajes de la Bandeja Omnicanal
ALTER TABLE messages ADD COLUMN attachment_media_id TEXT REFERENCES media_files(id) ON DELETE SET NULL;
