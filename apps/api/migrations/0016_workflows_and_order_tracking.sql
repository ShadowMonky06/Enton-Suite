-- ============================================================================
-- Enton Suite — Migración 0016: Flujos de Trabajo (Workflows) y Link Público de Seguimiento
-- - tracking_token en deal_offer_sales para seguimiento white-label /track/:token
-- - automation_workflows (disparadores CRM + WhatsApp texto/plantilla Meta + tareas + webhooks)
-- - workflow_executions (bitácora auditable de ejecuciones y deduplicación de recompra)
-- ============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE deal_offer_sales ADD COLUMN tracking_token TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_deal_offer_sales_tracking_token
  ON deal_offer_sales (tracking_token)
  WHERE tracking_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS automation_workflows (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  trigger_event TEXT NOT NULL CHECK (
    trigger_event IN (
      'deal_won',
      'fulfillment_shipped',
      'fulfillment_delivered',
      'fulfillment_returned',
      'lead_created',
      'repurchase_window'
    )
  ),
  delay_days INTEGER NOT NULL DEFAULT 0 CHECK (delay_days >= 0),
  action_type TEXT NOT NULL CHECK (
    action_type IN ('whatsapp_message', 'create_task', 'webhook')
  ),
  whatsapp_mode TEXT NOT NULL DEFAULT 'text' CHECK (
    whatsapp_mode IN ('text', 'meta_template')
  ),
  message_template TEXT NOT NULL DEFAULT '',
  meta_template_name TEXT,
  meta_template_language TEXT NOT NULL DEFAULT 'es',
  meta_template_params_json TEXT NOT NULL DEFAULT '[]',
  task_title_template TEXT NOT NULL DEFAULT '',
  task_due_hours INTEGER NOT NULL DEFAULT 24 CHECK (task_due_hours >= 1),
  webhook_url TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  auto_send_whatsapp INTEGER NOT NULL DEFAULT 1 CHECK (auto_send_whatsapp IN (0, 1)),
  executions_count INTEGER NOT NULL DEFAULT 0,
  last_executed_at TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workflows_tenant_trigger
  ON automation_workflows (tenant_id, trigger_event, active);

CREATE TABLE IF NOT EXISTS workflow_executions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES automation_workflows(id) ON DELETE CASCADE,
  workflow_name_snapshot TEXT NOT NULL,
  trigger_event TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  contact_id TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  rendered_message TEXT NOT NULL DEFAULT '',
  delivery_channel TEXT NOT NULL DEFAULT 'whatsapp',
  status TEXT NOT NULL CHECK (
    status IN ('sent', 'ready_manual', 'task_created', 'failed', 'skipped')
  ),
  external_message_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workflow_execs_tenant_created
  ON workflow_executions (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_execs_dedup
  ON workflow_executions (tenant_id, workflow_id, entity_id);
