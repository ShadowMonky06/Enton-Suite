import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import { createId } from '../../lib/ids';
import { hashPassword } from '../../lib/password';
import { checkTenantSeatCapacity } from '../../lib/saas-plans';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const createMemberSchema = z.object({
  name: z.string().min(2, 'Nombre requerido.'),
  email: z.string().email('Correo inválido.'),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.'),
  role: z.enum(['CLIENT_OWNER', 'CLIENT_MEMBER']).default('CLIENT_MEMBER'),
  role_label: z.string().default('Asesor Comercial'),
});

const patchMemberSchema = z.object({
  name: z.string().min(2).optional(),
  role: z.enum(['CLIENT_OWNER', 'CLIENT_MEMBER']).optional(),
  role_label: z.string().optional(),
  active: z.boolean().optional(),
});

const resetPasswordSchema = z.object({
  new_password: z
    .string()
    .min(8, 'La nueva contraseña debe tener al menos 8 caracteres.'),
});

export const teamRoutes = new Hono<AppEnv>();

teamRoutes.use('*', requireAuth, requireTenantContext);

/**
 * Devuelve miembros del equipo del tenant actual.
 * - Por defecto devuelve solo activos (para dropdowns de asignación).
 * - Con `?include_inactive=1` devuelve todos (para gestión de equipo).
 */
teamRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const includeInactive = c.req.query('include_inactive') === '1';

  const sql = includeInactive
    ? `SELECT id, name, email, role, role_label, active, created_at
       FROM users
       WHERE tenant_id = ? AND role != 'AGENCY_ADMIN'
       ORDER BY active DESC, name ASC`
    : `SELECT id, name, email, role, role_label, active, created_at
       FROM users
       WHERE tenant_id = ? AND active = 1 AND role != 'AGENCY_ADMIN'
       ORDER BY name ASC`;

  const { results } = await c.env.DB.prepare(sql)
    .bind(tenantId)
    .all<Record<string, unknown>>();

  return c.json({
    members: results.map((m) => ({
      ...m,
      active: m.active === 1,
    })),
  });
});

teamRoutes.post('/members', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const actor = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createMemberSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Datos inválidos.' },
      400
    );
  }

  const d = parsed.data;
  const emailNorm = d.email.trim().toLowerCase();
  const exists = await c.env.DB.prepare(
    'SELECT id FROM users WHERE lower(email) = ?'
  )
    .bind(emailNorm)
    .first();
  if (exists) {
    return c.json({ error: 'Ya existe un usuario con ese correo.' }, 409);
  }

  // Validar límite real de asientos del plan SaaS del tenant
  const capacity = await checkTenantSeatCapacity(c.env.DB, tenantId);
  if (!capacity.allowed) {
    return c.json(
      {
        error: `Tu plan ${capacity.plan} permite hasta ${capacity.maxUsers} usuarios activos (${capacity.activeUsers}/${capacity.maxUsers}). Solicita ampliación de asientos a tu agencia.`,
        code: 'PLAN_SEAT_LIMIT_REACHED',
        active_users: capacity.activeUsers,
        max_users: capacity.maxUsers,
      },
      403
    );
  }

  const tenant = await c.env.DB.prepare(
    'SELECT enabled_modules FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ enabled_modules: string }>();

  const id = createId('usr');
  const passwordHash = await hashPassword(d.password);

  await c.env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  )
    .bind(
      id,
      emailNorm,
      passwordHash,
      d.name.trim(),
      d.role,
      d.role_label.trim(),
      tenantId,
      tenant?.enabled_modules ?? '["dashboard","inbox","contacts","pipeline","tasks"]'
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: actor.userId,
    category: 'USER',
    event: 'TEAM_MEMBER_CREATED',
    message: `${actor.name} agregó a ${d.name.trim()} (${emailNorm}) al equipo.`,
  });

  return c.json({ id, email: emailNorm }, 201);
});

teamRoutes.patch('/members/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const memberId = c.req.param('id');
  const actor = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = patchMemberSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, name, role, role_label, active
     FROM users
     WHERE id = ? AND tenant_id = ? AND role != 'AGENCY_ADMIN'`
  )
    .bind(memberId, tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Miembro no encontrado en esta empresa.' }, 404);
  }

  if (memberId === actor.userId && parsed.data.active === false) {
    return c.json({ error: 'No puedes desactivar tu propia cuenta.' }, 400);
  }

  const d = parsed.data;
  const nextActive =
    typeof d.active === 'boolean' ? (d.active ? 1 : 0) : Number(existing.active);

  // Si se está reactivando un miembro inactivo, verificar límite de asientos del plan
  if (Number(existing.active) === 0 && nextActive === 1) {
    const capacity = await checkTenantSeatCapacity(c.env.DB, tenantId);
    if (!capacity.allowed) {
      return c.json(
        {
          error: `Tu plan ${capacity.plan} permite hasta ${capacity.maxUsers} usuarios activos (${capacity.activeUsers}/${capacity.maxUsers}). Solicita ampliación de asientos a tu agencia.`,
          code: 'PLAN_SEAT_LIMIT_REACHED',
          active_users: capacity.activeUsers,
          max_users: capacity.maxUsers,
        },
        403
      );
    }
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE users
       SET name = ?, role = ?, role_label = ?, active = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      d.name?.trim() ?? existing.name,
      d.role ?? existing.role,
      d.role_label?.trim() ?? existing.role_label,
      nextActive,
      memberId,
      tenantId
    ),
  ];

  if (nextActive === 0) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
      ).bind(memberId)
    );
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, id: memberId });
});

teamRoutes.patch('/members/:id/password', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const memberId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Contraseña inválida.' },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT id FROM users WHERE id = ? AND tenant_id = ? AND role != 'AGENCY_ADMIN'`
  )
    .bind(memberId, tenantId)
    .first();

  if (!existing) {
    return c.json({ error: 'Miembro no encontrado en esta empresa.' }, 404);
  }

  const nextHash = await hashPassword(parsed.data.new_password);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
    ).bind(nextHash, memberId, tenantId),
    c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
    ).bind(memberId),
  ]);

  return c.json({ ok: true, id: memberId });
});
