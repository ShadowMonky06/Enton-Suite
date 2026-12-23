import { Hono } from 'hono';
import { z } from 'zod';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireModule,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const createProductSchema = z.object({
  sku: z.string().max(40).nullable().optional(),
  name: z.string().min(2, 'El nombre del producto o servicio es obligatorio.').max(140),
  description: z.string().max(600).default(''),
  category: z.string().max(60).default('General'),
  unit_price_cents: z.number().int().nonnegative(),
  currency: z.string().min(3).max(5).optional(),
  active: z.boolean().default(true),
});

const patchProductSchema = createProductSchema.partial();

const addDealItemSchema = z.object({
  product_id: z.string().nullable().optional(),
  description: z.string().min(1, 'La descripción del ítem es obligatoria.').max(200),
  quantity: z.number().positive().default(1),
  unit_price_cents: z.number().int().nonnegative(),
  discount_pct: z.number().min(0).max(100).default(0),
  sync_deal_amount: z.boolean().default(true),
});

const createPaymentSchema = z.object({
  amount_cents: z.number().int().positive('El monto del abono debe ser mayor a 0.'),
  payment_method: z
    .enum(['YAPE_PLIN', 'TRANSFER', 'CARD', 'CASH', 'LINK', 'OTHER'])
    .default('YAPE_PLIN'),
  reference_code: z.string().max(80).nullable().optional(),
  paid_at: z.string().optional(),
  notes: z.string().max(400).default(''),
});

export const catalogRoutes = new Hono<AppEnv>();

catalogRoutes.use('*', requireAuth, requireTenantContext, requireModule('catalog'));

// --- PRODUCTOS / SERVICIOS ---

catalogRoutes.get('/products', async (c) => {
  const tenantId = c.get('tenantId');
  const q = c.req.query('q')?.trim();
  const includeInactive = c.req.query('include_inactive') === '1';

  const whereParts = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];

  if (!includeInactive) {
    whereParts.push('active = 1');
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    whereParts.push(
      `(lower(name) LIKE ? OR lower(COALESCE(sku, '')) LIKE ? OR lower(category) LIKE ? OR lower(description) LIKE ?)`
    );
    params.push(like, like, like, like);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM products
     WHERE ${whereParts.join(' AND ')}
     ORDER BY active DESC, category ASC, name ASC`
  )
    .bind(...params)
    .all<Record<string, unknown>>();

  return c.json({
    products: results.map((p) => ({
      ...p,
      active: Number(p.active ?? 1) === 1,
    })),
  });
});

catalogRoutes.post('/products', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de producto inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ currency: string }>();

  const d = parsed.data;
  const id = createId('prd');
  const currency = (d.currency || tenantRow?.currency || 'USD').toUpperCase();

  await c.env.DB.prepare(
    `INSERT INTO products (id, tenant_id, sku, name, description, category, unit_price_cents, currency, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      d.sku?.trim() || null,
      d.name.trim(),
      d.description.trim(),
      d.category.trim() || 'General',
      d.unit_price_cents,
      currency,
      d.active ? 1 : 0
    )
    .run();

  return c.json({ id }, 201);
});

catalogRoutes.patch('/products/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const productId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchProductSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM products WHERE id = ? AND tenant_id = ?'
  )
    .bind(productId, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Producto no encontrado.' }, 404);
  }

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE products
     SET sku = ?, name = ?, description = ?, category = ?,
         unit_price_cents = ?, currency = ?, active = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.sku !== undefined ? d.sku?.trim() || null : existing.sku,
      d.name?.trim() ?? existing.name,
      d.description !== undefined ? d.description.trim() : existing.description,
      d.category?.trim() ?? existing.category,
      d.unit_price_cents ?? existing.unit_price_cents,
      d.currency?.toUpperCase() ?? existing.currency,
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      productId,
      tenantId
    )
    .run();

  return c.json({ ok: true, id: productId });
});

catalogRoutes.delete('/products/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const productId = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM products WHERE id = ? AND tenant_id = ?'
  )
    .bind(productId, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Producto no encontrado.' }, 404);
  }
  return c.json({ ok: true, id: productId });
});

// --- ÍTEMS DE COTIZACIÓN EN NEGOCIOS ---

catalogRoutes.get('/deals/:dealId/items', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('dealId');

  const deal = await c.env.DB.prepare(
    'SELECT id, owner_id FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(dealId, tenantId)
    .first<{ id: string; owner_id: string | null }>();
  if (!deal) return c.json({ error: 'Negocio no encontrado.' }, 404);
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Sin acceso a este negocio.' }, 403);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT di.*, pr.sku AS product_sku, pr.name AS product_name
     FROM deal_items di
     LEFT JOIN products pr ON pr.id = di.product_id AND pr.tenant_id = di.tenant_id
     WHERE di.tenant_id = ? AND di.deal_id = ?
     ORDER BY di.position ASC, di.created_at ASC`
  )
    .bind(tenantId, dealId)
    .all();

  return c.json({ items: results });
});

catalogRoutes.post('/deals/:dealId/items', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('dealId');
  const body = await c.req.json().catch(() => null);
  const parsed = addDealItemSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Ítem inválido.' },
      400
    );
  }

  const deal = await c.env.DB.prepare(
    'SELECT id, owner_id FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(dealId, tenantId)
    .first<{ id: string; owner_id: string | null }>();
  if (!deal) return c.json({ error: 'Negocio no encontrado.' }, 404);
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes modificar tus propios negocios.' }, 403);
  }

  const d = parsed.data;
  const lineTotalCents = Math.max(
    0,
    Math.round(d.quantity * d.unit_price_cents * (1 - d.discount_pct / 100))
  );
  const maxPosRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(position), -1) AS max_pos FROM deal_items WHERE tenant_id = ? AND deal_id = ?'
  )
    .bind(tenantId, dealId)
    .first<{ max_pos: number }>();

  const id = createId('di');
  await c.env.DB.prepare(
    `INSERT INTO deal_items
       (id, tenant_id, deal_id, product_id, description, quantity, unit_price_cents, discount_pct, line_total_cents, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      dealId,
      d.product_id || null,
      d.description.trim(),
      d.quantity,
      d.unit_price_cents,
      d.discount_pct,
      lineTotalCents,
      Number(maxPosRow?.max_pos ?? -1) + 1
    )
    .run();

  let syncedAmountCents: number | null = null;
  if (d.sync_deal_amount) {
    const sumRow = await c.env.DB.prepare(
      'SELECT COALESCE(SUM(line_total_cents), 0) AS total FROM deal_items WHERE tenant_id = ? AND deal_id = ?'
    )
      .bind(tenantId, dealId)
      .first<{ total: number }>();
    syncedAmountCents = Number(sumRow?.total ?? 0);
    await c.env.DB.prepare(
      `UPDATE deals SET amount_cents = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
    )
      .bind(syncedAmountCents, dealId, tenantId)
      .run();
  }

  return c.json(
    { id, line_total_cents: lineTotalCents, synced_amount_cents: syncedAmountCents },
    201
  );
});

catalogRoutes.delete('/deals/:dealId/items/:itemId', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('dealId');
  const itemId = c.req.param('itemId');
  const syncDealAmount = c.req.query('sync_deal_amount') !== '0';

  const deal = await c.env.DB.prepare(
    'SELECT id, owner_id FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(dealId, tenantId)
    .first<{ id: string; owner_id: string | null }>();
  if (!deal) return c.json({ error: 'Negocio no encontrado.' }, 404);
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes modificar tus propios negocios.' }, 403);
  }

  const res = await c.env.DB.prepare(
    'DELETE FROM deal_items WHERE id = ? AND deal_id = ? AND tenant_id = ?'
  )
    .bind(itemId, dealId, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Ítem no encontrado.' }, 404);
  }

  if (syncDealAmount) {
    const sumRow = await c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt, COALESCE(SUM(line_total_cents), 0) AS total FROM deal_items WHERE tenant_id = ? AND deal_id = ?'
    )
      .bind(tenantId, dealId)
      .first<{ cnt: number; total: number }>();
    if (Number(sumRow?.cnt ?? 0) > 0) {
      await c.env.DB.prepare(
        `UPDATE deals SET amount_cents = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
      )
        .bind(Number(sumRow?.total ?? 0), dealId, tenantId)
        .run();
    }
  }

  return c.json({ ok: true, id: itemId });
});

// --- REGISTRO DE ABONOS Y PAGOS PARCIALES ---

catalogRoutes.get('/deals/:dealId/payments', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('dealId');

  const deal = await c.env.DB.prepare(
    'SELECT id, owner_id, amount_cents, currency FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(dealId, tenantId)
    .first<{ id: string; owner_id: string | null; amount_cents: number; currency: string }>();
  if (!deal) return c.json({ error: 'Negocio no encontrado.' }, 404);
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Sin acceso a este negocio.' }, 403);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT dp.*, u.name AS recorded_by_name
     FROM deal_payments dp
     LEFT JOIN users u ON u.id = dp.recorded_by_user_id
     WHERE dp.tenant_id = ? AND dp.deal_id = ?
     ORDER BY dp.paid_at DESC, dp.created_at DESC`
  )
    .bind(tenantId, dealId)
    .all<Record<string, unknown>>();

  const paidCents = results.reduce((sum, p) => sum + Number(p.amount_cents ?? 0), 0);

  return c.json({
    payments: results,
    paid_cents: paidCents,
    balance_cents: Math.max(0, Number(deal.amount_cents) - paidCents),
  });
});

catalogRoutes.post('/deals/:dealId/payments', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('dealId');
  const body = await c.req.json().catch(() => null);
  const parsed = createPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Datos de pago inválidos.' },
      400
    );
  }

  const deal = await c.env.DB.prepare(
    'SELECT id, title, owner_id, company_id, primary_contact_id, currency FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(dealId, tenantId)
    .first<{
      id: string;
      title: string;
      owner_id: string | null;
      company_id: string | null;
      primary_contact_id: string | null;
      currency: string;
    }>();
  if (!deal) return c.json({ error: 'Negocio no encontrado.' }, 404);
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes registrar pagos en tus propios negocios.' }, 403);
  }

  const d = parsed.data;
  const id = createId('pay');
  const paidAt = d.paid_at?.trim() || new Date().toISOString().replace('T', ' ').slice(0, 19);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO deal_payments
         (id, tenant_id, deal_id, amount_cents, currency, payment_method, reference_code, paid_at, notes, recorded_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id,
      tenantId,
      dealId,
      d.amount_cents,
      deal.currency,
      d.payment_method,
      d.reference_code?.trim() || null,
      paidAt,
      d.notes.trim(),
      user.userId
    ),
    c.env.DB.prepare(
      `INSERT INTO activities
         (id, tenant_id, type, title, body, completed_at, actor_user_id, company_id, contact_id, deal_id)
       VALUES (?, ?, 'system_event', ?, ?, datetime('now'), ?, ?, ?, ?)`
    ).bind(
      createId('act'),
      tenantId,
      `Abono registrado (${deal.currency} ${(d.amount_cents / 100).toFixed(2)})`,
      `${user.name} registró un pago vía ${d.payment_method}${d.reference_code ? ` · Ref: ${d.reference_code}` : ''}.${d.notes ? ` ${d.notes}` : ''}`,
      user.userId,
      deal.company_id,
      deal.primary_contact_id,
      dealId
    ),
  ]);

  apiLogger.info('CATALOG', 'PAYMENT_RECORDED', {
    tenant_id: tenantId,
    deal_id: dealId,
    payment_id: id,
    amount_cents: d.amount_cents,
  });

  return c.json({ id }, 201);
});

catalogRoutes.delete('/deals/:dealId/payments/:paymentId', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const dealId = c.req.param('dealId');
  const paymentId = c.req.param('paymentId');

  const res = await c.env.DB.prepare(
    'DELETE FROM deal_payments WHERE id = ? AND deal_id = ? AND tenant_id = ?'
  )
    .bind(paymentId, dealId, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Pago no encontrado.' }, 404);
  }
  return c.json({ ok: true, id: paymentId });
});
