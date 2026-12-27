import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const createTagSchema = z.object({
  name: z.string().min(1, 'Nombre de etiqueta requerido.').max(40),
  color: z.string().default('#6366f1'),
});

const assignTagSchema = z.object({
  tag_id: z.string().min(1),
  entity_type: z.enum(['company', 'contact', 'deal']),
  entity_id: z.string().min(1),
});

export const tagsRoutes = new Hono<AppEnv>();

tagsRoutes.use('*', requireAuth, requireTenantContext);

tagsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const { results } = await c.env.DB.prepare(
    `SELECT t.*,
            (SELECT COUNT(*) FROM entity_tags et WHERE et.tag_id = t.id AND et.tenant_id = t.tenant_id) AS usage_count
     FROM tags t
     WHERE t.tenant_id = ?
     ORDER BY t.name ASC`
  )
    .bind(tenantId)
    .all();

  return c.json({ tags: results });
});

tagsRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = createTagSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Etiqueta inválida.' },
      400
    );
  }

  const name = parsed.data.name.trim();
  const existing = await c.env.DB.prepare(
    'SELECT id FROM tags WHERE tenant_id = ? AND lower(name) = lower(?)'
  )
    .bind(tenantId, name)
    .first();

  if (existing) {
    return c.json({ error: 'Ya existe una etiqueta con ese nombre.' }, 409);
  }

  const id = createId('tag');
  await c.env.DB.prepare(
    'INSERT INTO tags (id, tenant_id, name, color) VALUES (?, ?, ?, ?)'
  )
    .bind(id, tenantId, name, parsed.data.color)
    .run();

  return c.json({ tag: { id, name, color: parsed.data.color } }, 201);
});

async function verifyEntityTagAccess(params: {
  db: D1Database;
  tenantId: string;
  entityType: 'company' | 'contact' | 'deal';
  entityId: string;
  repRestricted: boolean;
  userId: string;
}): Promise<'ok' | 'not_found' | 'forbidden'> {
  const table =
    params.entityType === 'company'
      ? 'companies'
      : params.entityType === 'contact'
        ? 'contacts'
        : 'deals';
  const row = await params.db
    .prepare(
      `SELECT id, owner_id FROM ${table} WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
    )
    .bind(params.entityId, params.tenantId)
    .first<{ id: string; owner_id: string | null }>();
  if (!row) return 'not_found';
  if (params.repRestricted && row.owner_id !== params.userId) return 'forbidden';
  return 'ok';
}

tagsRoutes.delete('/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const tagId = c.req.param('id');

  const res = await c.env.DB.prepare(
    'DELETE FROM tags WHERE id = ? AND tenant_id = ?'
  )
    .bind(tagId, tenantId)
    .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Etiqueta no encontrada.' }, 404);
  }

  return c.json({ ok: true, id: tagId });
});

tagsRoutes.post('/assign', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const body = await c.req.json().catch(() => null);
  const parsed = assignTagSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos de asignación inválidos.' }, 400);
  }

  const tag = await c.env.DB.prepare(
    'SELECT id FROM tags WHERE id = ? AND tenant_id = ?'
  )
    .bind(parsed.data.tag_id, tenantId)
    .first();
  if (!tag) {
    return c.json({ error: 'Etiqueta no encontrada.' }, 404);
  }

  const access = await verifyEntityTagAccess({
    db: c.env.DB,
    tenantId,
    entityType: parsed.data.entity_type,
    entityId: parsed.data.entity_id,
    repRestricted,
    userId: user.userId,
  });
  if (access === 'not_found') {
    return c.json({ error: 'Registro destino no encontrado.' }, 404);
  }
  if (access === 'forbidden') {
    return c.json({ error: 'Solo puedes etiquetar tus propios registros.' }, 403);
  }

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO entity_tags (tenant_id, tag_id, entity_type, entity_id)
     VALUES (?, ?, ?, ?)`
  )
    .bind(
      tenantId,
      parsed.data.tag_id,
      parsed.data.entity_type,
      parsed.data.entity_id
    )
    .run();

  return c.json({ ok: true }, 201);
});

tagsRoutes.delete('/assign', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const body = await c.req.json().catch(() => null);
  const parsed = assignTagSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos inválidos.' }, 400);
  }

  const access = await verifyEntityTagAccess({
    db: c.env.DB,
    tenantId,
    entityType: parsed.data.entity_type,
    entityId: parsed.data.entity_id,
    repRestricted,
    userId: user.userId,
  });
  if (access === 'forbidden') {
    return c.json({ error: 'Solo puedes modificar tus propios registros.' }, 403);
  }

  await c.env.DB.prepare(
    `DELETE FROM entity_tags
     WHERE tenant_id = ? AND tag_id = ? AND entity_type = ? AND entity_id = ?`
  )
    .bind(
      tenantId,
      parsed.data.tag_id,
      parsed.data.entity_type,
      parsed.data.entity_id
    )
    .run();

  return c.json({ ok: true });
});
