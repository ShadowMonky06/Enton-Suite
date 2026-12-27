import { Hono } from 'hono';
import { z } from 'zod';
import { dispatchDealPurchaseCapi } from '../../lib/deal-capi';
import {
  buildRevertStockStatementsForDeal,
  OfferSaleValidationError,
  prepareWonSaleStatements,
  shouldRequireOfferOnWon,
  wonSalePayloadSchema,
} from '../../lib/deal-offer-sales';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { hydrateMediaSummary, MediaCategory } from '../../lib/media-storage';
import { dispatchTenantNotification } from '../../lib/notifications-engine';
import { loadTenantTaxConfig } from '../../lib/profitability-engine';
import {
  buildPublicTrackingUrl,
  formatMoneySimple,
  triggerTenantWorkflows,
} from '../../lib/workflows-engine';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const sourceEnum = z.enum([
  'META',
  'GOOGLE',
  'TIKTOK',
  'WEB',
  'WHATSAPP',
  'LINKEDIN',
  'REFERRAL',
  'OUTBOUND',
  'MANUAL',
]);

const createDealSchema = z.object({
  title: z.string().min(2, 'El título del negocio es obligatorio.'),
  pipeline_id: z.string().min(1).optional(),
  stage_id: z.string().min(1).optional(),
  company_id: z.string().nullable().optional(),
  primary_contact_id: z.string().nullable().optional(),
  owner_id: z.string().nullable().optional(),
  amount_cents: z.number().int().min(0).max(100_000_000).default(0),
  currency: z.string().min(3).max(5).optional(),
  expected_close_date: z.string().nullable().optional(),
  source: sourceEnum.default('MANUAL'),
  lost_reason: z.string().nullable().optional(),
  custom_fields: z.record(z.unknown()).optional(),
});

const patchDealSchema = createDealSchema.partial();

const moveDealSchema = z.object({
  stage_id: z.string().min(1),
  position: z.number().int().nonnegative().default(0),
  lost_reason: z.string().nullable().optional(),
  won_sale: wonSalePayloadSchema.optional(),
});

export const dealsRoutes = new Hono<AppEnv>();

dealsRoutes.use('*', requireAuth, requireTenantContext);

dealsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const pipelineId = c.req.query('pipeline_id')?.trim();
  const stageId = c.req.query('stage_id')?.trim();
  const companyId = c.req.query('company_id')?.trim();
  const ownerIdParam = c.req.query('owner_id')?.trim();
  const ownerId = repRestricted
    ? user.userId
    : ownerIdParam === 'me'
      ? user.userId
      : ownerIdParam;
  const status = c.req.query('status')?.trim();
  const q = c.req.query('q')?.trim();

  const whereParts = ['d.tenant_id = ?', 'd.deleted_at IS NULL'];
  const params: unknown[] = [tenantId];

  if (pipelineId) {
    whereParts.push('d.pipeline_id = ?');
    params.push(pipelineId);
  }
  if (stageId) {
    whereParts.push('d.stage_id = ?');
    params.push(stageId);
  }
  if (companyId) {
    whereParts.push('d.company_id = ?');
    params.push(companyId);
  }
  if (ownerId) {
    whereParts.push('d.owner_id = ?');
    params.push(ownerId);
  }
  if (status) {
    whereParts.push('d.status = ?');
    params.push(status);
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    whereParts.push(
      `(lower(d.title) LIKE ? OR lower(COALESCE(cp.name, '')) LIKE ? OR lower(COALESCE(ct.first_name || ' ' || ct.last_name, '')) LIKE ?)`
    );
    params.push(like, like, like);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT d.*,
            ps.name AS stage_name,
            ps.color AS stage_color,
            ps.probability_pct,
            ps.stage_type,
            ps.rotting_days,
            cp.name AS company_name,
            cp.domain AS company_domain,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name,
            ct.email AS primary_contact_email,
            ct.phone AS primary_contact_phone,
            ct.whatsapp_username AS primary_contact_whatsapp_username,
            ct.whatsapp_bsuid AS primary_contact_whatsapp_bsuid,
            u.name AS owner_name,
            COALESCE((SELECT SUM(dp.amount_cents) FROM deal_payments dp WHERE dp.deal_id = d.id AND dp.tenant_id = d.tenant_id), 0) AS paid_cents,
            (SELECT COUNT(*) FROM deal_offer_sales dos WHERE dos.deal_id = d.id AND dos.tenant_id = d.tenant_id AND dos.fulfillment_status != 'cancelled') AS offer_sales_count
     FROM deals d
     JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
     LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id AND cp.deleted_at IS NULL
     LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id AND ct.deleted_at IS NULL
     LEFT JOIN users u ON u.id = d.owner_id
     WHERE ${whereParts.join(' AND ')}
     ORDER BY ps.position ASC, d.position ASC, d.updated_at DESC`
  )
    .bind(...params)
    .all<Record<string, unknown>>();

  return c.json({
    deals: results.map((r) => ({
      ...r,
      custom_fields: JSON.parse(String(r.custom_fields_json ?? '{}')),
    })),
  });
});

dealsRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createDealSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de negocio inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;

  // Resolver pipeline y etapa (si no se pasan, usa el pipeline por defecto y su primera etapa)
  let stage: {
    id: string;
    pipeline_id: string;
    name: string;
    stage_type: 'open' | 'won' | 'lost';
  } | null = null;

  if (d.stage_id) {
    stage = await c.env.DB.prepare(
      `SELECT id, pipeline_id, name, stage_type
       FROM pipeline_stages
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(d.stage_id, tenantId)
      .first();
  } else {
    const pip = d.pipeline_id
      ? await c.env.DB.prepare(
          'SELECT id FROM pipelines WHERE id = ? AND tenant_id = ?'
        )
          .bind(d.pipeline_id, tenantId)
          .first<{ id: string }>()
      : await c.env.DB.prepare(
          'SELECT id FROM pipelines WHERE tenant_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1'
        )
          .bind(tenantId)
          .first<{ id: string }>();

    if (pip) {
      stage = await c.env.DB.prepare(
        `SELECT id, pipeline_id, name, stage_type
         FROM pipeline_stages
         WHERE tenant_id = ? AND pipeline_id = ?
         ORDER BY position ASC
         LIMIT 1`
      )
        .bind(tenantId, pip.id)
        .first();
    }
  }

  if (!stage) {
    return c.json(
      { error: 'No se encontró una etapa válida para el pipeline.' },
      400
    );
  }

  // Validar empresa y contacto si se envían
  let resolvedCompanyId = d.company_id ?? null;
  if (d.primary_contact_id) {
    const ct = await c.env.DB.prepare(
      'SELECT id, company_id FROM contacts WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
    )
      .bind(d.primary_contact_id, tenantId)
      .first<{ id: string; company_id: string | null }>();
    if (!ct) {
      return c.json({ error: 'Contacto principal no encontrado.' }, 404);
    }
    if (!resolvedCompanyId && ct.company_id) {
      resolvedCompanyId = ct.company_id;
    }
  }

  if (resolvedCompanyId) {
    const cmp = await c.env.DB.prepare(
      'SELECT id FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
    )
      .bind(resolvedCompanyId, tenantId)
      .first();
    if (!cmp) {
      return c.json({ error: 'Empresa asociada no encontrada.' }, 404);
    }
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ currency: string }>();

  const maxPosRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(position), -1) AS max_pos
     FROM deals
     WHERE tenant_id = ? AND stage_id = ? AND deleted_at IS NULL`
  )
    .bind(tenantId, stage.id)
    .first<{ max_pos: number }>();

  const dealId = createId('dl');
  const nextPosition = Number(maxPosRow?.max_pos ?? -1) + 1;
  const currency = (d.currency || tenantRow?.currency || 'PEN').toUpperCase();
  const status = stage.stage_type;
  const closedAt = status === 'open' ? null : new Date().toISOString();
  const ownerId =
    d.owner_id !== undefined
      ? d.owner_id
      : user.role === 'AGENCY_ADMIN'
        ? null
        : user.userId;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO deals (
         id, tenant_id, pipeline_id, stage_id, company_id, primary_contact_id, owner_id,
         title, amount_cents, currency, position, status, lost_reason,
         expected_close_date, stage_entered_at, closed_at, source, custom_fields_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?)`
    ).bind(
      dealId,
      tenantId,
      stage.pipeline_id,
      stage.id,
      resolvedCompanyId,
      d.primary_contact_id ?? null,
      ownerId,
      d.title.trim(),
      d.amount_cents,
      currency,
      nextPosition,
      status,
      d.lost_reason?.trim() || null,
      d.expected_close_date || null,
      closedAt,
      d.source,
      JSON.stringify(d.custom_fields ?? {})
    ),
    c.env.DB.prepare(
      `INSERT INTO activities (
         id, tenant_id, type, title, body, actor_user_id, company_id, contact_id, deal_id, metadata_json
       ) VALUES (?, ?, 'system_event', ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      createId('act'),
      tenantId,
      `Negocio creado en etapa "${stage.name}"`,
      `${user.name} creó el negocio "${d.title.trim()}".`,
      user.userId,
      resolvedCompanyId,
      d.primary_contact_id ?? null,
      dealId,
      JSON.stringify({ stage_id: stage.id, stage_name: stage.name })
    ),
  ]);

  apiLogger.info('DEALS', 'DEAL_CREATED', {
    tenant_id: tenantId,
    deal_id: dealId,
    stage_id: stage.id,
    amount_cents: d.amount_cents,
  });

  const created = await c.env.DB.prepare(
    `SELECT d.*, ps.name AS stage_name, ps.color AS stage_color, ps.probability_pct, ps.stage_type,
            cp.name AS company_name,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name,
            u.name AS owner_name
     FROM deals d
     JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
     LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id
     LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
     LEFT JOIN users u ON u.id = d.owner_id
     WHERE d.id = ? AND d.tenant_id = ?`
  )
    .bind(dealId, tenantId)
    .first<Record<string, unknown>>();

  return c.json(
    {
      deal: created
        ? {
            ...created,
            custom_fields: JSON.parse(String(created.custom_fields_json ?? '{}')),
          }
        : { id: dealId },
    },
    201
  );
});

dealsRoutes.get('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('id');

  const deal = await c.env.DB.prepare(
    `SELECT d.*,
            p.name AS pipeline_name,
            ps.name AS stage_name,
            ps.color AS stage_color,
            ps.probability_pct,
            ps.stage_type,
            ps.rotting_days,
            cp.name AS company_name,
            cp.domain AS company_domain,
            cp.industry AS company_industry,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name,
            ct.email AS primary_contact_email,
            ct.phone AS primary_contact_phone,
            ct.whatsapp_username AS primary_contact_whatsapp_username,
            ct.whatsapp_bsuid AS primary_contact_whatsapp_bsuid,
            ct.job_title AS primary_contact_job_title,
            u.name AS owner_name
     FROM deals d
     JOIN pipelines p ON p.id = d.pipeline_id AND p.tenant_id = d.tenant_id
     JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
     LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id AND cp.deleted_at IS NULL
     LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id AND ct.deleted_at IS NULL
     LEFT JOIN users u ON u.id = d.owner_id
     WHERE d.id = ? AND d.tenant_id = ? AND d.deleted_at IS NULL`
  )
    .bind(dealId, tenantId)
    .first<Record<string, unknown>>();

  if (!deal) {
    return c.json({ error: 'Negocio no encontrado.' }, 404);
  }
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes ver tus propios negocios asignados.' }, 403);
  }

  const [tagsRes, timelineRes, itemsRes, paymentsRes, offerSalesRes, offerSaleVariantsRes] =
    await Promise.all([
    c.env.DB.prepare(
      `SELECT t.id, t.name, t.color
       FROM entity_tags et
       JOIN tags t ON t.id = et.tag_id AND t.tenant_id = et.tenant_id
       WHERE et.tenant_id = ? AND et.entity_type = 'deal' AND et.entity_id = ?
       ORDER BY t.name ASC`
    )
      .bind(tenantId, dealId)
      .all(),
    c.env.DB.prepare(
      `SELECT a.*, actor.name AS actor_name, assignee.name AS assigned_to_name
       FROM activities a
       LEFT JOIN users actor ON actor.id = a.actor_user_id
       LEFT JOIN users assignee ON assignee.id = a.assigned_to_user_id
       WHERE a.tenant_id = ? AND a.deal_id = ?
       ORDER BY a.created_at DESC
       LIMIT 100`
    )
      .bind(tenantId, dealId)
      .all(),
    c.env.DB.prepare(
      `SELECT di.*, pr.sku AS product_sku, pr.name AS product_name
       FROM deal_items di
       LEFT JOIN products pr ON pr.id = di.product_id AND pr.tenant_id = di.tenant_id
       WHERE di.tenant_id = ? AND di.deal_id = ?
       ORDER BY di.position ASC, di.created_at ASC`
    )
      .bind(tenantId, dealId)
      .all(),
    c.env.DB.prepare(
      `SELECT dp.*, u.name AS recorded_by_name,
              mf.id AS mf_id, mf.category AS mf_category, mf.filename AS mf_filename,
              mf.content_type AS mf_content_type, mf.size_bytes AS mf_size_bytes,
              mf.storage_backend AS mf_storage_backend, mf.is_public AS mf_is_public,
              mf.created_at AS mf_created_at
       FROM deal_payments dp
       LEFT JOIN users u ON u.id = dp.recorded_by_user_id
       LEFT JOIN media_files mf ON mf.id = dp.voucher_media_id AND mf.tenant_id = dp.tenant_id
       WHERE dp.tenant_id = ? AND dp.deal_id = ?
       ORDER BY dp.paid_at DESC, dp.created_at DESC`
    )
      .bind(tenantId, dealId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT * FROM deal_offer_sales
       WHERE tenant_id = ? AND deal_id = ? AND fulfillment_status != 'cancelled'
       ORDER BY sold_at DESC, created_at DESC`
    )
      .bind(tenantId, dealId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT * FROM deal_offer_sale_variants
       WHERE tenant_id = ? AND deal_id = ?
       ORDER BY created_at ASC`
    )
      .bind(tenantId, dealId)
      .all<Record<string, unknown>>(),
  ]);

  const origin = new URL(c.req.url).origin;
  const hydratedPayments = await Promise.all(
    paymentsRes.results.map(async (row) => {
      const {
        mf_id,
        mf_category,
        mf_filename,
        mf_content_type,
        mf_size_bytes,
        mf_storage_backend,
        mf_is_public,
        mf_created_at,
        ...paymentFields
      } = row;
      const voucher = mf_id
        ? await hydrateMediaSummary(
            {
              id: String(mf_id),
              tenant_id: tenantId,
              category: String(mf_category) as MediaCategory,
              filename: String(mf_filename),
              content_type: String(mf_content_type),
              size_bytes: Number(mf_size_bytes ?? 0),
              storage_backend: (mf_storage_backend === 'r2' ? 'r2' : 'd1') as
                | 'r2'
                | 'd1',
              is_public: Number(mf_is_public ?? 0),
              created_at: String(mf_created_at),
            },
            origin,
            c.env.JWT_SECRET
          )
        : null;
      return {
        ...(paymentFields as Record<string, unknown>),
        voucher,
      };
    })
  );

  const paidCents = hydratedPayments.reduce(
    (sum, p) => sum + Number((p as Record<string, unknown>).amount_cents ?? 0),
    0
  );

  const canSeeFinancials = user.role !== 'CLIENT_MEMBER';
  const offerSaleVarsById = new Map<string, Array<Record<string, unknown>>>();
  for (const v of offerSaleVariantsRes.results) {
    const sid = String(v.deal_offer_sale_id);
    const list = offerSaleVarsById.get(sid) ?? [];
    list.push(
      canSeeFinancials
        ? v
        : {
            ...v,
            unit_cost_cents_snapshot: 0,
            line_cost_cents_snapshot: 0,
          }
    );
    offerSaleVarsById.set(sid, list);
  }
  const hydratedOfferSales = offerSalesRes.results.map((s) => ({
    ...(canSeeFinancials
      ? s
      : {
          ...s,
          net_revenue_cents: 0,
          igv_sales_cents: 0,
          igv_credit_cents: 0,
          igv_net_payable_cents: 0,
          cogs_gross_cents: 0,
          cogs_net_cents: 0,
          contribution_margin_cents: 0,
        }),
    variants: offerSaleVarsById.get(String(s.id)) ?? [],
  }));

  return c.json({
    deal: {
      ...deal,
      paid_cents: paidCents,
      custom_fields: JSON.parse(String(deal.custom_fields_json ?? '{}')),
    },
    tags: tagsRes.results,
    timeline: timelineRes.results,
    items: itemsRes.results,
    payments: hydratedPayments,
    offer_sales: hydratedOfferSales,
  });
});

dealsRoutes.patch('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchDealSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM deals WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(dealId, tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Negocio no encontrado.' }, 404);
  }
  if (repRestricted && existing.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes editar tus propios negocios.' }, 403);
  }

  const d = parsed.data;
  if (
    user.role === 'CLIENT_MEMBER' &&
    String(existing.status) === 'won' &&
    d.amount_cents !== undefined &&
    d.amount_cents !== Number(existing.amount_cents)
  ) {
    return c.json(
      {
        error:
          'Solo el propietario o la agencia pueden modificar el monto de un negocio ya ganado.',
      },
      403
    );
  }
  const nextOwnerId = repRestricted
    ? existing.owner_id
    : d.owner_id !== undefined
      ? d.owner_id
      : existing.owner_id;

  await c.env.DB.prepare(
    `UPDATE deals
     SET title = ?, company_id = ?, primary_contact_id = ?, owner_id = ?,
         amount_cents = ?, currency = ?, expected_close_date = ?,
         lost_reason = ?, source = ?, custom_fields_json = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.title?.trim() ?? existing.title,
      d.company_id !== undefined ? d.company_id : existing.company_id,
      d.primary_contact_id !== undefined
        ? d.primary_contact_id
        : existing.primary_contact_id,
      nextOwnerId,
      d.amount_cents ?? existing.amount_cents,
      d.currency?.toUpperCase() ?? existing.currency,
      d.expected_close_date !== undefined
        ? d.expected_close_date
        : existing.expected_close_date,
      d.lost_reason !== undefined ? d.lost_reason : existing.lost_reason,
      d.source ?? existing.source,
      d.custom_fields !== undefined
        ? JSON.stringify(d.custom_fields)
        : existing.custom_fields_json,
      dealId,
      tenantId
    )
    .run();

  return c.json({ ok: true, id: dealId });
});

/**
 * Mueve un negocio de etapa/posición en el Kanban de forma atómica (DB.batch)
 * y registra automáticamente el evento de sistema en el timeline del negocio y la empresa.
 */
dealsRoutes.patch('/:id/move', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = moveDealSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Payload de movimiento inválido.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT d.*, ps.name AS current_stage_name
     FROM deals d
     JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
     WHERE d.id = ? AND d.tenant_id = ? AND d.deleted_at IS NULL`
  )
    .bind(dealId, tenantId)
    .first<{
      id: string;
      title: string;
      owner_id: string | null;
      pipeline_id: string;
      stage_id: string;
      status: 'open' | 'won' | 'lost';
      source: string;
      amount_cents: number;
      current_stage_name: string;
      company_id: string | null;
      primary_contact_id: string | null;
      lost_reason: string | null;
    }>();

  if (!existing) {
    return c.json({ error: 'Negocio no encontrado.' }, 404);
  }
  if (repRestricted && existing.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes mover tus propios negocios.' }, 403);
  }

  const targetStage = await c.env.DB.prepare(
    `SELECT id, pipeline_id, name, stage_type
     FROM pipeline_stages
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(parsed.data.stage_id, tenantId)
    .first<{
      id: string;
      pipeline_id: string;
      name: string;
      stage_type: 'open' | 'won' | 'lost';
    }>();

  if (!targetStage) {
    return c.json({ error: 'Etapa destino no encontrada.' }, 404);
  }

  const nextStatus = targetStage.stage_type;
  const nextClosedAt = nextStatus === 'open' ? null : new Date().toISOString();
  const nextLostReason =
    nextStatus === 'lost'
      ? parsed.data.lost_reason?.trim() || existing.lost_reason || null
      : null;

  // Candado obligatorio al pasar a Ganado (Ajuste 5): exige oferta + variantes
  // cuando Rentabilidad está activo, require_offer_on_won=1 y la empresa tiene ofertas activas.
  let preparedWonSale: Awaited<ReturnType<typeof prepareWonSaleStatements>> | null = null;
  let revertStmts: D1PreparedStatement[] = [];

  if (nextStatus === 'won') {
    const existingOfferSalesRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM deal_offer_sales
       WHERE tenant_id = ? AND deal_id = ? AND fulfillment_status != 'cancelled'`
    )
      .bind(tenantId, dealId)
      .first<{ cnt: number }>();
    const hasExistingOfferSale = Number(existingOfferSalesRow?.cnt ?? 0) > 0;

    if (parsed.data.won_sale) {
      try {
        if (hasExistingOfferSale) {
          revertStmts = await buildRevertStockStatementsForDeal(
            c.env.DB,
            tenantId,
            dealId
          );
        }
        preparedWonSale = await prepareWonSaleStatements({
          db: c.env.DB,
          tenantId,
          dealId,
          contactId: existing.primary_contact_id,
          dealSource: existing.source,
          payload: parsed.data.won_sale,
          deductStock: true,
          soldAtIso: nextClosedAt?.replace('T', ' ').slice(0, 19),
          actorRole: user.role,
        });
      } catch (err) {
        if (err instanceof OfferSaleValidationError) {
          return c.json(
            { error: err.message, code: err.code },
            err.status as 400 | 404 | 422
          );
        }
        throw err;
      }
    } else if (!hasExistingOfferSale) {
      const requireOffer = await shouldRequireOfferOnWon(
        c.env.DB,
        tenantId,
        c.get('tenantEnabledModules') ?? [],
        c.get('tenantActiveAddons') ?? [],
        c.get('tenantActiveExtensions') ?? []
      );
      if (requireOffer) {
        return c.json(
          {
            error:
              'Debes seleccionar la oferta y las variantes vendidas antes de pasar el negocio a Ganado.',
            code: 'OFFER_REQUIRED_ON_WON',
          },
          422
        );
      }
    }
  } else if (existing.status === 'won') {
    // Si el negocio sale de Ganado (vuelve a abierto o pasa a perdido), revertir stock descontado
    revertStmts = await buildRevertStockStatementsForDeal(
      c.env.DB,
      tenantId,
      dealId
    );
  }

  const nextAmountCents = preparedWonSale
    ? preparedWonSale.totalGrossRevenueCents
    : existing.amount_cents;

  const stmts: D1PreparedStatement[] = [
    ...revertStmts,
    c.env.DB.prepare(
      `UPDATE deals
       SET pipeline_id = ?, stage_id = ?, position = ?, status = ?,
           amount_cents = ?, closed_at = ?, lost_reason = ?,
           stage_entered_at = CASE WHEN stage_id != ? THEN datetime('now') ELSE COALESCE(stage_entered_at, datetime('now')) END,
           updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      targetStage.pipeline_id,
      targetStage.id,
      parsed.data.position,
      nextStatus,
      nextAmountCents,
      nextClosedAt,
      nextLostReason,
      targetStage.id,
      dealId,
      tenantId
    ),
    ...(preparedWonSale?.statements ?? []),
  ];

  // Si ganó la oportunidad, promover contacto B2C a 'customer' y (si existe) empresa B2B a 'active_client'
  if (nextStatus === 'won' && existing.primary_contact_id) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE contacts
         SET lifecycle_stage = 'customer', updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND lifecycle_stage IN ('lead', 'qualified')`
      ).bind(existing.primary_contact_id, tenantId)
    );
  }
  if (nextStatus === 'won' && existing.company_id) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE companies
         SET account_status = 'active_client', updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND account_status = 'prospect'`
      ).bind(existing.company_id, tenantId)
    );
  }

  // Registrar evento inmutable de cambio de etapa si cambió de columna
  if (existing.stage_id !== targetStage.id || preparedWonSale) {
    const reasonText =
      nextStatus === 'lost' && nextLostReason
        ? ` Motivo: ${nextLostReason}.`
        : '';
    const offerText = preparedWonSale
      ? ` Oferta cerrada: ${preparedWonSale.summaryLines.join(' | ')}.`
      : '';
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO activities (
           id, tenant_id, type, title, body, actor_user_id, company_id, contact_id, deal_id, metadata_json
         ) VALUES (?, ?, 'system_event', ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        createId('act'),
        tenantId,
        `Etapa cambiada: ${existing.current_stage_name} → ${targetStage.name}`,
        `${user.name} movió "${existing.title}" de ${existing.current_stage_name} a ${targetStage.name}.${reasonText}${offerText}`,
        user.userId,
        existing.company_id,
        existing.primary_contact_id,
        dealId,
        JSON.stringify({
          from_stage_id: existing.stage_id,
          from_stage_name: existing.current_stage_name,
          to_stage_id: targetStage.id,
          to_stage_name: targetStage.name,
          status: nextStatus,
          offer_sale_ids: preparedWonSale?.saleIds ?? [],
        })
      )
    );
  }

  await c.env.DB.batch(stmts);

  apiLogger.info('DEALS', 'DEAL_MOVED', {
    tenant_id: tenantId,
    deal_id: dealId,
    from_stage_id: existing.stage_id,
    to_stage_id: targetStage.id,
    status: nextStatus,
  });

  // Puente no bloqueante hacia Enton Marketing / CAPI cuando el negocio pasa a Ganado
  // Si el tenant configuró capi_purchase_trigger='on_delivered' con flujo de entregas activo
  // (auto_deliver_on_won=false) y hay venta de oferta en cola, se difiere hasta marcar Entregado.
  let capiDeferredUntilDelivery = false;
  if (nextStatus === 'won' && existing.stage_id !== targetStage.id) {
    const taxCfg = await loadTenantTaxConfig(c.env.DB, tenantId);
    const hasPendingOfferSale =
      !taxCfg.auto_deliver_on_won &&
      Boolean(preparedWonSale && preparedWonSale.saleIds.length > 0);
    if (taxCfg.capi_purchase_trigger === 'on_delivered' && hasPendingOfferSale) {
      capiDeferredUntilDelivery = true;
    } else {
      const capiAddonActive =
        (c.get('tenantActiveExtensions') ?? []).includes('ext_entongrowth') ||
        (c.get('tenantActiveAddons') ?? []).includes('addon_growth_capi') ||
        (c.get('tenantEnabledModules') ?? []).includes('growth');

      const bridgeWork = dispatchDealPurchaseCapi({
        env: c.env,
        tenantId,
        dealId,
        capiAddonActive,
        eventTimeIso: nextClosedAt,
      });

      try {
        c.executionCtx.waitUntil(bridgeWork);
      } catch {
        // En tests unitarios sin ExecutionContext de Workers, ejecutar directo
        await bridgeWork;
      }
    }
  }

  // Disparar flujos de trabajo (Workflows) activos para el evento `deal_won`
  if (nextStatus === 'won' && existing.stage_id !== targetStage.id) {
    const [tenantInfo, contactInfo, paidRow] = await Promise.all([
      c.env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
        .bind(tenantId)
        .first<{ name: string; currency: string }>(),
      existing.primary_contact_id
        ? c.env.DB.prepare(
            `SELECT TRIM(COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')) AS full_name,
                    phone, city
             FROM contacts WHERE id = ? AND tenant_id = ?`
          )
            .bind(existing.primary_contact_id, tenantId)
            .first<{ full_name: string; phone: string | null; city: string | null }>()
        : Promise.resolve(null),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS paid_cents
         FROM deal_payments WHERE tenant_id = ? AND deal_id = ?`
      )
        .bind(tenantId, dealId)
        .first<{ paid_cents: number }>(),
    ]);

    const wfCurrency = tenantInfo?.currency ?? 'PEN';
    const balanceCents = Math.max(
      0,
      nextAmountCents - Number(paidRow?.paid_cents ?? 0)
    );
    const trackingToken = preparedWonSale?.trackingTokens[0] ?? null;

    const wfWork = Promise.all([
      triggerTenantWorkflows({
        env: c.env,
        tenantId,
        triggerEvent: 'deal_won',
        entityType: 'deal',
        entityId: dealId,
        contactId: existing.primary_contact_id,
        contactName: contactInfo?.full_name?.trim() || null,
        contactPhone: contactInfo?.phone ?? null,
        dealId,
        assignedUserId: existing.owner_id ?? user.userId,
        variables: {
          cliente: contactInfo?.full_name?.trim() || 'Cliente',
          empresa: tenantInfo?.name ?? '',
          oferta:
            preparedWonSale?.summaryLines[0]?.split(':')[0]?.trim() ||
            existing.title,
          variantes: preparedWonSale?.summaryLines.join(' | ') || '',
          total: formatMoneySimple(nextAmountCents, wfCurrency),
          saldo_cod: formatMoneySimple(balanceCents, wfCurrency),
          gross_amount_cents: nextAmountCents,
          balance_cod_cents: balanceCents,
          estado: 'Confirmado',
          ciudad: contactInfo?.city ?? '',
          link_seguimiento: buildPublicTrackingUrl(trackingToken),
        },
      }).catch(() => undefined),
      dispatchTenantNotification({
        env: c.env,
        tenantId,
        category: 'deal_won',
        priority: 'normal',
        title: `🏆 Venta ganada: ${existing.title}`,
        body: `${contactInfo?.full_name?.trim() || 'Cliente'} · ${formatMoneySimple(nextAmountCents, wfCurrency)}`,
        actionUrl: `/deals/${dealId}`,
        entityType: 'deal',
        entityId: dealId,
        assignedToUserId: existing.owner_id ?? user.userId,
        excludeUserId: user.userId,
      }).catch(() => undefined),
    ]);

    try {
      c.executionCtx.waitUntil(wfWork);
    } catch {
      await wfWork;
    }
  }

  return c.json({
    ok: true,
    id: dealId,
    stage_id: targetStage.id,
    status: nextStatus,
    amount_cents: nextAmountCents,
    closed_at: nextClosedAt,
    offer_sale_ids: preparedWonSale?.saleIds ?? [],
    tracking_tokens: preparedWonSale?.trackingTokens ?? [],
    capi_deferred_until_delivery: capiDeferredUntilDelivery,
  });
});

/**
 * Registra o reemplaza las ofertas + variantes vendidas asociadas a un negocio
 * (con snapshot congelado de precio, IGV y COGS exacto por variante).
 */
dealsRoutes.post('/:id/offer-sales', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = wonSalePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de oferta vendida inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const deal = await c.env.DB.prepare(
    `SELECT id, title, owner_id, company_id, primary_contact_id, status, source, closed_at
     FROM deals
     WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
  )
    .bind(dealId, tenantId)
    .first<{
      id: string;
      title: string;
      owner_id: string | null;
      company_id: string | null;
      primary_contact_id: string | null;
      status: 'open' | 'won' | 'lost';
      source: string;
      closed_at: string | null;
    }>();

  if (!deal) return c.json({ error: 'Negocio no encontrado.' }, 404);
  if (repRestricted && deal.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes modificar tus propios negocios.' }, 403);
  }

  try {
    const revertStmts = await buildRevertStockStatementsForDeal(
      c.env.DB,
      tenantId,
      dealId
    );
    const prepared = await prepareWonSaleStatements({
      db: c.env.DB,
      tenantId,
      dealId,
      contactId: deal.primary_contact_id,
      dealSource: deal.source,
      payload: parsed.data,
      deductStock: deal.status === 'won',
      soldAtIso: deal.closed_at
        ? deal.closed_at.replace('T', ' ').slice(0, 19)
        : undefined,
      actorRole: user.role,
    });

    await c.env.DB.batch([
      ...revertStmts,
      ...prepared.statements,
      c.env.DB.prepare(
        `UPDATE deals SET amount_cents = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
      ).bind(prepared.totalGrossRevenueCents, dealId, tenantId),
      c.env.DB.prepare(
        `INSERT INTO activities (
           id, tenant_id, type, title, body, completed_at, actor_user_id, company_id, contact_id, deal_id
         ) VALUES (?, ?, 'system_event', ?, ?, datetime('now'), ?, ?, ?, ?)`
      ).bind(
        createId('act'),
        tenantId,
        'Oferta y variantes registradas',
        `${user.name} registró: ${prepared.summaryLines.join(' | ')}.`,
        user.userId,
        deal.company_id,
        deal.primary_contact_id,
        dealId
      ),
    ]);

    return c.json(
      {
        ok: true,
        deal_id: dealId,
        amount_cents: prepared.totalGrossRevenueCents,
        ...(user.role !== 'CLIENT_MEMBER'
          ? { contribution_margin_cents: prepared.totalContributionMarginCents }
          : {}),
        sale_ids: prepared.saleIds,
      },
      201
    );
  } catch (err) {
    if (err instanceof OfferSaleValidationError) {
      return c.json(
        { error: err.message, code: err.code },
        err.status as 400 | 404 | 422
      );
    }
    throw err;
  }
});

dealsRoutes.delete('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const dealId = c.req.param('id');

  const res = repRestricted
    ? await c.env.DB.prepare(
        `UPDATE deals
         SET deleted_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND owner_id = ? AND deleted_at IS NULL`
      )
        .bind(dealId, tenantId, user.userId)
        .run()
    : await c.env.DB.prepare(
        `UPDATE deals
         SET deleted_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
      )
        .bind(dealId, tenantId)
        .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Negocio no encontrado.' }, 404);
  }

  return c.json({ ok: true, id: dealId });
});
