import { createId } from './ids';

export type AuditCategory = 'AUTH' | 'TENANT' | 'USER' | 'PIPELINE' | 'CRM';

export async function recordAuditLog(
  db: D1Database,
  params: {
    tenantId?: string | null;
    actorUserId?: string | null;
    category: AuditCategory;
    event: string;
    message: string;
    payload?: Record<string, unknown>;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, tenant_id, actor_user_id, category, event, message, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      createId('aud'),
      params.tenantId ?? null,
      params.actorUserId ?? null,
      params.category,
      params.event,
      params.message,
      params.payload ? JSON.stringify(params.payload) : null
    )
    .run();
}
