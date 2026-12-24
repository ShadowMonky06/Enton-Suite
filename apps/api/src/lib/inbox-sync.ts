/**
 * Helper compartido para sincronización O(1) de la Bandeja de Alto Volumen
 * (300+ chats/día en campañas): cada mutación de conversación, mensaje o acuse
 * de lectura incrementa atómicamente `tenant_settings.inbox_version`, permitiendo
 * que `/api/v1/inbox/pulse` detecte cambios leyendo 1 sola fila en D1 por PK.
 */

export function buildBumpInboxVersionStmt(
  db: D1Database,
  tenantId: string
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE tenant_settings
       SET inbox_version = inbox_version + 1,
           inbox_last_event_at = datetime('now')
       WHERE tenant_id = ?`
    )
    .bind(tenantId);
}
