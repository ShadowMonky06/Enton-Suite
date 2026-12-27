import { Hono } from 'hono';
import { z } from 'zod';
import {
  createId,
  extractDomainFromEmail,
  normalizePhoneDigits,
} from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { pickNextRoundRobinOwner } from '../../lib/round-robin';
import {
  defaultCallingCodeForCurrency,
  isMetaBsuid,
  normalizeE164Phone,
  normalizeWhatsAppUsername,
} from '../../lib/whatsapp-meta';
import { triggerTenantWorkflows } from '../../lib/workflows-engine';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const buyingRoleEnum = z.enum([
  'decision_maker',
  'champion',
  'influencer',
  'procurement',
  'end_user',
  'other',
]);

const lifecycleEnum = z.enum(['lead', 'qualified', 'customer', 'inactive']);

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

const createContactSchema = z.object({
  company_id: z.string().nullable().optional(),
  first_name: z.string().min(1, 'El nombre del contacto es obligatorio.'),
  last_name: z.string().default(''),
  email: z.string().email('Correo electrónico inválido.').nullable().optional(),
  phone: z.string().nullable().optional(),
  whatsapp_username: z.string().max(64).nullable().optional(),
  whatsapp_bsuid: z.string().max(130).nullable().optional(),
  document_id: z.string().nullable().optional(),
  instagram_handle: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  interest: z.string().nullable().optional(),
  job_title: z.string().nullable().optional(),
  buying_role: buyingRoleEnum.default('other'),
  linkedin_url: z.string().nullable().optional(),
  lifecycle_stage: lifecycleEnum.default('lead'),
  source: sourceEnum.default('WHATSAPP'),
  utm_campaign: z.string().nullable().optional(),
  external_lead_id: z.string().nullable().optional(),
  owner_id: z.string().nullable().optional(),
  auto_match_company: z.boolean().default(true),
  custom_fields: z.record(z.unknown()).optional(),
});

const patchContactSchema = createContactSchema
  .omit({ auto_match_company: true })
  .partial();

const bulkImportSchema = z.object({
  use_round_robin: z.boolean().default(true),
  rows: z
    .array(
      z.object({
        first_name: z.string().min(1),
        last_name: z.string().default(''),
        phone: z.string().nullable().optional(),
        email: z.string().nullable().optional(),
        interest: z.string().nullable().optional(),
        city: z.string().nullable().optional(),
        instagram_handle: z.string().nullable().optional(),
        document_id: z.string().nullable().optional(),
        source: sourceEnum.default('MANUAL'),
        utm_campaign: z.string().nullable().optional(),
      })
    )
    .min(1)
    .max(500),
});

export const contactsRoutes = new Hono<AppEnv>();

contactsRoutes.use('*', requireAuth, requireTenantContext);

contactsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const q = c.req.query('q')?.trim();
  const companyId = c.req.query('company_id')?.trim();
  const ownerIdParam = c.req.query('owner_id')?.trim();
  const ownerId = repRestricted
    ? user.userId
    : ownerIdParam === 'me'
      ? user.userId
      : ownerIdParam;
  const lifecycle = c.req.query('lifecycle_stage')?.trim();
  const source = c.req.query('source')?.trim();
  const page = Math.max(1, Number(c.req.query('page') || '1'));
  const pageSize = Math.min(100, Math.max(1, Number(c.req.query('page_size') || '25')));
  const offset = (page - 1) * pageSize;

  const whereParts = ['ct.tenant_id = ?', 'ct.deleted_at IS NULL'];
  const params: unknown[] = [tenantId];

  if (companyId) {
    whereParts.push('ct.company_id = ?');
    params.push(companyId);
  }
  if (ownerId) {
    whereParts.push('ct.owner_id = ?');
    params.push(ownerId);
  }
  if (lifecycle) {
    whereParts.push('ct.lifecycle_stage = ?');
    params.push(lifecycle);
  }
  if (source) {
    whereParts.push('ct.source = ?');
    params.push(source);
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    whereParts.push(
      `(lower(ct.first_name || ' ' || ct.last_name) LIKE ? OR lower(COALESCE(ct.email, '')) LIKE ? OR lower(COALESCE(ct.phone, '')) LIKE ? OR lower(COALESCE(ct.whatsapp_username, '')) LIKE ? OR lower(COALESCE(ct.whatsapp_bsuid, '')) LIKE ? OR lower(COALESCE(ct.document_id, '')) LIKE ? OR lower(COALESCE(ct.instagram_handle, '')) LIKE ? OR lower(COALESCE(ct.interest, '')) LIKE ? OR lower(COALESCE(ct.job_title, '')) LIKE ? OR lower(COALESCE(cp.name, '')) LIKE ?)`
    );
    params.push(like, like, like, like, like, like, like, like, like, like);
  }

  const whereSql = whereParts.join(' AND ');

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total
     FROM contacts ct
     LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id
     WHERE ${whereSql}`
  )
    .bind(...params)
    .first<{ total: number }>();

  const { results } = await c.env.DB.prepare(
    `SELECT ct.*,
            cp.name AS company_name,
            cp.domain AS company_domain,
            u.name AS owner_name,
            (SELECT COUNT(*) FROM deals d WHERE d.primary_contact_id = ct.id AND d.tenant_id = ct.tenant_id AND d.deleted_at IS NULL AND d.status = 'open') AS open_deals_count,
            (SELECT COALESCE(SUM(d.amount_cents), 0) FROM deals d WHERE d.primary_contact_id = ct.id AND d.tenant_id = ct.tenant_id AND d.deleted_at IS NULL AND d.status = 'won') AS won_revenue_cents
     FROM contacts ct
     LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id AND cp.deleted_at IS NULL
     LEFT JOIN users u ON u.id = ct.owner_id
     WHERE ${whereSql}
     ORDER BY ct.updated_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...params, pageSize, offset)
    .all<Record<string, unknown>>();

  return c.json({
    contacts: results.map((r) => ({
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

contactsRoutes.post('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createContactSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de contacto inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const emailNorm = d.email?.trim().toLowerCase() || null;

  if (emailNorm) {
    const duplicate = await c.env.DB.prepare(
      `SELECT id FROM contacts WHERE tenant_id = ? AND lower(email) = ? AND deleted_at IS NULL`
    )
      .bind(tenantId, emailNorm)
      .first();
    if (duplicate) {
      return c.json(
        { error: 'Ya existe un contacto activo con ese correo en esta empresa.' },
        409
      );
    }
  }

  let companyId = d.company_id || null;
  let autoMatchedCompany = false;

  if (companyId) {
    const companyExists = await c.env.DB.prepare(
      'SELECT id FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
    )
      .bind(companyId, tenantId)
      .first();
    if (!companyExists) {
      return c.json({ error: 'Empresa asociada no encontrada.' }, 404);
    }
  } else if (d.auto_match_company && emailNorm) {
    // Auto-asociación B2B por dominio corporativo del correo
    const emailDomain = extractDomainFromEmail(emailNorm);
    if (emailDomain) {
      const matched = await c.env.DB.prepare(
        `SELECT id FROM companies WHERE tenant_id = ? AND lower(domain) = ? AND deleted_at IS NULL LIMIT 1`
      )
        .bind(tenantId, emailDomain)
        .first<{ id: string }>();
      if (matched) {
        companyId = matched.id;
        autoMatchedCompany = true;
      }
    }
  }

  const tenantRow = await c.env.DB.prepare(
    'SELECT name, currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ name: string; currency: string }>();
  const defaultCC = defaultCallingCodeForCurrency(tenantRow?.currency);
  const rawPhoneInput = d.phone?.trim() || null;
  const normalizedPhone =
    rawPhoneInput && !isMetaBsuid(rawPhoneInput)
      ? normalizeE164Phone(rawPhoneInput, defaultCC) || rawPhoneInput
      : null;
  const normalizedBsuid =
    d.whatsapp_bsuid?.trim() ||
    (rawPhoneInput && isMetaBsuid(rawPhoneInput) ? rawPhoneInput : null);
  const normalizedWaUsername = normalizeWhatsAppUsername(d.whatsapp_username);

  const id = createId('con');
  const ownerId =
    d.owner_id !== undefined
      ? d.owner_id
      : user.role === 'AGENCY_ADMIN'
        ? null
        : user.userId;

  await c.env.DB.prepare(
    `INSERT INTO contacts (
       id, tenant_id, company_id, first_name, last_name, email, phone,
       whatsapp_username, whatsapp_bsuid,
       document_id, instagram_handle, city, country, interest,
       job_title, buying_role, linkedin_url, lifecycle_stage, source, utm_campaign,
       external_lead_id, owner_id, custom_fields_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      companyId,
      d.first_name.trim(),
      d.last_name.trim(),
      emailNorm,
      normalizedPhone,
      normalizedWaUsername,
      normalizedBsuid,
      d.document_id?.trim() || null,
      d.instagram_handle?.trim() || null,
      d.city?.trim() || null,
      d.country?.trim() || null,
      d.interest?.trim() || null,
      d.job_title?.trim() || null,
      d.buying_role,
      d.linkedin_url?.trim() || null,
      d.lifecycle_stage,
      d.source,
      d.utm_campaign?.trim() || null,
      d.external_lead_id?.trim() || null,
      ownerId,
      JSON.stringify(d.custom_fields ?? {})
    )
    .run();

  apiLogger.info('CONTACTS', 'CONTACT_CREATED', {
    tenant_id: tenantId,
    contact_id: id,
    company_id: companyId,
    auto_matched_company: autoMatchedCompany,
  });

  // Disparar flujos de trabajo activos para `lead_created`
  const fullContactName = `${d.first_name.trim()} ${d.last_name.trim()}`.trim();
  const wfLeadWork = triggerTenantWorkflows({
    env: c.env,
    tenantId,
    triggerEvent: 'lead_created',
    entityType: 'contact',
    entityId: id,
    contactId: id,
    contactName: fullContactName,
    contactPhone: normalizedPhone || normalizedBsuid,
    assignedUserId: ownerId,
    variables: {
      cliente: fullContactName || 'Cliente',
      nombre: d.first_name.trim() || 'hola',
      empresa: tenantRow?.name ?? '',
      ciudad: d.city?.trim() || '',
    },
  }).catch(() => undefined);

  try {
    c.executionCtx.waitUntil(wfLeadWork);
  } catch {
    await wfLeadWork;
  }

  const created = await c.env.DB.prepare(
    `SELECT ct.*, cp.name AS company_name, u.name AS owner_name
     FROM contacts ct
     LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id
     LEFT JOIN users u ON u.id = ct.owner_id
     WHERE ct.id = ? AND ct.tenant_id = ?`
  )
    .bind(id, tenantId)
    .first<Record<string, unknown>>();

  return c.json(
    {
      contact: created
        ? {
            ...created,
            custom_fields: JSON.parse(
              String(created.custom_fields_json ?? '{}')
            ),
          }
        : { id },
      auto_matched_company: autoMatchedCompany,
    },
    201
  );
});

contactsRoutes.post('/import', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = bulkImportSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Lote CSV inválido (máximo 500 filas).', details: parsed.error.flatten() },
      400
    );
  }

  const { results: existingRows } = await c.env.DB.prepare(
    `SELECT lower(email) AS email, phone FROM contacts WHERE tenant_id = ? AND deleted_at IS NULL`
  )
    .bind(tenantId)
    .all<{ email: string | null; phone: string | null }>();

  const existingEmails = new Set(
    existingRows.map((r) => r.email).filter((v): v is string => Boolean(v))
  );
  const existingPhones = new Set(
    existingRows
      .map((r) => normalizePhoneDigits(r.phone))
      .filter((v): v is string => Boolean(v))
  );

  const stmts: D1PreparedStatement[] = [];
  let created = 0;
  let skipped = 0;

  for (const row of parsed.data.rows) {
    const emailNorm = row.email?.trim().toLowerCase() || null;
    const phoneNorm = normalizePhoneDigits(row.phone);

    if (
      (emailNorm && existingEmails.has(emailNorm)) ||
      (phoneNorm && existingPhones.has(phoneNorm))
    ) {
      skipped++;
      continue;
    }

    if (emailNorm) existingEmails.add(emailNorm);
    if (phoneNorm) existingPhones.add(phoneNorm);

    const ownerId = parsed.data.use_round_robin
      ? await pickNextRoundRobinOwner(c.env.DB, tenantId)
      : user.role === 'AGENCY_ADMIN'
        ? null
        : user.userId;

    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO contacts (
           id, tenant_id, first_name, last_name, email, phone,
           document_id, instagram_handle, city, interest, lifecycle_stage,
           source, utm_campaign, owner_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'lead', ?, ?, ?)`
      ).bind(
        createId('con'),
        tenantId,
        row.first_name.trim(),
        row.last_name.trim(),
        emailNorm,
        row.phone?.trim() || null,
        row.document_id?.trim() || null,
        row.instagram_handle?.trim() || null,
        row.city?.trim() || null,
        row.interest?.trim() || null,
        row.source,
        row.utm_campaign?.trim() || null,
        ownerId
      )
    );
    created++;
  }

  // Ejecutar en lotes seguros de 50 statements para respetar límites D1
  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }

  apiLogger.info('CONTACTS', 'BULK_CSV_IMPORT', {
    tenant_id: tenantId,
    created,
    skipped,
  });

  return c.json({ ok: true, created, skipped }, 201);
});

contactsRoutes.get('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const contactId = c.req.param('id');

  const contact = await c.env.DB.prepare(
    `SELECT ct.*, cp.name AS company_name, cp.domain AS company_domain, u.name AS owner_name
     FROM contacts ct
     LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id AND cp.deleted_at IS NULL
     LEFT JOIN users u ON u.id = ct.owner_id
     WHERE ct.id = ? AND ct.tenant_id = ? AND ct.deleted_at IS NULL`
  )
    .bind(contactId, tenantId)
    .first<Record<string, unknown>>();

  if (!contact) {
    return c.json({ error: 'Contacto no encontrado.' }, 404);
  }
  if (repRestricted && contact.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes acceder a tus propios contactos asignados.' }, 403);
  }

  const [dealsRes, tagsRes, timelineRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT d.*, ps.name AS stage_name, ps.color AS stage_color, cp.name AS company_name
       FROM deals d
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id
       WHERE d.tenant_id = ? AND d.primary_contact_id = ? AND d.deleted_at IS NULL
       ORDER BY d.updated_at DESC`
    )
      .bind(tenantId, contactId)
      .all(),
    c.env.DB.prepare(
      `SELECT t.id, t.name, t.color
       FROM entity_tags et
       JOIN tags t ON t.id = et.tag_id AND t.tenant_id = et.tenant_id
       WHERE et.tenant_id = ? AND et.entity_type = 'contact' AND et.entity_id = ?
       ORDER BY t.name ASC`
    )
      .bind(tenantId, contactId)
      .all(),
    c.env.DB.prepare(
      `SELECT a.*, actor.name AS actor_name, assignee.name AS assigned_to_name, d.title AS deal_title
       FROM activities a
       LEFT JOIN users actor ON actor.id = a.actor_user_id
       LEFT JOIN users assignee ON assignee.id = a.assigned_to_user_id
       LEFT JOIN deals d ON d.id = a.deal_id AND d.tenant_id = a.tenant_id
       WHERE a.tenant_id = ?
         AND (
           a.contact_id = ?
           OR a.deal_id IN (SELECT id FROM deals WHERE tenant_id = ? AND primary_contact_id = ?)
         )
       ORDER BY a.created_at DESC
       LIMIT 100`
    )
      .bind(tenantId, contactId, tenantId, contactId)
      .all(),
  ]);

  const dealRows = dealsRes.results as Array<Record<string, unknown>>;
  const openDeals = dealRows.filter((d) => d.status === 'open');
  const wonDeals = dealRows.filter((d) => d.status === 'won');

  return c.json({
    contact: {
      ...contact,
      custom_fields: JSON.parse(String(contact.custom_fields_json ?? '{}')),
    },
    summary: {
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
    deals: dealRows,
    tags: tagsRes.results,
    timeline: timelineRes.results,
  });
});

contactsRoutes.patch('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const contactId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchContactSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM contacts WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
  )
    .bind(contactId, tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Contacto no encontrado.' }, 404);
  }
  if (repRestricted && existing.owner_id !== user.userId) {
    return c.json({ error: 'Solo puedes editar tus propios contactos.' }, 403);
  }

  const d = parsed.data;
  const nextEmail =
    d.email !== undefined
      ? d.email?.trim().toLowerCase() || null
      : (existing.email as string | null);

  if (nextEmail && nextEmail !== existing.email) {
    const dup = await c.env.DB.prepare(
      `SELECT id FROM contacts WHERE tenant_id = ? AND lower(email) = ? AND id != ? AND deleted_at IS NULL`
    )
      .bind(tenantId, nextEmail, contactId)
      .first();
    if (dup) {
      return c.json(
        { error: 'Ya existe otro contacto con ese correo.' },
        409
      );
    }
  }

  if (d.company_id) {
    const cmp = await c.env.DB.prepare(
      'SELECT id FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL'
    )
      .bind(d.company_id, tenantId)
      .first();
    if (!cmp) {
      return c.json({ error: 'Empresa asociada no encontrada.' }, 404);
    }
  }

  const tenantCurrencyRow = await c.env.DB.prepare(
    'SELECT currency FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ currency: string }>();
  const defaultCC = defaultCallingCodeForCurrency(tenantCurrencyRow?.currency);

  let nextPhone: string | null = existing.phone as string | null;
  let nextBsuid: string | null = (existing.whatsapp_bsuid as string | null) ?? null;
  if (d.phone !== undefined) {
    const rawP = d.phone?.trim() || null;
    if (rawP && isMetaBsuid(rawP)) {
      nextPhone = null;
      nextBsuid = rawP;
    } else if (rawP) {
      nextPhone = normalizeE164Phone(rawP, defaultCC) || rawP;
    } else {
      nextPhone = null;
    }
  }
  if (d.whatsapp_bsuid !== undefined) {
    nextBsuid = d.whatsapp_bsuid?.trim() || null;
  }
  const nextWaUsername =
    d.whatsapp_username !== undefined
      ? normalizeWhatsAppUsername(d.whatsapp_username)
      : ((existing.whatsapp_username as string | null) ?? null);

  await c.env.DB.prepare(
    `UPDATE contacts
     SET company_id = ?, first_name = ?, last_name = ?, email = ?, phone = ?,
         whatsapp_username = ?, whatsapp_bsuid = ?,
         document_id = ?, instagram_handle = ?, city = ?, country = ?, interest = ?,
         job_title = ?, buying_role = ?, linkedin_url = ?, lifecycle_stage = ?,
         source = ?, utm_campaign = ?, external_lead_id = ?, owner_id = ?,
         custom_fields_json = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.company_id !== undefined ? d.company_id : existing.company_id,
      d.first_name?.trim() ?? existing.first_name,
      d.last_name !== undefined ? d.last_name.trim() : existing.last_name,
      nextEmail,
      nextPhone,
      nextWaUsername,
      nextBsuid,
      d.document_id !== undefined
        ? d.document_id?.trim() || null
        : existing.document_id,
      d.instagram_handle !== undefined
        ? d.instagram_handle?.trim() || null
        : existing.instagram_handle,
      d.city !== undefined ? d.city?.trim() || null : existing.city,
      d.country !== undefined ? d.country?.trim() || null : existing.country,
      d.interest !== undefined ? d.interest?.trim() || null : existing.interest,
      d.job_title !== undefined ? d.job_title?.trim() || null : existing.job_title,
      d.buying_role ?? existing.buying_role,
      d.linkedin_url !== undefined
        ? d.linkedin_url?.trim() || null
        : existing.linkedin_url,
      d.lifecycle_stage ?? existing.lifecycle_stage,
      d.source ?? existing.source,
      d.utm_campaign !== undefined
        ? d.utm_campaign?.trim() || null
        : existing.utm_campaign,
      d.external_lead_id !== undefined
        ? d.external_lead_id?.trim() || null
        : existing.external_lead_id,
      repRestricted
        ? existing.owner_id
        : d.owner_id !== undefined
          ? d.owner_id
          : existing.owner_id,
      d.custom_fields !== undefined
        ? JSON.stringify(d.custom_fields)
        : existing.custom_fields_json,
      contactId,
      tenantId
    )
    .run();

  return c.json({ ok: true, id: contactId });
});

contactsRoutes.delete('/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const contactId = c.req.param('id');

  const res = repRestricted
    ? await c.env.DB.prepare(
        `UPDATE contacts
         SET deleted_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND owner_id = ? AND deleted_at IS NULL`
      )
        .bind(contactId, tenantId, user.userId)
        .run()
    : await c.env.DB.prepare(
        `UPDATE contacts
         SET deleted_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
      )
        .bind(contactId, tenantId)
        .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Contacto no encontrado.' }, 404);
  }

  return c.json({ ok: true, id: contactId });
});
