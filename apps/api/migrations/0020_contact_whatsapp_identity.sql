-- ============================================================================
-- Enton Suite — Migración 0020: Identidad WhatsApp completa en contactos
-- (Teléfono E.164 con código de país + @usuario de WhatsApp + BSUID Meta 2026+)
-- (100% D1-safe: solo columnas nullable, índices y backfill limpio)
-- ============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE contacts ADD COLUMN whatsapp_username TEXT;
ALTER TABLE contacts ADD COLUMN whatsapp_bsuid TEXT;

CREATE INDEX IF NOT EXISTS idx_contacts_tenant_wa_bsuid
  ON contacts(tenant_id, whatsapp_bsuid);

CREATE INDEX IF NOT EXISTS idx_contacts_tenant_wa_username
  ON contacts(tenant_id, whatsapp_username);

-- Backfill seguro de contactos existentes donde Meta envió BSUID (ej. PE.1544...)
-- en el campo `phone`: moverlo a `whatsapp_bsuid` y limpiar `phone` sin perder
-- el hilo activo en `conversations.external_thread_id`.
UPDATE conversations
SET external_thread_id = (
  SELECT ct.phone
  FROM contacts ct
  WHERE ct.id = conversations.contact_id
    AND ct.tenant_id = conversations.tenant_id
)
WHERE channel = 'WHATSAPP'
  AND (external_thread_id IS NULL OR trim(external_thread_id) = '')
  AND EXISTS (
    SELECT 1
    FROM contacts ct
    WHERE ct.id = conversations.contact_id
      AND ct.tenant_id = conversations.tenant_id
      AND ct.phone IS NOT NULL
      AND ct.phone GLOB '[A-Za-z][A-Za-z].*'
  );

UPDATE contacts
SET whatsapp_bsuid = trim(phone),
    phone = NULL,
    updated_at = datetime('now')
WHERE phone IS NOT NULL
  AND trim(phone) GLOB '[A-Za-z][A-Za-z].*'
  AND whatsapp_bsuid IS NULL;
