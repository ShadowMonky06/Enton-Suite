/**
 * Selecciona el siguiente asesor comercial activo del tenant siguiendo Round-Robin
 * determinístico cuando `round_robin_enabled = 1` en `tenant_settings`.
 */
export async function pickNextRoundRobinOwner(
  db: D1Database,
  tenantId: string
): Promise<string | null> {
  const settings = await db
    .prepare(
      `SELECT round_robin_enabled, last_assigned_user_id
       FROM tenant_settings
       WHERE tenant_id = ?`
    )
    .bind(tenantId)
    .first<{
      round_robin_enabled: number;
      last_assigned_user_id: string | null;
    }>();

  if (settings && settings.round_robin_enabled === 0) {
    return null;
  }

  const { results: activeUsers } = await db
    .prepare(
      `SELECT id
       FROM users
       WHERE tenant_id = ? AND active = 1 AND role IN ('CLIENT_OWNER', 'CLIENT_MEMBER')
       ORDER BY created_at ASC, id ASC`
    )
    .bind(tenantId)
    .all<{ id: string }>();

  if (activeUsers.length === 0) return null;

  const lastId = settings?.last_assigned_user_id ?? null;
  const lastIdx = lastId
    ? activeUsers.findIndex((u) => u.id === lastId)
    : -1;
  const nextUser = activeUsers[(lastIdx + 1) % activeUsers.length];

  await db
    .prepare(
      `UPDATE tenant_settings
       SET last_assigned_user_id = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`
    )
    .bind(nextUser.id, tenantId)
    .run();

  return nextUser.id;
}

