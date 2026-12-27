import { Hono } from 'hono';
import { z } from 'zod';
import { createId, normalizeDomain } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireModule,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const companySizeEnum = z.enum(['1-10', '11-50', '51-200', '201-500', '500+']);
const accountStatusEnum = z.enum([
  'prospect',
  'active_client',
  'inactive',
  'churned',
]);

const createCompanySchema = z.object({
  name: z.string().min(2, 'El nombre de la empresa es obligatorio.'),
  legal_name: z.string().nullable().optional(),
  tax_id: z.string().nullable().optional(),
  domain: z.string().nullable().optional(),
  industry: z.string().default('General'),
  company_size: companySizeEnum.default('11-50'),
  website: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  account_status: accountStatusEnum.default('prospect'),
  owner_id: z.string().nullable().optional(),
  custom_fields: z.record(z.unknown()).optional(),
});

const patchCompanySchema = createCompanySchema.partial();

export const companiesRoutes = new Hono<AppEnv>();

companiesRoutes.use('*', requireAuth, requireTenantContext, requireModule('companies'));

companiesRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const q = c.req.query('q')?.trim();
  const status = c.req.query('account_status')?.trim();
  const ownerIdParam = c.req.query('owner_id')?.trim();
  const ownerId = repRestricted
    ? user.userId
    : ownerIdParam === 'me'
      ? user.userId
      : ownerIdParam;
  const industry = c.req.query('industry')?.trim();
  const page = Math.max(1, Number(c.req.query('page') || '1'));
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('page_size') || '25')));
  const offset = (page - 1) * pageSize;

  const whereParts = ['c.tenant_id = ?', 'c.deleted_at IS NULL'];
  const params: unknown[] = [tenantId];

  if (status) {
    whereParts.push('c.account_status = ?');
    params.push(status);
  }
  if (ownerId) {
    whereParts.push('c.owner_id = ?');
    params.push(ownerId);
  }
  if (industry) {
    whereParts.push('c.industry = ?');
    params.push(industry);
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    whereParts.push(
      '(lower(c.name) LIKE ? OR lower(COALESCE(c.legal_name, \'\')) LIKE ? OR lower(COALESCE(c.domain, \'\')) LIKE ? OR lower(COALESCE(c.tax_id, \'\')) LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  const whereSql = whereParts.join(' AND ');

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM companies c WHERE ${whereSql}`
  )
    .bind(...params)
    .first<{ total: number }>();

  const { results } = await c.env.DB.prepare(
    `SELECT c.*,
            u.name AS owner_name,
            (SELECT COUNT(*) FROM contacts ct WHERE ct.company_id = c.id AND ct.tenant_id = c.tenant_id AND ct.deleted_at IS NULL) AS contacts_count,
            (SELECT COUNT(*) FROM deals d WHERE d.company_id = c.id AND d.tenant_id = c.tenant_id AND d.deleted_at IS NULL AND d.status = 'open') AS open_deals_count,
            (SELECT COALESCE(SUM(d.amount_cents), 0) FROM deals d WHERE d.company_id = c.id AND d.tenant_id = c.tenant_id AND d.deleted_at IS NULL AND d.status = 'open') AS open_pipeline_cents,
            (SELECT COALESCE(SUM(d.amount_cents), 0) FROM deals d WHERE d.company_id = c.id AND d.tenant_id = c.tenant_id AND d.deleted_at IS NULL AND d.status = 'won') AS won_revenue_cents
     FROM companies c
     LEFT JOIN users u ON u.id = c.owner_id
     WHERE ${whereSql}
     ORDER BY c.updated_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...params, pageSize, offset)
    .all<Record<string, unknown>>();

  return c.json({
    companies: results.map((r) => ({
      ...r,
      custom_fields: JSON.parse(String(r.custom_fields_json ?? '{}')),
    })),
    pagination: {
      page,
      page_size: pageSize,
      total: Number(countRow?.total ?? 0),
    },
  });
});

companiesRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createCompanySchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de empresa inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const id = createId('cmp');
  const domain = normalizeDomain(d.domain || d.website);
  const ownerId =
    d.owner_id !== undefined
      ? d.owner_id
      : user.role === 'AGENCY_ADMIN'
        ? null
        : user.userId;

  await c.env.DB.prepare(
    `INSERT INTO companies (
       id, tenant_id, name, legal_name, tax_id, domain, industry, company_size,
       website, phone, country, city, account_status, owner_id, custom_fields_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      d.name.trim(),
      d.legal_name?.trim() || null,
      d.tax_id?.trim() || null,
      domain,
      d.industry.trim(),
      d.company_size,
      d.website?.trim() || null,
      d.phone?.trim() || null,
      d.country?.trim() || null,
      d.city?.trim() || null,
      d.account_status,
      ownerId,
      JSON.stringify(d.custom_fields ?? {})
    )
    .run();

  apiLogger.info('COMPANIES', 'COMPANY_CREATED', {
    tenant_id: tenantId,
    company_id: id,
    actor: user.userId,
  });

  const created = await c.env.DB.prepare(
    'SELECT * FROM companies WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .first<Record<string, unknown>>();

  return c.json(
    {
      company: created
        ? {
            ...created,
            custom_fields: JSON.parse(
              String(created.custom_fields_json ?? '{}')
            ),
          }
        : { id },
    },
    201
  );
});

/**
 * Vista 360° B2B de Empresa:
 * Devuelve datos de la cuenta + KPIs + etiquetas + contactos + negocios + timeline consolidado.
 */
companiesRoutes.get('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const companyId = c.req.param('id');

  const company = await c.env.DB.prepare(
    `SELECT c.*, u.name AS owner_name
     FROM companies c
     LEFT JOIN users u ON u.id = c.owner_id
     WHERE c.id = ? AND c.tenant_id = ? AND c.deleted_at IS NULL`
  )
    .bind(companyId, tenantId)
    .first<Record<string, unknown>>();

  if (!company) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }
  if (repRestricted && company.owner_id !== user.userId) {
    return c.json(
      { error: 'Solo puedes acceder a tus propias empresas asignadas.' },
      403
    );
  }

  const [contactsRes, dealsRes, tagsRes, timelineRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT ct.*, u.name AS owner_name
       FROM contacts ct
       LEFT JOIN users u ON u.id = ct.owner_id
       WHERE ct.tenant_id = ? AND ct.company_id = ? AND ct.deleted_at IS NULL
       ORDER BY
         CASE ct.buying_role
           WHEN 'decision_maker' THEN 1
           WHEN 'champion' THEN 2
           WHEN 'procurement' THEN 3
           ELSE 4
         END,
         ct.created_at DESC`
    )
      .bind(tenantId, companyId)
      .all(),
    c.env.DB.prepare(
      `SELECT d.*,
              ps.name AS stage_name,
              ps.color AS stage_color,
              ps.probability_pct,
              u.name AS owner_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN users u ON u.id = d.owner_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE d.tenant_id = ? AND d.company_id = ? AND d.deleted_at IS NULL
       ORDER BY d.updated_at DESC`
    )
      .bind(tenantId, companyId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT t.id, t.name, t.color
       FROM entity_tags et
       JOIN tags t ON t.id = et.tag_id AND t.tenant_id = et.tenant_id
       WHERE et.tenant_id = ? AND et.entity_type = 'company' AND et.entity_id = ?
       ORDER BY t.name ASC`
    )
      .bind(tenantId, companyId)
      .all(),
    c.env.DB.prepare(
      `SELECT a.*,
              actor.name AS actor_name,
              assignee.name AS assigned_to_name,
              d.title AS deal_title,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name
       FROM activities a
       LEFT JOIN users actor ON actor.id = a.actor_user_id
       LEFT JOIN users assignee ON assignee.id = a.assigned_to_user_id
       LEFT JOIN deals d ON d.id = a.deal_id AND d.tenant_id = a.tenant_id
       LEFT JOIN contacts ct ON ct.id = a.contact_id AND ct.tenant_id = a.tenant_id
       WHERE a.tenant_id = ?
         AND (
           a.company_id = ?
           OR a.contact_id IN (SELECT id FROM contacts WHERE tenant_id = ? AND company_id = ?)
           OR a.deal_id IN (SELECT id FROM deals WHERE tenant_id = ? AND company_id = ?)
         )
       ORDER BY a.created_at DESC
       LIMIT 100`
    )
      .bind(tenantId, companyId, tenantId, companyId, tenantId, companyId)
      .all(),
  ]);

  const openDeals = dealsRes.results.filter((d) => d.status === 'open');
  const wonDeals = dealsRes.results.filter((d) => d.status === 'won');

  return c.json({
    company: {
      ...company,
      custom_fields: JSON.parse(String(company.custom_fields_json ?? '{}')),
    },
    summary: {
      contacts_count: contactsRes.results.length,
      open_deals_count: openDeals.length,
      open_pipeline_cents: openDeals.reduce(
        (sum, d) => sum + Number(d.amount_cents ?? 0),
        0
      ),
      won_deals_count: wonDeals.length,
      won_revenue_cents: wonDeals.reduce(
        (sum, d) => sum + Number(d.amount_cents ?? 0),
        0
      ),
    },
    tags: tagsRes.results,
    contacts: contactsRes.results,
    deals: dealsRes.results,
    timeline: timelineRes.results,
  });
});

companiesRoutes.patch('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const companyId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchCompanySchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(companyId, tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }
  if (repRestricted && existing.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes editar tus propias empresas.' }, 403);
  }

  const d = parsed.data;
  const nextDomain =
    d.domain !== undefined
      ? normalizeDomain(d.domain)
      : (existing.domain as string | null);
  const nextOwnerId = repRestricted
    ? existing.owner_id
    : d.owner_id !== undefined
      ? d.owner_id
      : existing.owner_id;

  await c.env.DB.prepare(
    `UPDATE companies
     SET name = ?, legal_name = ?, tax_id = ?, domain = ?, industry = ?,
         company_size = ?, website = ?, phone = ?, country = ?, city = ?,
         account_status = ?, owner_id = ?, custom_fields_json = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.name?.trim() ?? existing.name,
      d.legal_name !== undefined ? d.legal_name?.trim() || null : existing.legal_name,
      d.tax_id !== undefined ? d.tax_id?.trim() || null : existing.tax_id,
      nextDomain,
      d.industry?.trim() ?? existing.industry,
      d.company_size ?? existing.company_size,
      d.website !== undefined ? d.website?.trim() || null : existing.website,
      d.phone !== undefined ? d.phone?.trim() || null : existing.phone,
      d.country !== undefined ? d.country?.trim() || null : existing.country,
      d.city !== undefined ? d.city?.trim() || null : existing.city,
      d.account_status ?? existing.account_status,
      nextOwnerId,
      d.custom_fields !== undefined
        ? JSON.stringify(d.custom_fields)
        : existing.custom_fields_json,
      companyId,
      tenantId
    )
    .run();

  return c.json({ ok: true, id: companyId });
});

companiesRoutes.delete('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const companyId = c.req.param('id');

  const res = repRestricted
    ? await c.env.DB.prepare(
        `UPDATE companies
         SET deleted_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND owner_id = ? AND deleted_at IS NULL`
      )
        .bind(companyId, tenantId, user.userId)
        .run()
    : await c.env.DB.prepare(
        `UPDATE companies
         SET deleted_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
      )
        .bind(companyId, tenantId)
        .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  return c.json({ ok: true, id: companyId });
});
