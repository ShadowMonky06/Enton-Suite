-- ============================================================================
-- Enton Suite — Migración 0017: Constructor Visual Multi-Paso estilo GHL
-- - steps_json en automation_workflows (secuencia ordenada de nodos: WhatsApp, Condición, Espera, Tarea, Nota, Webhook)
-- - steps_trace_json en workflow_executions (traza exacta paso a paso de cada ejecución)
-- ============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE automation_workflows ADD COLUMN steps_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE workflow_executions ADD COLUMN steps_trace_json TEXT NOT NULL DEFAULT '[]';
