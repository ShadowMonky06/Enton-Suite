import { Hono } from 'hono';
import { z } from 'zod';
import {
  dispatchOutboundMessage,
  TenantChannelRow,
} from '../../lib/channel-dispatcher';
import { resolveSecretKeyMaterial } from '../../lib/crypto';
import { createId } from '../../lib/ids';
import {
  buildBumpInboxVersionStmt,
  getSafeExecutionCtx,
  publishInboxRealtimeEvent,
} from '../../lib/inbox-sync';
import { apiLogger } from '../../lib/logger';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const launchRepurchaseBroadcastSchema = z.object({
  name: z.string().min(2, 'Ingresa un nombre para la campaña.').max(120),
  template_name: z
    .string()
    .min(1, 'Selecciona o ingresa el nombre de la plantilla Meta.')
    .max(120),
  template_language: z.string().min(2).max(20).default('es'),
  template_body_preview: z.string().max(1500).optional().default(''),
  template_param_templates: z.array(z.string().max(240)).max(10).default([]),
  contact_ids: z
    .array(z.string().min(1))
    .min(1, 'Selecciona al menos 1 cliente para enviar.')
    .max(40, 'Máximo 40 destinatarios por lote (seguro para el límite de subrequests en Cloudflare Free).'),
  min_days_since_delivery: z.number().int().min(0).max(365).default(30),
  skip_recent_cooldown_days: z.number().int().min(0).max(90).default(7),
});

function interpolateBroadcastText(
  tpl: string,
  vars: {
    nombre: string;
    cliente: string;
    ultima_oferta: string;
    empresa: string;
    dias: string;
    ciudad: string;
  }
): string {
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, rawKey) => {
    const k = String(rawKey).toLowerCase();
    if (k === 'nombre' || k === 'first_name') return vars.nombre;
    if (k === 'cliente' || k === 'full_name') return vars.cliente;
    if (k === 'ultima_oferta' || k === 'oferta' || k === 'last_offer') {
      return vars.ultima_oferta;
    }
    if (k === 'empresa' || k === 'tienda' || k === 'tenant') {
      return vars.empresa;
    }
    if (k === 'dias' || k === 'days_since') return vars.dias;
    if (k === 'ciudad' || k === 'city') return vars.ciudad;
    return '';
  });
}

function buildRenderedTemplatePreview(
  templateName: string,
  bodyPreview: string,
  renderedParams: string[]
): string {
  const base = bodyPreview.trim();
  if (!base) {
    return renderedParams.length > 0
      ? `[Plantilla Meta: ${templateName}] ${renderedParams.join(' · ')}`
      : `[Plantilla Meta: ${templateName}]`;
  }
  let out = base;
  renderedParams.forEach((val, idx) => {
    const token = new RegExp(`\\{\\{\\s*${idx + 1}\\s*\\}\\}`, 'g');
    out = out.replace(token, val);
  });
  return out;
}

function parseSqlDateMs(raw?: string | null): number | null {
  if (!raw) return null;
  const iso = raw.includes('T')
    ? raw.endsWith('Z')
      ? raw
      : `${raw}Z`
    : `${raw.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export const broadcastsRoutes = new Hono<AppEnv>();

// Privacidad y seguridad Meta WABA: solo Dueño de Empresa o Agencia puede lanzar
// broadcasts masivos y ver atribución financiera de margen/CPA.
broadcastsRoutes.use('*', requireAuth, requireTenantContext, requireOwnerOrAgency);

/**
 * 1. AUDIENCIA DEL RADAR DE RECOMPRA (clientes entregados hace N+ días)
 *    Incluye historial de último envío para evitar spam accidental.
 */
broadcastsRoutes.get('/repurchase-audience', async (c) => {
  const tenantId = c.get('tenantId');
  const minDays = Math.min(
    365,
    Math.max(0, Number(c.req.query('min_days') ?? 30) || 0)
  );
  const cooldownDays = Math.min(
    90,
    Math.max(0, Number(c.req.query('cooldown_days') ?? 7) || 0)
  );
  const q = c.req.query('q')?.trim().toLowerCase() ?? '';

  const [tenantRow, waChannel, rawRes] = await Promise.all([
    c.env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ name: string; currency: string }>(),
    c.env.DB.prepare(
      `SELECT provider, status, display_name FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<{ provider: string; status: string; display_name: string }>(),
    c.env.DB.prepare(
      `SELECT d.primary_contact_id AS contact_id,
              ct.first_name,
              ct.last_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone,
              ct.whatsapp_username,
              ct.whatsapp_bsuid,
              ct.city,
              COUNT(DISTINCT dos.deal_id) AS orders_count,
              COALESCE(SUM(dos.gross_revenue_cents), 0) AS lifetime_cents,
              MAX(COALESCE(dos.delivered_at, dos.sold_at)) AS last_delivered_at,
              CAST(ROUND(julianday('now') - julianday(MAX(COALESCE(dos.delivered_at, dos.sold_at)))) AS INTEGER) AS days_since,
              (
                SELECT dos2.offer_name_snapshot
                FROM deal_offer_sales dos2
                JOIN deals d2 ON d2.id = dos2.deal_id AND d2.tenant_id = dos2.tenant_id
                WHERE dos2.tenant_id = ? AND d2.primary_contact_id = d.primary_contact_id
                  AND d2.deleted_at IS NULL AND d2.status = 'won'
                  AND dos2.fulfillment_status = 'delivered'
                ORDER BY COALESCE(dos2.delivered_at, dos2.sold_at) DESC
                LIMIT 1
              ) AS last_offer_name,
              (
                SELECT MAX(br.sent_at)
                FROM broadcast_recipients br
                WHERE br.tenant_id = ? AND br.contact_id = d.primary_contact_id
                  AND br.status = 'sent'
              ) AS last_broadcast_sent_at
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered'
         AND ct.deleted_at IS NULL
       GROUP BY d.primary_contact_id
       HAVING days_since >= ?
       ORDER BY days_since DESC, lifetime_cents DESC
       LIMIT 150`
    )
      .bind(tenantId, tenantId, tenantId, minDays)
      .all<Record<string, unknown>>(),
  ]);

  const nowMs = Date.now();
  let audience = rawRes.results.map((r) => {
    const lastSent = r.last_broadcast_sent_at
      ? String(r.last_broadcast_sent_at)
      : null;
    const lastSentMs = parseSqlDateMs(lastSent);
    const daysSinceLastBroadcast =
      lastSentMs != null
        ? Math.max(0, Math.floor((nowMs - lastSentMs) / (24 * 60 * 60 * 1000)))
        : null;
    const phone = r.phone ? String(r.phone) : null;
    const bsuid = r.whatsapp_bsuid ? String(r.whatsapp_bsuid) : null;
    const hasTarget = Boolean(phone || bsuid);
    const inCooldown =
      cooldownDays > 0 &&
      daysSinceLastBroadcast != null &&
      daysSinceLastBroadcast < cooldownDays;

    return {
      contact_id: String(r.contact_id),
      first_name: String(r.first_name ?? '').trim(),
      last_name: String(r.last_name ?? '').trim(),
      contact_name: String(r.contact_name ?? '').trim() || 'Cliente',
      phone,
      whatsapp_username: r.whatsapp_username
        ? String(r.whatsapp_username)
        : null,
      whatsapp_bsuid: bsuid,
      city: r.city ? String(r.city) : null,
      orders_count: Number(r.orders_count ?? 1),
      lifetime_cents: Number(r.lifetime_cents ?? 0),
      last_offer_name: String(r.last_offer_name ?? 'Pedido anterior'),
      last_delivered_at: String(r.last_delivered_at),
      days_since: Math.max(0, Number(r.days_since ?? 0)),
      last_broadcast_sent_at: lastSent,
      days_since_last_broadcast: daysSinceLastBroadcast,
      has_whatsapp_target: hasTarget,
      in_cooldown: inCooldown,
    };
  });

  if (q) {
    audience = audience.filter((a) => {
      const hay = `${a.contact_name} ${a.phone ?? ''} ${a.whatsapp_username ?? ''} ${a.city ?? ''} ${a.last_offer_name}`.toLowerCase();
      return hay.includes(q);
    });
  }

  const contactableCount = audience.filter((a) => a.has_whatsapp_target).length;
  const recentlyMessagedCount = audience.filter((a) => a.in_cooldown).length;
  const potentialLifetimeCents = audience.reduce(
    (acc, a) => acc + a.lifetime_cents,
    0
  );

  const whatsappConnected =
    waChannel?.provider === 'WHATSAPP_CLOUD' && waChannel?.status === 'connected';

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    tenant_name: tenantRow?.name ?? '',
    whatsapp_connected: whatsappConnected,
    whatsapp_provider: waChannel?.provider ?? 'SANDBOX',
    min_days: minDays,
    cooldown_days: cooldownDays,
    summary: {
      eligible_count: audience.length,
      contactable_count: contactableCount,
      recently_messaged_count: recentlyMessagedCount,
      potential_lifetime_cents: potentialLifetimeCents,
    },
    audience,
  });
});

/**
 * 2. HISTORIAL DE CAMPAÑAS + ATRIBUCIÓN REAL DE RECOMPRAS A CPA S/ 0
 *    - Cruza `broadcast_recipients` (status='sent') con:
 *      (a) respuestas entrantes (`messages.direction='inbound'`) en los 30 días posteriores
 *      (b) nuevas ventas ganadas (`deal_offer_sales`) del contacto en los 30 días posteriores
 *          (sin doble conteo: cada recompra se atribuye a la campaña más reciente previa).
 *    - Calcula ahorro estimado frente al CPA promedio pagado en Meta Ads últimos 30 días.
 */
broadcastsRoutes.get('/campaigns', async (c) => {
  const tenantId = c.get('tenantId');
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  const [
    tenantRow,
    campaignsRes,
    recipientsRes,
    inboundMsgsRes,
    salesRes,
    paidAdsSpendRow,
    delivered30dRow,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ currency: string }>(),
    c.env.DB.prepare(
      `SELECT bc.*, u.name AS created_by_name
       FROM broadcast_campaigns bc
       LEFT JOIN users u ON u.id = bc.created_by_user_id
       WHERE bc.tenant_id = ?
       ORDER BY bc.created_at DESC
       LIMIT 50`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT id, campaign_id, contact_id, conversation_id, status, sent_at
       FROM broadcast_recipients
       WHERE tenant_id = ? AND status = 'sent' AND sent_at IS NOT NULL`
    )
      .bind(tenantId)
      .all<{
        id: string;
        campaign_id: string;
        contact_id: string;
        conversation_id: string | null;
        status: string;
        sent_at: string;
      }>(),
    c.env.DB.prepare(
      `SELECT m.conversation_id, cv.contact_id, m.created_at
       FROM messages m
       JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
       WHERE m.tenant_id = ? AND m.direction = 'inbound'
         AND cv.contact_id IN (
           SELECT DISTINCT contact_id FROM broadcast_recipients
           WHERE tenant_id = ? AND status = 'sent'
         )`
    )
      .bind(tenantId, tenantId)
      .all<{ conversation_id: string; contact_id: string; created_at: string }>(),
    c.env.DB.prepare(
      `SELECT dos.id AS sale_id, dos.deal_id, d.primary_contact_id AS contact_id,
              dos.gross_revenue_cents, dos.contribution_margin_cents,
              dos.fulfillment_status, dos.sold_at
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ?
         AND d.deleted_at IS NULL
         AND d.status = 'won'
         AND dos.fulfillment_status != 'cancelled'
         AND dos.fulfillment_status != 'returned'
         AND d.primary_contact_id IN (
           SELECT DISTINCT contact_id FROM broadcast_recipients
           WHERE tenant_id = ? AND status = 'sent'
         )`
    )
      .bind(tenantId, tenantId)
      .all<{
        sale_id: string;
        deal_id: string;
        contact_id: string;
        gross_revenue_cents: number;
        contribution_margin_cents: number;
        fulfillment_status: string;
        sold_at: string;
      }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(ROUND(SUM(spend) * 100), 0) AS spend_cents
       FROM growth_ad_creatives
       WHERE tenant_id = ? AND spend > 0`
    )
      .bind(tenantId)
      .first<{ spend_cents: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT dos.deal_id) AS cnt
       FROM deal_offer_sales dos
       JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
       WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
         AND dos.fulfillment_status = 'delivered' AND dos.sold_at >= ?`
    )
      .bind(tenantId, since30d)
      .first<{ cnt: number }>(),
  ]);

  const ATTRIBUTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

  // Indexar destinatarios enviados por contacto para atribución sin doble conteo
  const sendsByContact = new Map<
    string,
    Array<{ campaign_id: string; sent_ms: number }>
  >();
  for (const rec of recipientsRes.results) {
    const ms = parseSqlDateMs(rec.sent_at);
    if (ms == null) continue;
    const list = sendsByContact.get(rec.contact_id) ?? [];
    list.push({ campaign_id: rec.campaign_id, sent_ms: ms });
    sendsByContact.set(rec.contact_id, list);
  }
  for (const list of sendsByContact.values()) {
    list.sort((a, b) => a.sent_ms - b.sent_ms);
  }

  // Calcular respuestas (inbound dentro de 30 días posteriores al envío)
  const repliedContactsByCampaign = new Map<string, Set<string>>();
  for (const msg of inboundMsgsRes.results) {
    const msgMs = parseSqlDateMs(msg.created_at);
    if (msgMs == null) continue;
    const sends = sendsByContact.get(msg.contact_id);
    if (!sends) continue;
    // Atribuir respuesta a la campaña más reciente enviada antes del mensaje entrante
    let matched: string | null = null;
    for (const s of sends) {
      if (s.sent_ms <= msgMs && msgMs - s.sent_ms <= ATTRIBUTION_WINDOW_MS) {
        matched = s.campaign_id;
      }
    }
    if (matched) {
      const set = repliedContactsByCampaign.get(matched) ?? new Set<string>();
      set.add(msg.contact_id);
      repliedContactsByCampaign.set(matched, set);
    }
  }

  // Calcular recompras atribuidas a CPA S/ 0 (sin doble conteo entre campañas)
  const statsByCampaign = new Map<
    string,
    {
      repurchased_orders: number;
      delivered_repurchased_orders: number;
      attributed_revenue_cents: number;
      attributed_contribution_cents: number;
    }
  >();

  for (const sale of salesRes.results) {
    const soldMs = parseSqlDateMs(sale.sold_at);
    if (soldMs == null) continue;
    const sends = sendsByContact.get(sale.contact_id);
    if (!sends) continue;
    let matched: string | null = null;
    for (const s of sends) {
      if (s.sent_ms <= soldMs && soldMs - s.sent_ms <= ATTRIBUTION_WINDOW_MS) {
        matched = s.campaign_id;
      }
    }
    if (matched) {
      const cur = statsByCampaign.get(matched) ?? {
        repurchased_orders: 0,
        delivered_repurchased_orders: 0,
        attributed_revenue_cents: 0,
        attributed_contribution_cents: 0,
      };
      cur.repurchased_orders += 1;
      if (sale.fulfillment_status === 'delivered') {
        cur.delivered_repurchased_orders += 1;
      }
      cur.attributed_revenue_cents += Number(sale.gross_revenue_cents ?? 0);
      cur.attributed_contribution_cents += Number(
        sale.contribution_margin_cents ?? 0
      );
      statsByCampaign.set(matched, cur);
    }
  }

  let totalSent = 0;
  let totalReplied = 0;
  let totalRepurchasedOrders = 0;
  let totalRevenueCents = 0;
  let totalContributionCents = 0;

  const campaigns = campaignsRes.results.map((row) => {
    const id = String(row.id);
    const sentCount = Number(row.sent_count ?? 0);
    const repliedCount = repliedContactsByCampaign.get(id)?.size ?? 0;
    const attr = statsByCampaign.get(id) ?? {
      repurchased_orders: 0,
      delivered_repurchased_orders: 0,
      attributed_revenue_cents: 0,
      attributed_contribution_cents: 0,
    };

    totalSent += sentCount;
    totalReplied += repliedCount;
    totalRepurchasedOrders += attr.repurchased_orders;
    totalRevenueCents += attr.attributed_revenue_cents;
    totalContributionCents += attr.attributed_contribution_cents;

    let paramsArr: string[] = [];
    try {
      paramsArr = JSON.parse(String(row.template_params_json || '[]'));
    } catch {
      paramsArr = [];
    }

    return {
      id,
      name: String(row.name),
      template_name: String(row.template_name),
      template_language: String(row.template_language || 'es'),
      template_body_preview: String(row.template_body_preview || ''),
      template_params: paramsArr,
      min_days_since_delivery: Number(row.min_days_since_delivery ?? 30),
      status: String(row.status),
      delivery_mode: String(row.delivery_mode || 'sandbox'),
      total_recipients: Number(row.total_recipients ?? 0),
      sent_count: sentCount,
      failed_count: Number(row.failed_count ?? 0),
      skipped_count: Number(row.skipped_count ?? 0),
      replied_count: repliedCount,
      reply_rate_pct:
        sentCount > 0 ? Math.round((repliedCount / sentCount) * 1000) / 10 : 0,
      repurchased_orders: attr.repurchased_orders,
      delivered_repurchased_orders: attr.delivered_repurchased_orders,
      conversion_rate_pct:
        sentCount > 0
          ? Math.round((attr.repurchased_orders / sentCount) * 1000) / 10
          : 0,
      attributed_revenue_cents: attr.attributed_revenue_cents,
      attributed_contribution_cents: attr.attributed_contribution_cents,
      ad_spend_cents: 0,
      real_cpa_cents: 0,
      created_by_name: row.created_by_name ? String(row.created_by_name) : null,
      started_at: row.started_at ? String(row.started_at) : null,
      completed_at: row.completed_at ? String(row.completed_at) : null,
      created_at: String(row.created_at),
    };
  });

  const paidSpendCents = Number(paidAdsSpendRow?.spend_cents ?? 0);
  const delivered30d = Number(delivered30dRow?.cnt ?? 0);
  const benchmarkPaidCpaCents =
    paidSpendCents > 0 && delivered30d > 0
      ? Math.round(paidSpendCents / delivered30d)
      : 0;
  const estimatedAdSavingsCents =
    benchmarkPaidCpaCents * totalRepurchasedOrders;

  return c.json({
    currency: tenantRow?.currency ?? 'PEN',
    totals: {
      campaigns_count: campaigns.length,
      total_sent: totalSent,
      total_replied: totalReplied,
      total_repurchased_orders: totalRepurchasedOrders,
      total_attributed_revenue_cents: totalRevenueCents,
      total_attributed_contribution_cents: totalContributionCents,
      benchmark_paid_cpa_cents: benchmarkPaidCpaCents,
      estimated_ad_savings_cents: estimatedAdSavingsCents,
      real_cpa_cents: 0,
    },
    campaigns,
  });
});

/**
 * 3. DETALLE DE DESTINATARIOS DE UNA CAMPAÑA
 */
broadcastsRoutes.get('/campaigns/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const campaignId = c.req.param('id');

  const campaign = await c.env.DB.prepare(
    `SELECT * FROM broadcast_campaigns WHERE id = ? AND tenant_id = ?`
  )
    .bind(campaignId, tenantId)
    .first<Record<string, unknown>>();

  if (!campaign) {
    return c.json({ error: 'Campaña no encontrada.' }, 404);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT br.*,
            TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
            ct.phone AS contact_phone,
            ct.whatsapp_username AS contact_whatsapp_username,
            ct.whatsapp_bsuid AS contact_whatsapp_bsuid,
            ct.city AS contact_city,
            EXISTS (
              SELECT 1 FROM messages m
              WHERE m.tenant_id = br.tenant_id
                AND m.conversation_id = br.conversation_id
                AND m.direction = 'inbound'
                AND br.sent_at IS NOT NULL
                AND m.created_at >= br.sent_at
            ) AS replied,
            (
              SELECT COALESCE(SUM(dos.gross_revenue_cents), 0)
              FROM deal_offer_sales dos
              JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
              WHERE dos.tenant_id = br.tenant_id
                AND d.primary_contact_id = br.contact_id
                AND d.deleted_at IS NULL
                AND d.status = 'won'
                AND dos.fulfillment_status NOT IN ('cancelled', 'returned')
                AND br.sent_at IS NOT NULL
                AND dos.sold_at >= br.sent_at
            ) AS repurchased_revenue_cents
     FROM broadcast_recipients br
     JOIN contacts ct ON ct.id = br.contact_id AND ct.tenant_id = br.tenant_id
     WHERE br.tenant_id = ? AND br.campaign_id = ?
     ORDER BY CASE br.status WHEN 'sent' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, br.created_at ASC`
  )
    .bind(tenantId, campaignId)
    .all<Record<string, unknown>>();

  return c.json({
    campaign,
    recipients: results.map((r) => ({
      id: String(r.id),
      contact_id: String(r.contact_id),
      contact_name: String(r.contact_name ?? '').trim() || 'Cliente',
      contact_phone: r.contact_phone ? String(r.contact_phone) : null,
      contact_whatsapp_username: r.contact_whatsapp_username
        ? String(r.contact_whatsapp_username)
        : null,
      contact_whatsapp_bsuid: r.contact_whatsapp_bsuid
        ? String(r.contact_whatsapp_bsuid)
        : null,
      contact_city: r.contact_city ? String(r.contact_city) : null,
      conversation_id: r.conversation_id ? String(r.conversation_id) : null,
      status: String(r.status),
      delivery_mode: String(r.delivery_mode || 'sandbox'),
      rendered_body: String(r.rendered_body || ''),
      external_message_id: r.external_message_id
        ? String(r.external_message_id)
        : null,
      error_message: r.error_message ? String(r.error_message) : null,
      sent_at: r.sent_at ? String(r.sent_at) : null,
      replied: Number(r.replied ?? 0) === 1,
      repurchased_revenue_cents: Number(r.repurchased_revenue_cents ?? 0),
    })),
  });
});

/**
 * 4. LANZAR CAMPAÑA / BROADCAST DE RECOMPRA EN LOTE CONTROLADO (Plantilla Meta)
 *    - Máximo 50 destinatarios por lote (control de cuota Meta + Workers)
 *    - Protege con enfriamiento anti-spam (`skip_recent_cooldown_days`)
 *    - Registra cada mensaje en `conversations` + `messages` para continuidad en Bandeja
 */
broadcastsRoutes.post('/repurchase/launch', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');

  const body = await c.req.json().catch(() => null);
  const parsed = launchRepurchaseBroadcastSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message || 'Datos de campaña inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const uniqueContactIds = Array.from(new Set(d.contact_ids));
  const placeholders = uniqueContactIds.map(() => '?').join(',');

  const [tenantRow, waChannel, contactsRes] = await Promise.all([
    c.env.DB.prepare('SELECT name, currency FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ name: string; currency: string }>(),
    c.env.DB.prepare(
      `SELECT * FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<TenantChannelRow>(),
    c.env.DB.prepare(
      `SELECT ct.id AS contact_id,
              ct.first_name,
              ct.last_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS contact_name,
              ct.phone,
              ct.whatsapp_username,
              ct.whatsapp_bsuid,
              ct.city,
              (
                SELECT dos.offer_name_snapshot
                FROM deal_offer_sales dos
                JOIN deals dl ON dl.id = dos.deal_id AND dl.tenant_id = dos.tenant_id
                WHERE dos.tenant_id = ct.tenant_id
                  AND dl.primary_contact_id = ct.id
                  AND dl.deleted_at IS NULL AND dl.status = 'won'
                  AND dos.fulfillment_status = 'delivered'
                ORDER BY COALESCE(dos.delivered_at, dos.sold_at) DESC
                LIMIT 1
              ) AS last_offer_name,
              (
                SELECT CAST(ROUND(julianday('now') - julianday(MAX(COALESCE(dos.delivered_at, dos.sold_at)))) AS INTEGER)
                FROM deal_offer_sales dos
                JOIN deals dl ON dl.id = dos.deal_id AND dl.tenant_id = dos.tenant_id
                WHERE dos.tenant_id = ct.tenant_id
                  AND dl.primary_contact_id = ct.id
                  AND dl.deleted_at IS NULL AND dl.status = 'won'
                  AND dos.fulfillment_status = 'delivered'
              ) AS days_since,
              (
                SELECT MAX(br.sent_at)
                FROM broadcast_recipients br
                WHERE br.tenant_id = ct.tenant_id
                  AND br.contact_id = ct.id
                  AND br.status = 'sent'
              ) AS last_broadcast_sent_at
       FROM contacts ct
       WHERE ct.tenant_id = ? AND ct.deleted_at IS NULL
         AND ct.id IN (${placeholders})`
    )
      .bind(tenantId, ...uniqueContactIds)
      .all<Record<string, unknown>>(),
  ]);

  if (contactsRes.results.length === 0) {
    return c.json(
      { error: 'No se encontraron contactos válidos para esta empresa.' },
      404
    );
  }

  const isLiveWhatsApp =
    waChannel?.provider === 'WHATSAPP_CLOUD' && waChannel?.status === 'connected';
  const deliveryMode: 'live' | 'sandbox' = isLiveWhatsApp ? 'live' : 'sandbox';
  const tenantName = tenantRow?.name || 'nuestra tienda';
  const campaignId = createId('brc');
  const nowSql = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const nowMs = Date.now();
  const secretKeyMaterial = resolveSecretKeyMaterial(c.env);

  await c.env.DB.prepare(
    `INSERT INTO broadcast_campaigns (
       id, tenant_id, name, channel, campaign_type,
       template_name, template_language, template_body_preview, template_params_json,
       min_days_since_delivery, status, delivery_mode, total_recipients,
       created_by_user_id, started_at
     ) VALUES (?, ?, ?, 'WHATSAPP', 'repurchase', ?, ?, ?, ?, ?, 'sending', ?, ?, ?, ?)`
  )
    .bind(
      campaignId,
      tenantId,
      d.name.trim(),
      d.template_name.trim(),
      d.template_language.trim(),
      d.template_body_preview.trim(),
      JSON.stringify(d.template_param_templates),
      d.min_days_since_delivery,
      deliveryMode,
      contactsRes.results.length,
      user.userId,
      nowSql
    )
    .run();

  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  const recipientResults: Array<Record<string, unknown>> = [];

  // Procesar en lotes controlados de 4 concurrentes para cuidar límites de Meta y Workers
  const CONCURRENCY = 4;
  for (let i = 0; i < contactsRes.results.length; i += CONCURRENCY) {
    const chunk = contactsRes.results.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (row) => {
        const contactId = String(row.contact_id);
        const firstName = String(row.first_name ?? '').trim() || 'hola';
        const fullName = String(row.contact_name ?? '').trim() || firstName;
        const phone = row.phone ? String(row.phone).trim() : null;
        const bsuid = row.whatsapp_bsuid
          ? String(row.whatsapp_bsuid).trim()
          : null;
        const targetAddress = phone || bsuid || null;
        const lastOffer =
          (row.last_offer_name ? String(row.last_offer_name) : '') ||
          'tu último pedido';
        const daysSince = String(Math.max(0, Number(row.days_since ?? 0)));
        const city = row.city ? String(row.city) : '';
        const recId = createId('brec');

        // 1. Validar que tenga canal WhatsApp alcanzable
        if (!targetAddress) {
          skippedCount++;
          await c.env.DB.prepare(
            `INSERT INTO broadcast_recipients (
               id, tenant_id, campaign_id, contact_id, status, delivery_mode, error_message
             ) VALUES (?, ?, ?, ?, 'skipped', ?, ?)`
          )
            .bind(
              recId,
              tenantId,
              campaignId,
              contactId,
              deliveryMode,
              'Contacto sin número ni BSUID de WhatsApp.'
            )
            .run();
          recipientResults.push({
            id: recId,
            contact_id: contactId,
            contact_name: fullName,
            status: 'skipped',
            error_message: 'Contacto sin número ni BSUID de WhatsApp.',
          });
          return;
        }

        // 2. Validar enfriamiento anti-spam
        const lastSentMs = parseSqlDateMs(
          row.last_broadcast_sent_at ? String(row.last_broadcast_sent_at) : null
        );
        if (
          d.skip_recent_cooldown_days > 0 &&
          lastSentMs != null &&
          nowMs - lastSentMs <
            d.skip_recent_cooldown_days * 24 * 60 * 60 * 1000
        ) {
          skippedCount++;
          const reason = `Omitido por enfriamiento (ya recibió campaña en los últimos ${d.skip_recent_cooldown_days} días).`;
          await c.env.DB.prepare(
            `INSERT INTO broadcast_recipients (
               id, tenant_id, campaign_id, contact_id, recipient_address, status, delivery_mode, error_message
             ) VALUES (?, ?, ?, ?, ?, 'skipped', ?, ?)`
          )
            .bind(
              recId,
              tenantId,
              campaignId,
              contactId,
              targetAddress,
              deliveryMode,
              reason
            )
            .run();
          recipientResults.push({
            id: recId,
            contact_id: contactId,
            contact_name: fullName,
            status: 'skipped',
            error_message: reason,
          });
          return;
        }

        // 3. Renderizar variables dinámicas de la plantilla Meta
        const renderedParams = d.template_param_templates.map((tpl) =>
          interpolateBroadcastText(tpl, {
            nombre: firstName,
            cliente: fullName,
            ultima_oferta: lastOffer,
            empresa: tenantName,
            dias: daysSince,
            ciudad: city,
          }).trim()
        );
        const renderedBody = buildRenderedTemplatePreview(
          d.template_name.trim(),
          d.template_body_preview,
          renderedParams
        );

        // 4. Buscar o crear conversación WHATSAPP del contacto para continuidad 100% en Bandeja
        let conv = await c.env.DB.prepare(
          `SELECT id, external_thread_id FROM conversations
           WHERE tenant_id = ? AND contact_id = ? AND channel = 'WHATSAPP'
           ORDER BY updated_at DESC LIMIT 1`
        )
          .bind(tenantId, contactId)
          .first<{ id: string; external_thread_id: string | null }>();

        let convId: string;
        if (!conv) {
          convId = createId('cnv');
          await c.env.DB.prepare(
            `INSERT INTO conversations (
               id, tenant_id, contact_id, channel, external_thread_id, status,
               assigned_to_user_id, last_message_preview, last_message_at
             ) VALUES (?, ?, ?, 'WHATSAPP', ?, 'open', ?, ?, datetime('now'))`
          )
            .bind(
              convId,
              tenantId,
              contactId,
              targetAddress,
              user.role === 'AGENCY_ADMIN' ? null : user.userId,
              renderedBody.slice(0, 140)
            )
            .run();
        } else {
          convId = conv.id;
        }

        // 5. Despachar Plantilla Meta oficial (live) o simulación controlada (sandbox)
        const msgId = createId('msg');
        const dispatch = await dispatchOutboundMessage({
          channelConfig: waChannel ?? null,
          secretKeyMaterial,
          recipientPhone: targetAddress,
          recipientEmail: null,
          externalThreadId: conv?.external_thread_id ?? targetAddress,
          subject: null,
          body: renderedBody,
          template: {
            name: d.template_name.trim(),
            language: d.template_language.trim(),
            params: renderedParams,
          },
          conversationId: convId,
          messageId: msgId,
        });

        const msgMeta = {
          mode: dispatch.mode,
          message_type: 'template',
          template_name: d.template_name.trim(),
          template_language: d.template_language.trim(),
          template_params: renderedParams,
          broadcast_campaign_id: campaignId,
          broadcast_campaign_name: d.name.trim(),
        };

        const sentNowSql = new Date()
          .toISOString()
          .replace('T', ' ')
          .slice(0, 19);

        if (dispatch.deliveryStatus === 'sent') {
          sentCount++;
        } else {
          failedCount++;
        }

        await c.env.DB.batch([
          c.env.DB.prepare(
            `INSERT INTO messages (
               id, tenant_id, conversation_id, direction, sender_type, sender_user_id,
               body, delivery_status, external_message_id, error_message, metadata_json
             ) VALUES (?, ?, ?, 'outbound', 'agent', ?, ?, ?, ?, ?, ?)`
          ).bind(
            msgId,
            tenantId,
            convId,
            user.userId,
            renderedBody,
            dispatch.deliveryStatus,
            dispatch.externalMessageId,
            dispatch.errorMessage,
            JSON.stringify(msgMeta)
          ),
          c.env.DB.prepare(
            `UPDATE conversations
             SET last_message_preview = ?, last_message_at = datetime('now'),
                 updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          ).bind(renderedBody.slice(0, 140), convId, tenantId),
          c.env.DB.prepare(
            `INSERT INTO broadcast_recipients (
               id, tenant_id, campaign_id, contact_id, conversation_id, message_id,
               recipient_address, rendered_body, status, delivery_mode,
               external_message_id, error_message, sent_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            recId,
            tenantId,
            campaignId,
            contactId,
            convId,
            msgId,
            targetAddress,
            renderedBody,
            dispatch.deliveryStatus === 'sent' ? 'sent' : 'failed',
            dispatch.mode,
            dispatch.externalMessageId,
            dispatch.errorMessage,
            dispatch.deliveryStatus === 'sent' ? sentNowSql : null
          ),
        ]);

        recipientResults.push({
          id: recId,
          contact_id: contactId,
          contact_name: fullName,
          conversation_id: convId,
          status: dispatch.deliveryStatus === 'sent' ? 'sent' : 'failed',
          delivery_mode: dispatch.mode,
          rendered_body: renderedBody,
          error_message: dispatch.errorMessage,
        });
      })
    );
  }

  const finalStatus: 'completed' | 'partial' | 'failed' =
    sentCount > 0 && failedCount === 0
      ? 'completed'
      : sentCount > 0
        ? 'partial'
        : skippedCount === contactsRes.results.length
          ? 'completed'
          : 'failed';

  const completedSql = new Date().toISOString().replace('T', ' ').slice(0, 19);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE broadcast_campaigns
       SET status = ?, sent_count = ?, failed_count = ?, skipped_count = ?,
           completed_at = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).bind(
      finalStatus,
      sentCount,
      failedCount,
      skippedCount,
      completedSql,
      campaignId,
      tenantId
    ),
    buildBumpInboxVersionStmt(c.env.DB, tenantId),
  ]);

  if (sentCount > 0) {
    const firstConvId =
      (recipientResults.find((r) => typeof r.conversation_id === 'string')
        ?.conversation_id as string | undefined) ?? '';
    publishInboxRealtimeEvent(c.env, getSafeExecutionCtx(c), tenantId, {
      type: 'message_outbound',
      conversation_id: firstConvId,
      preview: `Broadcast ${d.name.trim()}: ${sentCount} plantilla(s) enviada(s)`,
      channel: 'WHATSAPP',
    });
  }

  apiLogger.info('BROADCASTS', 'REPURCHASE_CAMPAIGN_LAUNCHED', {
    tenant_id: tenantId,
    campaign_id: campaignId,
    template_name: d.template_name.trim(),
    mode: deliveryMode,
    sent_count: sentCount,
    failed_count: failedCount,
    skipped_count: skippedCount,
  });

  return c.json(
    {
      campaign: {
        id: campaignId,
        name: d.name.trim(),
        template_name: d.template_name.trim(),
        template_language: d.template_language.trim(),
        status: finalStatus,
        delivery_mode: deliveryMode,
        total_recipients: contactsRes.results.length,
        sent_count: sentCount,
        failed_count: failedCount,
        skipped_count: skippedCount,
        completed_at: completedSql,
      },
      recipients: recipientResults,
    },
    201
  );
});
