-- ============================================================================
-- Enton CRM B2B — Migración 0001: Esquema Relacional Multi-Tenant (Cloudflare D1)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- 0. MULTI-TENANT, IDENTIDAD, BRANDING Y AUDITORÍA (VISTA DE AGENCIA)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  industry TEXT NOT NULL DEFAULT 'Servicios B2B',
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'America/Lima',
  plan TEXT NOT NULL DEFAULT 'Pro' CHECK (plan IN ('Prueba', 'Pro', 'Escala')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trial', 'suspended')),
  enabled_modules TEXT NOT NULL DEFAULT '["dashboard","companies","contacts","pipeline","tasks","settings"]',
  logo_url TEXT,
  brand_primary TEXT NOT NULL DEFAULT '#6366f1',
  brand_secondary TEXT NOT NULL DEFAULT '#8b5cf6',
  login_motion TEXT NOT NULL DEFAULT 'diagonal-beams'
    CHECK (login_motion IN ('aurora', 'pulse-grid', 'floating-orbs', 'diagonal-beams')),
  tagline TEXT NOT NULL DEFAULT 'Gestión comercial B2B inteligente',
  email_domain TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('AGENCY_ADMIN', 'CLIENT_OWNER', 'CLIENT_MEMBER')),
  role_label TEXT NOT NULL DEFAULT 'Ejecutivo Comercial',
  tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  allowed_modules TEXT NOT NULL DEFAULT '["dashboard","companies","contacts","pipeline","tasks","settings"]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('AUTH', 'TENANT', 'USER', 'PIPELINE', 'CRM')),
  event TEXT NOT NULL,
  message TEXT NOT NULL,
  payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ----------------------------------------------------------------------------
-- 1. EMPRESAS / CUENTAS (EJE CENTRAL B2B)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  legal_name TEXT,
  tax_id TEXT,
  domain TEXT,
  industry TEXT NOT NULL DEFAULT 'General',
  company_size TEXT NOT NULL DEFAULT '11-50'
    CHECK (company_size IN ('1-10', '11-50', '51-200', '201-500', '500+')),
  website TEXT,
  phone TEXT,
  country TEXT,
  city TEXT,
  account_status TEXT NOT NULL DEFAULT 'prospect'
    CHECK (account_status IN ('prospect', 'active_client', 'inactive', 'churned')),
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ----------------------------------------------------------------------------
-- 2. CONTACTOS B2B (PERSONAS / LEADS ASOCIADOS A EMPRESAS)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT,
  phone TEXT,
  job_title TEXT,
  buying_role TEXT NOT NULL DEFAULT 'other'
    CHECK (buying_role IN ('decision_maker', 'champion', 'influencer', 'procurement', 'end_user', 'other')),
  linkedin_url TEXT,
  lifecycle_stage TEXT NOT NULL DEFAULT 'lead'
    CHECK (lifecycle_stage IN ('lead', 'qualified', 'customer', 'inactive')),
  source TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('META', 'GOOGLE', 'TIKTOK', 'WEB', 'WHATSAPP', 'LINKEDIN', 'REFERRAL', 'OUTBOUND', 'MANUAL')),
  utm_campaign TEXT,
  external_lead_id TEXT,
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ----------------------------------------------------------------------------
-- 3. PIPELINES, ETAPAS Y NEGOCIOS B2B (DEALS)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pipelines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pipeline_stages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id TEXT NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#6366f1',
  position INTEGER NOT NULL DEFAULT 0,
  probability_pct INTEGER NOT NULL DEFAULT 10 CHECK (probability_pct BETWEEN 0 AND 100),
  stage_type TEXT NOT NULL DEFAULT 'open' CHECK (stage_type IN ('open', 'won', 'lost')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id TEXT NOT NULL REFERENCES pipelines(id) ON DELETE RESTRICT,
  stage_id TEXT NOT NULL REFERENCES pipeline_stages(id) ON DELETE RESTRICT,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  primary_contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  position INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost')),
  lost_reason TEXT,
  expected_close_date TEXT,
  closed_at TEXT,
  source TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('META', 'GOOGLE', 'TIKTOK', 'WEB', 'WHATSAPP', 'LINKEDIN', 'REFERRAL', 'OUTBOUND', 'MANUAL')),
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ----------------------------------------------------------------------------
-- 4. ACTIVIDADES, TIMELINE UNIFICADO Y TAREAS DE SEGUIMIENTO
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('note', 'call', 'meeting', 'email', 'whatsapp', 'task', 'system_event')),
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  due_at TEXT,
  completed_at TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  assigned_to_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  deal_id TEXT REFERENCES deals(id) ON DELETE CASCADE,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ----------------------------------------------------------------------------
-- 5. ETIQUETAS FLEXIBLES (TAGS)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#6366f1',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS entity_tags (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('company', 'contact', 'deal')),
  entity_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, tag_id, entity_type, entity_id)
);

-- ----------------------------------------------------------------------------
-- 6. ÍNDICES COMPUESTOS MULTI-TENANT (SIEMPRE CON tenant_id PRIMERO)
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_users_tenant_active
  ON users (tenant_id, active);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_revoked
  ON refresh_tokens (user_id, revoked_at);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created
  ON audit_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_companies_tenant_active
  ON companies (tenant_id, deleted_at, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_companies_tenant_domain
  ON companies (tenant_id, lower(domain))
  WHERE domain IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_contacts_tenant_active
  ON contacts (tenant_id, deleted_at, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_contacts_tenant_company
  ON contacts (tenant_id, company_id)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_tenant_email_unique
  ON contacts (tenant_id, lower(email))
  WHERE email IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pipeline_stages_tenant_pipeline
  ON pipeline_stages (tenant_id, pipeline_id, position ASC);

CREATE INDEX IF NOT EXISTS idx_deals_tenant_kanban
  ON deals (tenant_id, pipeline_id, stage_id, position ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_deals_tenant_company
  ON deals (tenant_id, company_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_deals_tenant_status_closed
  ON deals (tenant_id, status, closed_at);

CREATE INDEX IF NOT EXISTS idx_activities_tenant_tasks
  ON activities (tenant_id, type, assigned_to_user_id, completed_at, due_at);

CREATE INDEX IF NOT EXISTS idx_activities_tenant_company
  ON activities (tenant_id, company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activities_tenant_contact
  ON activities (tenant_id, contact_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activities_tenant_deal
  ON activities (tenant_id, deal_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_tenant_name_unique
  ON tags (tenant_id, lower(name));

CREATE INDEX IF NOT EXISTS idx_entity_tags_lookup
  ON entity_tags (tenant_id, entity_type, entity_id);
