CREATE TABLE IF NOT EXISTS whatsapp_template_variable_maps (
  tenant_id TEXT NOT NULL,
  template_name TEXT NOT NULL,
  language TEXT NOT NULL,
  header_token TEXT,
  body_tokens_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, template_name, language)
);
