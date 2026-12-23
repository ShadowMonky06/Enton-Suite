-- ============================================================================
-- Enton CRM B2B — Migración 0002: Índices Full-Text Search (SQLite FTS5)
-- Sincronización automática vía triggers respetando soft-deletes (deleted_at)
-- ============================================================================

-- 1. Empresas FTS5
CREATE VIRTUAL TABLE IF NOT EXISTS companies_fts USING fts5(
  tenant_id UNINDEXED,
  entity_id UNINDEXED,
  name,
  legal_name,
  domain,
  tax_id,
  industry,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_companies_fts_ai
AFTER INSERT ON companies
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO companies_fts (tenant_id, entity_id, name, legal_name, domain, tax_id, industry)
  VALUES (NEW.tenant_id, NEW.id, NEW.name, COALESCE(NEW.legal_name, ''), COALESCE(NEW.domain, ''), COALESCE(NEW.tax_id, ''), NEW.industry);
END;

CREATE TRIGGER IF NOT EXISTS trg_companies_fts_au
AFTER UPDATE ON companies
BEGIN
  DELETE FROM companies_fts WHERE entity_id = OLD.id;
  INSERT INTO companies_fts (tenant_id, entity_id, name, legal_name, domain, tax_id, industry)
  SELECT NEW.tenant_id, NEW.id, NEW.name, COALESCE(NEW.legal_name, ''), COALESCE(NEW.domain, ''), COALESCE(NEW.tax_id, ''), NEW.industry
  WHERE NEW.deleted_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS trg_companies_fts_ad
AFTER DELETE ON companies
BEGIN
  DELETE FROM companies_fts WHERE entity_id = OLD.id;
END;

-- 2. Contactos FTS5
CREATE VIRTUAL TABLE IF NOT EXISTS contacts_fts USING fts5(
  tenant_id UNINDEXED,
  entity_id UNINDEXED,
  full_name,
  email,
  phone,
  job_title,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_ai
AFTER INSERT ON contacts
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO contacts_fts (tenant_id, entity_id, full_name, email, phone, job_title)
  VALUES (NEW.tenant_id, NEW.id, TRIM(NEW.first_name || ' ' || NEW.last_name), COALESCE(NEW.email, ''), COALESCE(NEW.phone, ''), COALESCE(NEW.job_title, ''));
END;

CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_au
AFTER UPDATE ON contacts
BEGIN
  DELETE FROM contacts_fts WHERE entity_id = OLD.id;
  INSERT INTO contacts_fts (tenant_id, entity_id, full_name, email, phone, job_title)
  SELECT NEW.tenant_id, NEW.id, TRIM(NEW.first_name || ' ' || NEW.last_name), COALESCE(NEW.email, ''), COALESCE(NEW.phone, ''), COALESCE(NEW.job_title, '')
  WHERE NEW.deleted_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS trg_contacts_fts_ad
AFTER DELETE ON contacts
BEGIN
  DELETE FROM contacts_fts WHERE entity_id = OLD.id;
END;

-- 3. Negocios (Deals) FTS5
CREATE VIRTUAL TABLE IF NOT EXISTS deals_fts USING fts5(
  tenant_id UNINDEXED,
  entity_id UNINDEXED,
  title,
  source,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_deals_fts_ai
AFTER INSERT ON deals
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO deals_fts (tenant_id, entity_id, title, source)
  VALUES (NEW.tenant_id, NEW.id, NEW.title, NEW.source);
END;

CREATE TRIGGER IF NOT EXISTS trg_deals_fts_au
AFTER UPDATE ON deals
BEGIN
  DELETE FROM deals_fts WHERE entity_id = OLD.id;
  INSERT INTO deals_fts (tenant_id, entity_id, title, source)
  SELECT NEW.tenant_id, NEW.id, NEW.title, NEW.source
  WHERE NEW.deleted_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS trg_deals_fts_ad
AFTER DELETE ON deals
BEGIN
  DELETE FROM deals_fts WHERE entity_id = OLD.id;
END;
