-- ============================================================================
-- Fase 28: Estancia unificada (Activo / En prueba / Inactivo) para Usuarios y Empresas
-- ============================================================================

ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN trial_ends_at TEXT;

UPDATE users
SET account_status = CASE WHEN active = 1 THEN 'active' ELSE 'inactive' END;
