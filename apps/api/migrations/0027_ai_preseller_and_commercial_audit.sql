-- ============================================================================
-- Fase 27 (Prioridad 4): Pre-vendedor IA 24/7 (Plan Escala) + Auditoría Comercial IA
-- ============================================================================

-- 1. Configuración por tenant del Pre-vendedor IA y override de Agencia para Suite IA Escala
ALTER TABLE tenant_settings ADD COLUMN ai_suite_override INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_mode TEXT NOT NULL DEFAULT 'off_hours';
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_tone TEXT NOT NULL DEFAULT 'friendly';
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_max_turns INTEGER NOT NULL DEFAULT 4;
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_include_stock INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_include_offers INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_handoff_keywords TEXT NOT NULL DEFAULT 'asesor,humano,reclamo,devolucion,queja,garantia,factura,mayorista';
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_custom_instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE tenant_settings ADD COLUMN ai_preseller_channels_json TEXT NOT NULL DEFAULT '["WHATSAPP","INSTAGRAM"]';

-- 2. Estado de pausa automática (al entrar humano / tope turnos / palabra clave) por conversación
ALTER TABLE conversations ADD COLUMN ai_preseller_paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN ai_preseller_turns_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN ai_preseller_last_reply_at TEXT;
ALTER TABLE conversations ADD COLUMN ai_preseller_handoff_reason TEXT;

-- 3. Historial persistido de Auditorías Comerciales IA (evita re-consumir Neurons al consultar)
CREATE TABLE IF NOT EXISTS ai_chat_audits (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  scope TEXT NOT NULL DEFAULT 'batch',
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  period_days INTEGER NOT NULL DEFAULT 30,
  analyzed_conversations INTEGER NOT NULL DEFAULT 0,
  overall_score INTEGER NOT NULL DEFAULT 0,
  summary_text TEXT NOT NULL DEFAULT '',
  top_objections_json TEXT NOT NULL DEFAULT '[]',
  rep_coaching_json TEXT NOT NULL DEFAULT '[]',
  findings_json TEXT NOT NULL DEFAULT '[]',
  model_used TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_audits_tenant_created
  ON ai_chat_audits(tenant_id, created_at DESC);
