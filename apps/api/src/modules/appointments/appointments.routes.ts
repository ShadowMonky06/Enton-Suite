import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireModule,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const appointmentStatusEnum = z.enum([
  'scheduled',
  'confirmed',
  'completed',
  'no_show',
  'cancelled',
]);

const createAppointmentSchema = z.object({
  title: z.string().min(2, 'El asunto de la cita es obligatorio.').max(140),
  contact_id: z.string().nullable().optional(),
  deal_id: z.string().nullable().optional(),
  assigned_to_user_id: z.string().nullable().optional(),
  starts_at: z.string().min(10, 'Fecha y hora de inicio requeridas.'),
  ends_at: z.string().min(10).optional(),
  status: appointmentStatusEnum.default('scheduled'),
  location_or_link: z.string().max(240).nullable().optional(),
  notes: z.string().max(1000).default(''),
});

const patchAppointmentSchema = createAppointmentSchema.partial();

const patchStatusSchema = z.object({
  status: appointmentStatusEnum,
});

function defaultEndIso(startsAt: string): string {
  const normalized = startsAt.includes('T')
    ? startsAt
    : startsAt.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return startsAt;
  d.setMinutes(d.getMinutes() + 45);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export const appointmentsRoutes = new Hono<AppEnv>();

appointmentsRoutes.use(
  '*',
  requireAuth,
  requireTenantContext,
  requireModule('appointments')
);

appointmentsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const from = c.req.query('from')?.trim();
  const to = c.req.query('to')?.trim();
  const status = c.req.query('status')?.trim();
  const assignedParam = c.req.query('assigned_to_user_id')?.trim();
  const assignedTo = repRestricted
    ? user.userId
    : assignedParam === 'me'
      ? user.userId
      : assignedParam;

  const whereParts = ['a.tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (from) {
    whereParts.push('substr(a.starts_at, 1, 10) >= ?');
    params.push(from);
  }
  if (to) {
    whereParts.push('substr(a.starts_at, 1, 10) <= ?');
    params.push(to);
  }
  if (status && status !== 'all') {
    whereParts.push('a.status = ?');
    params.push(status);
  }
  if (assignedTo) {
    whereParts.push('a.assigned_to_user_id = ?');
    params.push(assignedTo);
  }

  const [listRes, tenantRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT a.*,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone AS contact_phone,
              ct.whatsapp_username AS contact_whatsapp_username,
              ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
              ct.email AS contact_email,
              d.title AS deal_title,
              u.name AS assigned_to_name
       FROM appointments a
       LEFT JOIN contacts ct ON ct.id = a.contact_id AND ct.tenant_id = a.tenant_id
       LEFT JOIN deals d ON d.id = a.deal_id AND d.tenant_id = a.tenant_id
       LEFT JOIN users u ON u.id = a.assigned_to_user_id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY a.starts_at ASC
       LIMIT 200`
    )
      .bind(...params)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT slug FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ slug: string }>(),
  ]);

  const rows = listRes.results;
  const completed = rows.filter((r) => r.status === 'completed').length;
  const noShow = rows.filter((r) => r.status === 'no_show').length;
  const decided = completed + noShow;

  return c.json({
    tenant_slug: tenantRow?.slug ?? '',
    appointments: rows,
    summary: {
      total: rows.length,
      upcoming: rows.filter(
        (r) => r.status === 'scheduled' || r.status === 'confirmed'
      ).length,
      completed,
      no_show: noShow,
      attendance_rate_pct:
        decided > 0 ? Math.round((completed / decided) * 1000) / 10 : null,
    },
  });
});

appointmentsRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createAppointmentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de cita inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const id = createId('apt');
  const startsAt = d.starts_at.replace('T', ' ').slice(0, 19);
  const endsAt = (d.ends_at ? d.ends_at.replace('T', ' ').slice(0, 19) : defaultEndIso(startsAt));
  const assignedTo =
    d.assigned_to_user_id !== undefined
      ? d.assigned_to_user_id
      : user.role === 'AGENCY_ADMIN'
        ? null
        : user.userId;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO appointments
         (id, tenant_id, title, contact_id, deal_id, assigned_to_user_id, starts_at, ends_at, status, location_or_link, notes, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id,
      tenantId,
      d.title.trim(),
      d.contact_id || null,
      d.deal_id || null,
      assignedTo,
      startsAt,
      endsAt,
      d.status,
      d.location_or_link?.trim() || null,
      d.notes.trim(),
      user.userId
    ),
    c.env.DB.prepare(
      `INSERT INTO activities
         (id, tenant_id, type, title, body, due_at, completed_at, actor_user_id, assigned_to_user_id, contact_id, deal_id)
       VALUES (?, ?, 'meeting', ?, ?, ?, datetime('now'), ?, ?, ?, ?)`
    ).bind(
      createId('act'),
      tenantId,
      `Cita agendada: ${d.title.trim()}`,
      `Programada para ${startsAt}${d.location_or_link ? ` · ${d.location_or_link}` : ''}.`,
      startsAt,
      user.userId,
      assignedTo,
      d.contact_id || null,
      d.deal_id || null
    ),
  ]);

  apiLogger.info('APPOINTMENTS', 'APPOINTMENT_CREATED', {
    tenant_id: tenantId,
    appointment_id: id,
    starts_at: startsAt,
  });

  return c.json({ id }, 201);
});

appointmentsRoutes.patch('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchAppointmentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de cita inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM appointments WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Cita no encontrada.' }, 404);
  }
  if (repRestricted && existing.assigned_to_user_id !== user.userId) {
    return c.json({ error: 'Solo puedes editar tus propias citas.' }, 403);
  }

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE appointments
     SET title = ?, contact_id = ?, deal_id = ?, assigned_to_user_id = ?,
         starts_at = ?, ends_at = ?, status = ?, location_or_link = ?, notes = ?,
         updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.title?.trim() ?? existing.title,
      d.contact_id !== undefined ? d.contact_id : existing.contact_id,
      d.deal_id !== undefined ? d.deal_id : existing.deal_id,
      repRestricted
        ? existing.assigned_to_user_id
        : d.assigned_to_user_id !== undefined
          ? d.assigned_to_user_id
          : existing.assigned_to_user_id,
      d.starts_at ? d.starts_at.replace('T', ' ').slice(0, 19) : existing.starts_at,
      d.ends_at ? d.ends_at.replace('T', ' ').slice(0, 19) : existing.ends_at,
      d.status ?? existing.status,
      d.location_or_link !== undefined
        ? d.location_or_link?.trim() || null
        : existing.location_or_link,
      d.notes !== undefined ? d.notes.trim() : existing.notes,
      id,
      tenantId
    )
    .run();

  return c.json({ ok: true, id });
});

appointmentsRoutes.patch('/:id/status', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchStatusSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Estado de cita inválido.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, assigned_to_user_id FROM appointments WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .first<{ id: string; assigned_to_user_id: string | null }>();
  if (!existing) {
    return c.json({ error: 'Cita no encontrada.' }, 404);
  }
  if (repRestricted && existing.assigned_to_user_id !== user.userId) {
    return c.json({ error: 'Solo puedes actualizar tus propias citas.' }, 403);
  }

  await c.env.DB.prepare(
    `UPDATE appointments SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
  )
    .bind(parsed.data.status, id, tenantId)
    .run();

  return c.json({ ok: true, id, status: parsed.data.status });
});

appointmentsRoutes.delete('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const id = c.req.param('id');

  const res = repRestricted
    ? await c.env.DB.prepare(
        'DELETE FROM appointments WHERE id = ? AND tenant_id = ? AND assigned_to_user_id = ?'
      )
        .bind(id, tenantId, user.userId)
        .run()
    : await c.env.DB.prepare(
        'DELETE FROM appointments WHERE id = ? AND tenant_id = ?'
      )
        .bind(id, tenantId)
        .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Cita no encontrada.' }, 404);
  }
  return c.json({ ok: true, id });
});
