import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const activityTypeEnum = z.enum([
  'note',
  'call',
  'meeting',
  'email',
  'whatsapp',
  'task',
]);

const createActivitySchema = z.object({
  type: activityTypeEnum.default('note'),
  title: z.string().min(1, 'El título o asunto es obligatorio.'),
  body: z.string().default(''),
  due_at: z.string().nullable().optional(),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  assigned_to_user_id: z.string().nullable().optional(),
  company_id: z.string().nullable().optional(),
  contact_id: z.string().nullable().optional(),
  deal_id: z.string().nullable().optional(),
  completed: z.boolean().optional(),
});

const patchActivitySchema = createActivitySchema.partial();

export const activitiesRoutes = new Hono<AppEnv>();

activitiesRoutes.use('*', requireAuth, requireTenantContext);

activitiesRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const view = c.req.query('view')?.trim();
  const bucket = c.req.query('bucket')?.trim() || 'all';
  const type = c.req.query('type')?.trim();
  const companyId = c.req.query('company_id')?.trim();
  const contactId = c.req.query('contact_id')?.trim();
  const dealId = c.req.query('deal_id')?.trim();
  const assignedTo = c.req.query('assigned_to_user_id')?.trim();

  const whereParts = ['a.tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (view === 'my_tasks' || view === 'tasks') {
    const enabledModules = c.get('tenantEnabledModules') ?? [];
    if (user.role !== 'AGENCY_ADMIN' && !enabledModules.includes('tasks')) {
      return c.json(
        {
          error: 'El módulo "tasks" no está habilitado para esta empresa.',
          code: 'MODULE_DISABLED',
          module: 'tasks',
        },
        403
      );
    }
    whereParts.push("a.type = 'task'");
    if (repRestricted || (view === 'my_tasks' && user.role !== 'AGENCY_ADMIN')) {
      whereParts.push('a.assigned_to_user_id = ?');
      params.push(user.userId);
    } else if (assignedTo) {
      whereParts.push('a.assigned_to_user_id = ?');
      params.push(assignedTo);
    }

    const nowIso = new Date().toISOString();
    const todayPrefix = nowIso.slice(0, 10);

    if (bucket === 'overdue') {
      whereParts.push('a.completed_at IS NULL');
      whereParts.push('a.due_at IS NOT NULL');
      whereParts.push('substr(a.due_at, 1, 10) < ?');
      params.push(todayPrefix);
    } else if (bucket === 'today') {
      whereParts.push('a.completed_at IS NULL');
      whereParts.push('substr(a.due_at, 1, 10) = ?');
      params.push(todayPrefix);
    } else if (bucket === 'upcoming') {
      whereParts.push('a.completed_at IS NULL');
      whereParts.push('(a.due_at IS NULL OR substr(a.due_at, 1, 10) > ?)');
      params.push(todayPrefix);
    } else if (bucket === 'completed') {
      whereParts.push('a.completed_at IS NOT NULL');
    } else if (bucket === 'pending') {
      whereParts.push('a.completed_at IS NULL');
    }
  } else {
    if (type) {
      whereParts.push('a.type = ?');
      params.push(type);
    }
    if (repRestricted) {
      whereParts.push('(a.assigned_to_user_id = ? OR a.actor_user_id = ?)');
      params.push(user.userId, user.userId);
    } else if (assignedTo) {
      whereParts.push('a.assigned_to_user_id = ?');
      params.push(assignedTo);
    }
  }

  if (companyId) {
    whereParts.push('a.company_id = ?');
    params.push(companyId);
  }
  if (contactId) {
    whereParts.push('a.contact_id = ?');
    params.push(contactId);
  }
  if (dealId) {
    whereParts.push('a.deal_id = ?');
    params.push(dealId);
  }

  const orderBy =
    view === 'my_tasks' || view === 'tasks'
      ? 'CASE WHEN a.completed_at IS NULL THEN 0 ELSE 1 END, COALESCE(a.due_at, "9999-12-31") ASC, a.created_at DESC'
      : 'a.created_at DESC';

  const { results } = await c.env.DB.prepare(
    `SELECT a.*,
            actor.name AS actor_name,
            assignee.name AS assigned_to_name,
            cp.name AS company_name,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
            d.title AS deal_title
     FROM activities a
     LEFT JOIN users actor ON actor.id = a.actor_user_id
     LEFT JOIN users assignee ON assignee.id = a.assigned_to_user_id
     LEFT JOIN companies cp ON cp.id = a.company_id AND cp.tenant_id = a.tenant_id
     LEFT JOIN contacts ct ON ct.id = a.contact_id AND ct.tenant_id = a.tenant_id
     LEFT JOIN deals d ON d.id = a.deal_id AND d.tenant_id = a.tenant_id
     WHERE ${whereParts.join(' AND ')}
     ORDER BY ${orderBy}
     LIMIT 150`
  )
    .bind(...params)
    .all();

  return c.json({ activities: results });
});

activitiesRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createActivitySchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message || 'Datos de actividad inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  let companyId = d.company_id ?? null;
  let contactId = d.contact_id ?? null;
  const dealId = d.deal_id ?? null;

  // Auto-enriquecer vínculos B2B si viene deal_id o contact_id
  if (dealId) {
    const deal = await c.env.DB.prepare(
      'SELECT id, company_id, primary_contact_id FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
    )
      .bind(dealId, tenantId)
      .first<{
        id: string;
        company_id: string | null;
        primary_contact_id: string | null;
      }>();
    if (!deal) {
      return c.json({ error: 'Negocio asociado no encontrado.' }, 404);
    }
    if (!companyId && deal.company_id) companyId = deal.company_id;
    if (!contactId && deal.primary_contact_id) contactId = deal.primary_contact_id;
  }

  if (contactId && !companyId) {
    const ct = await c.env.DB.prepare(
      'SELECT company_id FROM contacts WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
    )
      .bind(contactId, tenantId)
      .first<{ company_id: string | null }>();
    if (ct?.company_id) companyId = ct.company_id;
  }

  const id = createId('act');
  const isCompletedByDefault =
    d.completed !== undefined ? d.completed : d.type !== 'task';
  const completedAt = isCompletedByDefault ? new Date().toISOString() : null;
  const assignedTo =
    d.assigned_to_user_id !== undefined
      ? d.assigned_to_user_id
      : user.role === 'AGENCY_ADMIN'
        ? null
        : user.userId;

  await c.env.DB.prepare(
    `INSERT INTO activities (
       id, tenant_id, type, title, body, due_at, completed_at, priority,
       actor_user_id, assigned_to_user_id, company_id, contact_id, deal_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      d.type,
      d.title.trim(),
      d.body.trim(),
      d.due_at || null,
      completedAt,
      d.priority,
      user.userId,
      assignedTo,
      companyId,
      contactId,
      dealId
    )
    .run();

  const created = await c.env.DB.prepare(
    `SELECT a.*, actor.name AS actor_name, assignee.name AS assigned_to_name,
            cp.name AS company_name,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
            d.title AS deal_title
     FROM activities a
     LEFT JOIN users actor ON actor.id = a.actor_user_id
     LEFT JOIN users assignee ON assignee.id = a.assigned_to_user_id
     LEFT JOIN companies cp ON cp.id = a.company_id AND cp.tenant_id = a.tenant_id
     LEFT JOIN contacts ct ON ct.id = a.contact_id AND ct.tenant_id = a.tenant_id
     LEFT JOIN deals d ON d.id = a.deal_id AND d.tenant_id = a.tenant_id
     WHERE a.id = ? AND a.tenant_id = ?`
  )
    .bind(id, tenantId)
    .first();

  return c.json({ activity: created ?? { id } }, 201);
});

activitiesRoutes.patch('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const activityId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchActivitySchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM activities WHERE id = ? AND tenant_id = ?'
  )
    .bind(activityId, tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Actividad no encontrada.' }, 404);
  }
  if (
    repRestricted &&
    existing.assigned_to_user_id !== user.userId &&
    existing.actor_user_id !== user.userId
  ) {
    return c.json(
      { error: 'Solo puedes modificar tus propias actividades.' },
      403
    );
  }

  const d = parsed.data;
  const nextCompletedAt =
    d.completed === undefined
      ? existing.completed_at
      : d.completed
        ? new Date().toISOString()
        : null;
  const nextAssignedTo = repRestricted
    ? existing.assigned_to_user_id
    : d.assigned_to_user_id !== undefined
      ? d.assigned_to_user_id
      : existing.assigned_to_user_id;

  await c.env.DB.prepare(
    `UPDATE activities
     SET title = ?, body = ?, due_at = ?, priority = ?, assigned_to_user_id = ?,
         completed_at = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.title?.trim() ?? existing.title,
      d.body !== undefined ? d.body.trim() : existing.body,
      d.due_at !== undefined ? d.due_at : existing.due_at,
      d.priority ?? existing.priority,
      nextAssignedTo,
      nextCompletedAt,
      activityId,
      tenantId
    )
    .run();

  return c.json({ ok: true, id: activityId });
});

activitiesRoutes.patch('/:id/complete', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const activityId = c.req.param('id');

  const existing = await c.env.DB.prepare(
    'SELECT id, completed_at, assigned_to_user_id, actor_user_id FROM activities WHERE id = ? AND tenant_id = ?'
  )
    .bind(activityId, tenantId)
    .first<{
      id: string;
      completed_at: string | null;
      assigned_to_user_id: string | null;
      actor_user_id: string | null;
    }>();

  if (!existing) {
    return c.json({ error: 'Actividad no encontrada.' }, 404);
  }
  if (
    repRestricted &&
    existing.assigned_to_user_id !== user.userId &&
    existing.actor_user_id !== user.userId
  ) {
    return c.json(
      { error: 'Solo puedes completar tus propias actividades.' },
      403
    );
  }

  const nextCompleted = existing.completed_at ? null : new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE activities SET completed_at = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
  )
    .bind(nextCompleted, activityId, tenantId)
    .run();

  return c.json({ ok: true, id: activityId, completed_at: nextCompleted });
});

activitiesRoutes.delete('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const activityId = c.req.param('id');

  const res = repRestricted
    ? await c.env.DB.prepare(
        `DELETE FROM activities
         WHERE id = ? AND tenant_id = ? AND type != 'system_event'
           AND (assigned_to_user_id = ? OR actor_user_id = ?)`
      )
        .bind(activityId, tenantId, user.userId, user.userId)
        .run()
    : await c.env.DB.prepare(
        `DELETE FROM activities WHERE id = ? AND tenant_id = ? AND type != 'system_event'`
      )
        .bind(activityId, tenantId)
        .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json(
      { error: 'Actividad no encontrada o no eliminable.' },
      404
    );
  }

  return c.json({ ok: true, id: activityId });
});
