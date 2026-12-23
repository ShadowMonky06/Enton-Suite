-- ============================================================================
-- Enton CRM — Migración 0005 (Fase 3: Módulos Esenciales, Reportes BI,
-- Campos Personalizados, Catálogo/Cotizaciones/Abonos, Citas y Privacidad)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Deal Rotting (días máximos por etapa + fecha de entrada a etapa)
ALTER TABLE pipeline_stages ADD COLUMN rotting_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deals ADD COLUMN stage_entered_at TEXT;

UPDATE deals
SET stage_entered_at = COALESCE(updated_at, created_at, datetime('now'))
WHERE stage_entered_at IS NULL;

-- 2. Seguridad Anti-Fuga de Cartera + Motivos de Pérdida estructurados
ALTER TABLE tenant_settings ADD COLUMN restrict_reps_to_own_records INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN allow_member_csv_export INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN lost_reasons_json TEXT NOT NULL DEFAULT '["Precio / Presupuesto","No respondió / Sin contacto","Eligió competencia","No califica / Curioso","Sin stock o cobertura","Otro"]';

-- 3. Campos Personalizados por Empresa y Entidad (contact / deal)
CREATE TABLE IF NOT EXISTS custom_field_definitions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('contact', 'deal')),
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL CHECK (field_type IN ('text', 'number', 'select', 'date', 'boolean')),
  options_json TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, entity_type, field_key)
);

CREATE INDEX IF NOT EXISTS idx_custom_fields_tenant_entity
  ON custom_field_definitions(tenant_id, entity_type, active, position);

-- 4. Catálogo de Productos / Servicios / Paquetes
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku TEXT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General',
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_tenant_active
  ON products(tenant_id, active, name);

-- 5. Ítems Cotizados en Negocios
CREATE TABLE IF NOT EXISTS deal_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  discount_pct REAL NOT NULL DEFAULT 0,
  line_total_cents INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_deal_items_tenant_deal
  ON deal_items(tenant_id, deal_id, position);

-- 6. Registro de Abonos y Pagos Parciales
CREATE TABLE IF NOT EXISTS deal_payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  payment_method TEXT NOT NULL DEFAULT 'TRANSFER'
    CHECK (payment_method IN ('YAPE_PLIN', 'TRANSFER', 'CARD', 'CASH', 'LINK', 'OTHER')),
  reference_code TEXT,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_deal_payments_tenant_deal
  ON deal_payments(tenant_id, deal_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_payments_tenant_paid_at
  ON deal_payments(tenant_id, paid_at DESC);

-- 7. Agenda y Citas (con control de asistencia / No-Show)
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
  assigned_to_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'confirmed', 'completed', 'no_show', 'cancelled')),
  location_or_link TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_appointments_tenant_starts
  ON appointments(tenant_id, starts_at ASC);
CREATE INDEX IF NOT EXISTS idx_appointments_tenant_assignee
  ON appointments(tenant_id, assigned_to_user_id, starts_at ASC);
CREATE INDEX IF NOT EXISTS idx_appointments_tenant_contact
  ON appointments(tenant_id, contact_id);

-- 8. Habilitar módulos de Fase 3 inicialmente en tenants/usuarios existentes
--    (luego el Admin de Agencia puede ocultar o reactivar cualquiera individualmente)
UPDATE tenants
SET enabled_modules = REPLACE(enabled_modules, '"settings"', '"reports","catalog","appointments","settings"')
WHERE instr(enabled_modules, '"reports"') = 0;

UPDATE users
SET allowed_modules = REPLACE(allowed_modules, '"tasks"', '"tasks","reports","catalog","appointments"')
WHERE instr(allowed_modules, '"reports"') = 0;
