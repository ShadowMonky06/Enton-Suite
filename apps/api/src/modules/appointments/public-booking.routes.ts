import { Hono } from 'hono';
import { z } from 'zod';
import { createId, normalizePhoneDigits } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { getClientIp, recordRateLimitAttempt } from '../../lib/rate-limit';
import { pickNextRoundRobinOwner } from '../../lib/round-robin';
import { AppEnv } from '../../types/env';

const publicBookSchema = z.object({
  first_name: z.string().min(2, 'Tu nombre es obligatorio.').max(80),
  last_name: z.string().max(80).default(''),
  phone: z.string().min(6, 'Ingresa un teléfono o WhatsApp válido.').max(30),
  email: z.string().email('Correo inválido.').nullable().optional(),
  service_title: z.string().min(2).max(120).default('Evaluación / Asesoría'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Hora inválida (HH:MM).'),
  notes: z.string().max(600).default(''),
});

function hasAppointmentsModule(raw: string | null | undefined): boolean {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) && arr.includes('appointments');
  } catch {
    return false;
  }
}

export const publicBookingRoutes = new Hono<AppEnv>();

publicBookingRoutes.get('/:tenantSlug', async (c) => {
  const slug = c.req.param('tenantSlug').trim().toLowerCase();

  const tenant = await c.env.DB.prepare(
    `SELECT id, slug, name, industry, currency, timezone, status, enabled_modules,
            logo_url, brand_primary, brand_secondary, login_motion, tagline
     FROM tenants
     WHERE lower(slug) = ? AND status != 'suspended'`
  )
    .bind(slug)
    .first<Record<string, unknown>>();

  if (!tenant) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  if (!hasAppointmentsModule(String(tenant.enabled_modules ?? '[]'))) {
    return c.json(
      {
        error: 'El agendamiento en línea no está habilitado para esta empresa.',
        code: 'MODULE_DISABLED',
      },
      403
    );
  }

  const { results: products } = await c.env.DB.prepare(
    `SELECT id, name, category, unit_price_cents, currency
     FROM products
     WHERE tenant_id = ? AND active = 1
     ORDER BY name ASC
     LIMIT 12`
  )
    .bind(String(tenant.id))
    .all();

  return c.json({
    brand: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      industry: tenant.industry,
      currency: tenant.currency,
      timezone: tenant.timezone,
      logo_url: tenant.logo_url,
      brand_primary: tenant.brand_primary,
      brand_secondary: tenant.brand_secondary,
      login_motion: tenant.login_motion,
      tagline: tenant.tagline,
    },
    services: products,
  });
});

publicBookingRoutes.post('/:tenantSlug', async (c) => {
  const clientIp = getClientIp(c.req);
  const bookingLimit = await recordRateLimitAttempt({
    db: c.env.DB,
    key: `pub_book:ip:${clientIp}`,
    maxAttempts: 15,
    windowSeconds: 900,
    blockSeconds: 900,
  });
  if (!bookingLimit.allowed) {
    c.header('Retry-After', String(bookingLimit.retryAfterSec));
    return c.json(
      { error: 'Demasiadas reservas desde esta conexión. Intenta más tarde.' },
      429
    );
  }

  const slug = c.req.param('tenantSlug').trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  const parsed = publicBookSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de reserva inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const tenant = await c.env.DB.prepare(
    `SELECT id, slug, name, currency, status, enabled_modules
     FROM tenants
     WHERE lower(slug) = ? AND status != 'suspended'`
  )
    .bind(slug)
    .first<{
      id: string;
      slug: string;
      name: string;
      currency: string;
      status: string;
      enabled_modules: string;
    }>();

  if (!tenant) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }
  if (!hasAppointmentsModule(tenant.enabled_modules)) {
    return c.json(
      {
        error: 'El agendamiento en línea no está habilitado para esta empresa.',
        code: 'MODULE_DISABLED',
      },
      403
    );
  }

  const d = parsed.data;
  const emailNorm = d.email?.trim().toLowerCase() || null;
  const phoneDigits = normalizePhoneDigits(d.phone);

  // Deduplicar contacto por correo o teléfono
  let contactId: string | null = null;
  let ownerId: string | null = null;

  if (emailNorm) {
    const byEmail = await c.env.DB.prepare(
      `SELECT id, owner_id FROM contacts WHERE tenant_id = ? AND lower(email) = ? AND deleted_at IS NULL LIMIT 1`
    )
      .bind(tenant.id, emailNorm)
      .first<{ id: string; owner_id: string | null }>();
    if (byEmail) {
      contactId = byEmail.id;
      ownerId = byEmail.owner_id;
    }
  }

  if (!contactId && phoneDigits) {
    const { results: phoneRows } = await c.env.DB.prepare(
      `SELECT id, phone, owner_id FROM contacts WHERE tenant_id = ? AND phone IS NOT NULL AND deleted_at IS NULL`
    )
      .bind(tenant.id)
      .all<{ id: string; phone: string | null; owner_id: string | null }>();
    const match = phoneRows.find((r) => normalizePhoneDigits(r.phone) === phoneDigits);
    if (match) {
      contactId = match.id;
      ownerId = match.owner_id;
    }
  }

  if (!ownerId) {
    ownerId = await pickNextRoundRobinOwner(c.env.DB, tenant.id);
  }

  if (!contactId) {
    contactId = createId('con');
    await c.env.DB.prepare(
      `INSERT INTO contacts
         (id, tenant_id, first_name, last_name, email, phone, interest, lifecycle_stage, source, owner_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'qualified', 'WEB', ?)`
    )
      .bind(
        contactId,
        tenant.id,
        d.first_name.trim(),
        d.last_name.trim(),
        emailNorm,
        d.phone.trim(),
        d.service_title.trim(),
        ownerId
      )
      .run();
  }

  // Vincular a oportunidad abierta existente o crear una nueva en la primera etapa
  const existingDeal = await c.env.DB.prepare(
    `SELECT id FROM deals WHERE tenant_id = ? AND primary_contact_id = ? AND status = 'open' AND deleted_at IS NULL LIMIT 1`
  )
    .bind(tenant.id, contactId)
    .first<{ id: string }>();

  let dealId = existingDeal?.id ?? null;
  if (!dealId) {
    const stage = await c.env.DB.prepare(
      `SELECT ps.id, ps.pipeline_id
       FROM pipeline_stages ps
       JOIN pipelines p ON p.id = ps.pipeline_id AND p.tenant_id = ps.tenant_id
       WHERE ps.tenant_id = ? AND p.is_default = 1 AND ps.stage_type = 'open'
       ORDER BY ps.position ASC
       LIMIT 1`
    )
      .bind(tenant.id)
      .first<{ id: string; pipeline_id: string }>();

    if (stage) {
      dealId = createId('dl');
      await c.env.DB.prepare(
        `INSERT INTO deals
           (id, tenant_id, pipeline_id, stage_id, primary_contact_id, owner_id, title, amount_cents, currency, status, stage_entered_at, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'open', datetime('now'), 'WEB')`
      )
        .bind(
          dealId,
          tenant.id,
          stage.pipeline_id,
          stage.id,
          contactId,
          ownerId,
          `${d.service_title.trim()} · ${d.first_name.trim()}`,
          tenant.currency
        )
        .run();
    }
  }

  const startsAt = `${d.date} ${d.time}:00`;
  const endDate = new Date(`${d.date}T${d.time}:00Z`);
  endDate.setUTCMinutes(endDate.getUTCMinutes() + 45);
  const endsAt = endDate.toISOString().replace('T', ' ').slice(0, 19);
  const appointmentId = createId('apt');

  await c.env.DB.prepare(
    `INSERT INTO appointments
       (id, tenant_id, title, contact_id, deal_id, assigned_to_user_id, starts_at, ends_at, status, location_or_link, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'Reserva en línea', ?)`
  )
    .bind(
      appointmentId,
      tenant.id,
      `${d.service_title.trim()} · ${d.first_name.trim()}`,
      contactId,
      dealId,
      ownerId,
      startsAt,
      endsAt,
      d.notes.trim()
    )
    .run();

  apiLogger.info('APPOINTMENTS', 'PUBLIC_BOOKING_CREATED', {
    tenant_id: tenant.id,
    appointment_id: appointmentId,
    contact_id: contactId,
    deal_id: dealId,
  });

  return c.json(
    {
      ok: true,
      appointment_id: appointmentId,
      starts_at: startsAt,
      ends_at: endsAt,
      tenant_name: tenant.name,
    },
    201
  );
});
