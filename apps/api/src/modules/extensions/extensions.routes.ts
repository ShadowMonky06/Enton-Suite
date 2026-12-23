import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  ENTON_CATALOG_REGISTRY,
  findCatalogItem,
} from '../../lib/catalog-registry';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AddonId, AppEnv, ExtensionId } from '../../types/env';

const createRequestSchema = z.object({
  item_id: z.string().min(2),
  client_notes: z.string().max(1200).default(''),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
});

export const extensionsRoutes = new Hono<AppEnv>();

extensionsRoutes.use('*', requireAuth, requireTenantContext);

/**
 * Catálogo completo de Extensiones (suites) y Add-Ons independientes,
 * enriquecido con el estado activo del tenant y su última petición a la Agencia.
 */
extensionsRoutes.get('/catalog', async (c) => {
  const tenantId = c.get('tenantId');
  const activeAddons = new Set<AddonId>(c.get('tenantActiveAddons') ?? []);
  const activeExtensions = new Set<ExtensionId>(
    c.get('tenantActiveExtensions') ?? []
  );

  const [reqsRes, tenantRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, item_type, item_id, item_name, requested_by_name, client_notes,
              priority, status, quoted_setup_cents, quoted_monthly_cents, currency,
              agency_notes, reviewed_at, created_at, updated_at
       FROM extension_requests
       WHERE tenant_id = ?
       ORDER BY created_at DESC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
  ]);

  const latestByItem = new Map<string, Record<string, unknown>>();
  for (const r of reqsRes.results) {
    const key = String(r.item_id);
    if (!latestByItem.has(key)) {
      latestByItem.set(key, r);
    }
  }

  const items = ENTON_CATALOG_REGISTRY.map((spec) => {
    const isActive =
      spec.item_type === 'extension'
        ? activeExtensions.has(spec.id as ExtensionId)
        : activeAddons.has(spec.id as AddonId);

    return {
      ...spec,
      is_active: isActive,
      latest_request: latestByItem.get(spec.id) ?? null,
    };
  });

  return c.json({
    currency: tenantRow?.currency ?? 'USD',
    active_extensions: Array.from(activeExtensions),
    active_addons: Array.from(activeAddons),
    items,
    requests: reqsRes.results,
  });
});

/**
 * Historial de peticiones enviadas por esta empresa a la Agencia.
 */
extensionsRoutes.get('/requests', async (c) => {
  const tenantId = c.get('tenantId');
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM extension_requests
     WHERE tenant_id = ?
     ORDER BY created_at DESC`
  )
    .bind(tenantId)
    .all();

  return c.json({ requests: results });
});

/**
 * Enviar una petición de evaluación / cotización de una Extensión o Add-On al Panel de Agencia.
 * Nunca activa el módulo directamente: requiere revisión y aprobación de la Agencia.
 */
extensionsRoutes.post('/requests', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Datos de solicitud inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const spec = findCatalogItem(parsed.data.item_id);
  if (!spec) {
    return c.json(
      { error: 'La extensión o Add-On solicitado no existe en el catálogo.' },
      404
    );
  }

  const activeAddons = new Set<AddonId>(c.get('tenantActiveAddons') ?? []);
  const activeExtensions = new Set<ExtensionId>(
    c.get('tenantActiveExtensions') ?? []
  );
  const alreadyActive =
    spec.item_type === 'extension'
      ? activeExtensions.has(spec.id as ExtensionId)
      : activeAddons.has(spec.id as AddonId);

  if (alreadyActive) {
    return c.json(
      { error: `"${spec.name}" ya se encuentra activo para tu empresa.` },
      409
    );
  }

  const openExisting = await c.env.DB.prepare(
    `SELECT id, status FROM extension_requests
     WHERE tenant_id = ? AND item_id = ? AND status IN ('pending', 'in_review', 'quoted')
     LIMIT 1`
  )
    .bind(tenantId, spec.id)
    .first<{ id: string; status: string }>();

  if (openExisting) {
    return c.json(
      {
        error: `Ya existe una solicitud abierta (${openExisting.status}) para "${spec.name}". La agencia está evaluándola.`,
      },
      409
    );
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT currency, name FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ currency: string; name: string }>();

  const reqId = createId('req');
  await c.env.DB.prepare(
    `INSERT INTO extension_requests (
       id, tenant_id, item_type, item_id, item_name,
       requested_by_user_id, requested_by_name, client_notes,
       priority, status, currency
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  )
    .bind(
      reqId,
      tenantId,
      spec.item_type,
      spec.id,
      spec.name,
      user.userId,
      user.name,
      parsed.data.client_notes.trim(),
      parsed.data.priority,
      tenantRow?.currency ?? 'USD'
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: user.userId,
    category: 'TENANT',
    event: 'EXTENSION_REQUEST_SUBMITTED',
    message: `${user.name} (${tenantRow?.name ?? tenantId}) solicitó evaluación de ${spec.item_type === 'extension' ? 'extensión' : 'Add-On'} "${spec.name}".`,
    payload: { request_id: reqId, item_id: spec.id, item_type: spec.item_type },
  });

  apiLogger.info('EXTENSIONS', 'REQUEST_CREATED', {
    tenant_id: tenantId,
    request_id: reqId,
    item_id: spec.id,
  });

  const created = await c.env.DB.prepare(
    'SELECT * FROM extension_requests WHERE id = ?'
  )
    .bind(reqId)
    .first();

  return c.json({ request: created }, 201);
});
