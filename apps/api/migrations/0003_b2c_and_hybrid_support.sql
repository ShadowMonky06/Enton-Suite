-- ============================================================================
-- Enton CRM — Migración 0003: Soporte B2C-First + B2B/Híbrido Opcional por Tenant
-- ============================================================================

-- 1. Modelo de negocio por empresa cliente (tenant): B2C por defecto
ALTER TABLE tenants ADD COLUMN business_model TEXT NOT NULL DEFAULT 'B2C'
  CHECK (business_model IN ('B2C', 'B2B', 'HYBRID'));

-- 2. Campos comerciales clave para clientes finales B2C (sin romper B2B opcional)
ALTER TABLE contacts ADD COLUMN document_id TEXT;
ALTER TABLE contacts ADD COLUMN instagram_handle TEXT;
ALTER TABLE contacts ADD COLUMN city TEXT;
ALTER TABLE contacts ADD COLUMN country TEXT;
ALTER TABLE contacts ADD COLUMN interest TEXT;

-- 3. Actualizar tenants semilla existentes según su perfil
UPDATE tenants SET business_model = 'HYBRID' WHERE id = 'ten_nova_cloud';
UPDATE tenants SET business_model = 'B2B' WHERE id = 'ten_andes_logistica';
UPDATE tenants SET business_model = 'B2B' WHERE id = 'ten_vertice_industrial';

-- 4. Ampliar FTS5 de contactos para buscar también por DNI/documento, ciudad, Instagram o interés
DROP TRIGGER IF EXISTS trg_contacts_fts_ai;
DROP TRIGGER IF EXISTS trg_contacts_fts_au;
DROP TRIGGER IF EXISTS trg_contacts_fts_ad;
DROP TABLE IF EXISTS contacts_fts;

CREATE VIRTUAL TABLE contacts_fts USING fts5(
  tenant_id UNINDEXED,
  entity_id UNINDEXED,
  full_name,
  email,
  phone,
  job_title,
  document_id,
  instagram_handle,
  interest,
  tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO contacts_fts (tenant_id, entity_id, full_name, email, phone, job_title, document_id, instagram_handle, interest)
SELECT tenant_id, id, TRIM(first_name || ' ' || last_name), COALESCE(email, ''), COALESCE(phone, ''), COALESCE(job_title, ''), COALESCE(document_id, ''), COALESCE(instagram_handle, ''), COALESCE(interest, '')
FROM contacts
WHERE deleted_at IS NULL;

CREATE TRIGGER trg_contacts_fts_ai
AFTER INSERT ON contacts
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO contacts_fts (tenant_id, entity_id, full_name, email, phone, job_title, document_id, instagram_handle, interest)
  VALUES (
    NEW.tenant_id,
    NEW.id,
    TRIM(NEW.first_name || ' ' || NEW.last_name),
    COALESCE(NEW.email, ''),
    COALESCE(NEW.phone, ''),
    COALESCE(NEW.job_title, ''),
    COALESCE(NEW.document_id, ''),
    COALESCE(NEW.instagram_handle, ''),
    COALESCE(NEW.interest, '')
  );
END;

CREATE TRIGGER trg_contacts_fts_au
AFTER UPDATE ON contacts
BEGIN
  DELETE FROM contacts_fts WHERE entity_id = OLD.id;
  INSERT INTO contacts_fts (tenant_id, entity_id, full_name, email, phone, job_title, document_id, instagram_handle, interest)
  SELECT
    NEW.tenant_id,
    NEW.id,
    TRIM(NEW.first_name || ' ' || NEW.last_name),
    COALESCE(NEW.email, ''),
    COALESCE(NEW.phone, ''),
    COALESCE(NEW.job_title, ''),
    COALESCE(NEW.document_id, ''),
    COALESCE(NEW.instagram_handle, ''),
    COALESCE(NEW.interest, '')
  WHERE NEW.deleted_at IS NULL;
END;

CREATE TRIGGER trg_contacts_fts_ad
AFTER DELETE ON contacts
BEGIN
  DELETE FROM contacts_fts WHERE entity_id = OLD.id;
END;
