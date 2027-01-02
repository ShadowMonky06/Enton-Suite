import { Hono } from 'hono';
import { z } from 'zod';
import {
  loadTenantAiPresellerBundle,
  resolveTenantAiSuiteAccess,
  simulateAiPresellerReply,
} from '../../lib/ai-preseller';
import { recordAuditLog } from '../../lib/audit';
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  resolveSecretKeyMaterial,
} from '../../lib/crypto';
import { DEFAULT_LOST_REASONS } from '../../lib/defaults';
import { createId, generateSecretToken, slugify } from '../../lib/ids';
import { verifyMetaInstagramConnection } from '../../lib/instagram-meta';
import { apiLogger } from '../../lib/logger';
import { loadTenantTaxConfig } from '../../lib/profitability-engine';
import { computeDaysUntilIsoDate, loadPlanCatalog, resolveDisplayPlanName } from '../../lib/saas-plans';
import {
  DEFAULT_OFF_HOURS_REPLY,
  loadTenantSlaConfig,
  parseBusinessHoursJson,
} from '../../lib/sla-business-hours';
import {
  checkMetaWabaSubscription,
  createMetaWhatsAppTemplate,
  deleteMetaWhatsAppTemplate,
  exchangeMetaEmbeddedSignupCode,
  fetchMetaWhatsAppTemplates,
  META_GRAPH_VERSION,
  registerMetaPhoneNumber,
  sendMetaWhatsAppMessage,
  subscribeMetaWabaApp,
  updateMetaWhatsAppTemplate,
  verifyMetaWhatsAppConnection,
} from '../../lib/whatsapp-meta';
import {
  requireAuth,
  requireOwnerOrAgency,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

const channelKeySchema = z.enum(['WHATSAPP', 'EMAIL', 'INSTAGRAM', 'WEBCHAT']);

const patchChannelSchema = z.object({
  provider: z
    .enum([
      'WHATSAPP_CLOUD',
      'RESEND_EMAIL',
      'META_MESSAGING',
      'CUSTOM_WEBHOOK',
      'SANDBOX',
    ])
    .optional(),
  status: z.enum(['connected', 'sandbox', 'disconnected']).optional(),
  display_name: z.string().max(100).optional(),
  external_id: z.string().nullable().optional(),
  config: z
    .object({
      access_token: z.string().optional(),
      app_secret: z.string().optional(),
      clear_app_secret: z.boolean().optional(),
      waba_id: z.string().optional(),
      api_key: z.string().optional(),
      from_email: z.string().optional(),
      outbound_webhook_url: z.string().optional(),
    })
    .optional(),
  regenerate_secret: z.boolean().optional(),
  regenerate_verify_token: z.boolean().optional(),
});

const verifyWhatsAppSchema = z.object({
  phone_number_id: z.string().optional(),
  waba_id: z.string().optional(),
  access_token: z.string().optional(),
  app_secret: z.string().optional(),
  display_name: z.string().max(100).optional(),
});

const verifyInstagramSchema = z.object({
  account_id: z.string().min(4, 'Ingresa tu Instagram Account ID o Page ID.'),
  access_token: z.string().optional(),
  app_secret: z.string().optional(),
  display_name: z.string().max(100).optional(),
});

const registerWhatsAppPhoneSchema = z.object({
  pin: z
    .string()
    .regex(/^\d{6}$/, 'El PIN debe contener exactamente 6 dígitos numéricos.'),
});

const testWhatsAppSendSchema = z.object({
  to_phone: z.string().min(7, 'Ingresa un número de WhatsApp válido con código de país.'),
  mode: z.enum(['template', 'text']).default('template'),
  template_name: z.string().min(1).max(120).optional().default('hello_world'),
  template_language: z.string().min(2).max(15).optional().default('en_US'),
  body: z.string().max(1000).optional(),
});

const patchAutomationSchema = z.object({
  round_robin_enabled: z.boolean().optional(),
  conversion_webhook_url: z.string().url().nullable().or(z.literal('')).optional(),
  conversion_webhook_secret: z.string().nullable().optional(),
  regenerate_lead_secret: z.boolean().optional(),
  restrict_reps_to_own_records: z.boolean().optional(),
  allow_member_csv_export: z.boolean().optional(),
  lost_reasons: z.array(z.string().min(1).max(80)).min(1).max(20).optional(),
  sla_enabled: z.boolean().optional(),
  sla_warning_minutes: z.number().int().min(1).max(1440).optional(),
  sla_breach_minutes: z.number().int().min(2).max(2880).optional(),
  sla_auto_reassign_enabled: z.boolean().optional(),
  sla_auto_reassign_minutes: z.number().int().min(2).max(2880).optional(),
  business_hours_enabled: z.boolean().optional(),
  business_hours: z
    .object({
      days: z.array(z.number().int().min(0).max(6)).max(7),
      start: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
      end: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    })
    .optional(),
  off_hours_auto_reply_enabled: z.boolean().optional(),
  off_hours_auto_reply_text: z.string().min(5).max(1000).optional(),
});

const createCustomFieldSchema = z.object({
  entity_type: z.enum(['contact', 'deal']),
  label: z.string().min(2).max(60),
  field_key: z.string().min(2).max(40).optional(),
  field_type: z.enum(['text', 'number', 'select', 'date', 'boolean']).default('text'),
  options: z.array(z.string().min(1).max(60)).default([]),
  required: z.boolean().default(false),
});

const patchCustomFieldSchema = z.object({
  label: z.string().min(2).max(60).optional(),
  options: z.array(z.string().min(1).max(60)).optional(),
  required: z.boolean().optional(),
  active: z.boolean().optional(),
  position: z.number().int().nonnegative().optional(),
});

function parseLostReasons(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((v) => String(v));
    }
  } catch {
    // fallback
  }
  return DEFAULT_LOST_REASONS;
}

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.use('*', requireAuth, requireTenantContext);

// Configuración no sensible accesible para todo el equipo del tenant (privacidad, motivos, campos personalizados, módulos y Add-Ons)
settingsRoutes.get('/workspace-config', async (c) => {
  const tenantId = c.get('tenantId');
  const [settingsRow, customFieldsRes, addonsRes, taxConfig, activeOffersRow, slaBundle] =
    await Promise.all([
    c.env.DB.prepare(
      `SELECT restrict_reps_to_own_records, allow_member_csv_export, lost_reasons_json,
              workspace_mode, standalone_addon_id, growth_api_url, growth_tenant_id, growth_interop_secret
       FROM tenant_settings WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<{
        restrict_reps_to_own_records: number;
        allow_member_csv_export: number;
        lost_reasons_json: string;
        workspace_mode: string;
        standalone_addon_id: string | null;
        growth_api_url: string | null;
        growth_tenant_id: string | null;
        growth_interop_secret: string | null;
      }>(),
    c.env.DB.prepare(
      `SELECT * FROM custom_field_definitions
       WHERE tenant_id = ? AND active = 1
       ORDER BY entity_type ASC, position ASC, created_at ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT addon_id, status, billing_mode, trial_ends_at
       FROM tenant_addons
       WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .all<{
        addon_id: string;
        status: string;
        billing_mode: string;
        trial_ends_at: string | null;
      }>(),
    loadTenantTaxConfig(c.env.DB, tenantId),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM sales_offers WHERE tenant_id = ? AND active = 1`
    )
      .bind(tenantId)
      .first<{ cnt: number }>(),
    loadTenantSlaConfig(c.env.DB, tenantId),
  ]);

  const activeExtensions = c.get('tenantActiveExtensions') ?? [];
  const activeOffersCount = Number(activeOffersRow?.cnt ?? 0);
  const enabledModules = c.get('tenantEnabledModules') ?? [];
  const activeAddons = c.get('tenantActiveAddons') ?? [];
  const hasProfitability =
    enabledModules.includes('profitability') ||
    activeAddons.includes('addon_profitability') ||
    activeExtensions.includes('ext_entongrowth');

  return c.json({
    enabled_modules: enabledModules,
    active_addons: activeAddons,
    active_extensions: activeExtensions,
    addons: addonsRes.results,
    workspace_mode: (settingsRow?.workspace_mode || 'suite') as
      | 'suite'
      | 'standalone',
    standalone_addon_id: settingsRow?.standalone_addon_id ?? null,
    growth_connected: activeExtensions.includes('ext_entongrowth'),
    restrict_reps_to_own_records:
      Number(settingsRow?.restrict_reps_to_own_records ?? 0) === 1,
    allow_member_csv_export:
      Number(settingsRow?.allow_member_csv_export ?? 0) === 1,
    rep_restricted: c.get('repRestricted'),
    can_export_csv: c.get('allowMemberCsvExport'),
    lost_reasons: parseLostReasons(settingsRow?.lost_reasons_json),
    tax_config:
      c.get('user').role === 'CLIENT_MEMBER'
        ? { ...taxConfig, manual_ad_spend_cents: 0 }
        : taxConfig,
    active_offers_count: activeOffersCount,
    require_offer_on_won_active:
      hasProfitability && taxConfig.require_offer_on_won && activeOffersCount > 0,
    sla_config: slaBundle.config,
    business_hours_status: slaBundle.business_status,
    custom_fields: customFieldsRes.results.map((cf) => ({
      ...cf,
      required: Number(cf.required ?? 0) === 1,
      active: Number(cf.active ?? 1) === 1,
      options: JSON.parse(String(cf.options_json ?? '[]')),
    })),
  });
});

// CRUD de Campos Personalizados (contact / deal)
settingsRoutes.get('/custom-fields', async (c) => {
  const tenantId = c.get('tenantId');
  const entityType = c.req.query('entity_type')?.trim();
  const includeInactive = c.req.query('include_inactive') === '1';

  const whereParts = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (entityType === 'contact' || entityType === 'deal') {
    whereParts.push('entity_type = ?');
    params.push(entityType);
  }
  if (!includeInactive) {
    whereParts.push('active = 1');
  }

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM custom_field_definitions
     WHERE ${whereParts.join(' AND ')}
     ORDER BY entity_type ASC, position ASC, created_at ASC`
  )
    .bind(...params)
    .all<Record<string, unknown>>();

  return c.json({
    custom_fields: results.map((cf) => ({
      ...cf,
      required: Number(cf.required ?? 0) === 1,
      active: Number(cf.active ?? 1) === 1,
      options: JSON.parse(String(cf.options_json ?? '[]')),
    })),
  });
});

settingsRoutes.post('/custom-fields', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = createCustomFieldSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de campo personalizado inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const d = parsed.data;
  const fieldKey = (d.field_key ? slugify(d.field_key) : slugify(d.label)).replace(/-/g, '_');
  if (!fieldKey || fieldKey.length < 2) {
    return c.json({ error: 'La clave del campo no es válida.' }, 400);
  }

  const exists = await c.env.DB.prepare(
    `SELECT id FROM custom_field_definitions WHERE tenant_id = ? AND entity_type = ? AND field_key = ?`
  )
    .bind(tenantId, d.entity_type, fieldKey)
    .first();
  if (exists) {
    return c.json(
      { error: `Ya existe un campo "${fieldKey}" para esta entidad.` },
      409
    );
  }

  const maxPos = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(position), -1) AS max_pos FROM custom_field_definitions WHERE tenant_id = ? AND entity_type = ?`
  )
    .bind(tenantId, d.entity_type)
    .first<{ max_pos: number }>();

  const id = createId('cfd');
  await c.env.DB.prepare(
    `INSERT INTO custom_field_definitions
       (id, tenant_id, entity_type, field_key, label, field_type, options_json, required, position, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(
      id,
      tenantId,
      d.entity_type,
      fieldKey,
      d.label.trim(),
      d.field_type,
      JSON.stringify(d.field_type === 'select' ? d.options : []),
      d.required ? 1 : 0,
      Number(maxPos?.max_pos ?? -1) + 1
    )
    .run();

  return c.json({ id, field_key: fieldKey }, 201);
});

settingsRoutes.patch('/custom-fields/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchCustomFieldSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Datos inválidos.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM custom_field_definitions WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Campo personalizado no encontrado.' }, 404);
  }

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE custom_field_definitions
     SET label = ?, options_json = ?, required = ?, active = ?, position = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`
  )
    .bind(
      d.label?.trim() ?? existing.label,
      d.options !== undefined ? JSON.stringify(d.options) : existing.options_json,
      d.required !== undefined ? (d.required ? 1 : 0) : existing.required,
      d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      d.position !== undefined ? d.position : existing.position,
      id,
      tenantId
    )
    .run();

  return c.json({ ok: true, id });
});

settingsRoutes.delete('/custom-fields/:id', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(
    'DELETE FROM custom_field_definitions WHERE id = ? AND tenant_id = ?'
  )
    .bind(id, tenantId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Campo personalizado no encontrado.' }, 404);
  }
  return c.json({ ok: true, id });
});

settingsRoutes.get('/channels', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');

  // Asegurar que los canales omnicanal base (incluyendo INSTAGRAM) existan con su verify_token listo
  const existingRows = await c.env.DB.prepare(
    `SELECT channel FROM tenant_channels WHERE tenant_id = ?`
  )
    .bind(tenantId)
    .all<{ channel: string }>();
  const existingSet = new Set(existingRows.results.map((r) => r.channel));
  const ensureDefaults: Array<{ channel: string; display: string }> = [
    { channel: 'WHATSAPP', display: 'WhatsApp Business' },
    { channel: 'INSTAGRAM', display: 'Instagram Direct' },
    { channel: 'EMAIL', display: 'Correo Corporativo' },
  ];
  for (const item of ensureDefaults) {
    if (!existingSet.has(item.channel)) {
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO tenant_channels (
           id, tenant_id, channel, provider, status, display_name,
           webhook_secret, verify_token, config_json
         ) VALUES (?, ?, ?, 'SANDBOX', 'sandbox', ?, ?, ?, '{}')`
      )
        .bind(
          createId('chn'),
          tenantId,
          item.channel,
          item.display,
          generateSecretToken('whsec'),
          generateSecretToken('verify')
        )
        .run();
    }
  }

  const [tenantRow, channelsRes] = await Promise.all([
    c.env.DB.prepare('SELECT slug FROM tenants WHERE id = ?')
      .bind(tenantId)
      .first<{ slug: string }>(),
    c.env.DB.prepare(
      `SELECT id, tenant_id, channel, provider, status, display_name, external_id,
              webhook_secret, verify_token, config_json, updated_at
       FROM tenant_channels
       WHERE tenant_id = ?
       ORDER BY channel ASC`
    )
      .bind(tenantId)
      .all<Record<string, unknown>>(),
  ]);

  const channels = channelsRes.results.map((ch) => {
    let parsedCfg: Record<string, string> = {};
    try {
      parsedCfg = JSON.parse(String(ch.config_json || '{}'));
    } catch {
      parsedCfg = {};
    }
    return {
      id: ch.id,
      channel: ch.channel,
      provider: ch.provider,
      status: ch.status,
      display_name: ch.display_name,
      external_id: ch.external_id,
      webhook_secret: ch.webhook_secret,
      verify_token: ch.verify_token,
      from_email: parsedCfg.from_email || '',
      outbound_webhook_url: parsedCfg.outbound_webhook_url || '',
      waba_id: parsedCfg.waba_id || '',
      has_access_token: Boolean(parsedCfg.access_token),
      has_app_secret: Boolean(parsedCfg.app_secret),
      secrets_encrypted:
        isEncryptedSecret(parsedCfg.access_token) ||
        isEncryptedSecret(parsedCfg.app_secret) ||
        isEncryptedSecret(parsedCfg.api_key),
      verified_name: parsedCfg.verified_name || null,
      display_phone_number: parsedCfg.display_phone_number || null,
      quality_rating: parsedCfg.quality_rating || null,
      code_verification_status: parsedCfg.code_verification_status || null,
      waba_subscribed: parsedCfg.waba_subscribed === 'true',
      phone_registered: parsedCfg.phone_registered === 'true',
      meta_api_version: META_GRAPH_VERSION,
      verified_at: parsedCfg.verified_at || null,
      last_webhook_at: parsedCfg.last_webhook_at || null,
      last_webhook_diagnostic: parsedCfg.last_webhook_diagnostic || null,
      has_credentials: Boolean(
        parsedCfg.access_token ||
          parsedCfg.api_key ||
          parsedCfg.outbound_webhook_url
      ),
      updated_at: ch.updated_at,
    };
  });

  return c.json({
    tenant_slug: tenantRow?.slug ?? '',
    channels,
  });
});

settingsRoutes.patch('/channels/:channel', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const channelParam = channelKeySchema.safeParse(
    c.req.param('channel').toUpperCase()
  );
  if (!channelParam.success) {
    return c.json({ error: 'Canal no soportado.' }, 400);
  }
  const channel = channelParam.data;

  const body = await c.req.json().catch(() => null);
  const parsed = patchChannelSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Configuración de canal inválida.', details: parsed.error.flatten() },
      400
    );
  }

  const d = parsed.data;
  const existing = await c.env.DB.prepare(
    `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = ?`
  )
    .bind(tenantId, channel)
    .first<Record<string, unknown>>();

  let prevCfg: Record<string, string> = {};
  if (existing?.config_json) {
    try {
      prevCfg = JSON.parse(String(existing.config_json));
    } catch {
      prevCfg = {};
    }
  }

  const keyMaterial = resolveSecretKeyMaterial(c.env);
  const nextCfg: Record<string, string> = { ...prevCfg };
  if (d.config) {
    if (d.config.access_token !== undefined && d.config.access_token.trim()) {
      nextCfg.access_token = keyMaterial
        ? await encryptSecret(d.config.access_token.trim(), keyMaterial)
        : d.config.access_token.trim();
    }
    if (d.config.clear_app_secret) {
      delete nextCfg.app_secret;
    } else if (d.config.app_secret !== undefined && d.config.app_secret.trim()) {
      nextCfg.app_secret = keyMaterial
        ? await encryptSecret(d.config.app_secret.trim(), keyMaterial)
        : d.config.app_secret.trim();
    }
    if (d.config.waba_id !== undefined) {
      nextCfg.waba_id = d.config.waba_id.trim();
    }
    if (d.config.api_key !== undefined && d.config.api_key.trim()) {
      nextCfg.api_key = keyMaterial
        ? await encryptSecret(d.config.api_key.trim(), keyMaterial)
        : d.config.api_key.trim();
    }
    if (d.config.from_email !== undefined) {
      nextCfg.from_email = d.config.from_email.trim();
    }
    if (d.config.outbound_webhook_url !== undefined) {
      nextCfg.outbound_webhook_url = d.config.outbound_webhook_url.trim();
    }
  }

  const nextWebhookSecret = d.regenerate_secret
    ? generateSecretToken('whsec')
    : String(existing?.webhook_secret || generateSecretToken('whsec'));
  const nextVerifyToken = d.regenerate_verify_token
    ? generateSecretToken('verify')
    : String(existing?.verify_token || generateSecretToken('verify'));

  if (existing) {
    await c.env.DB.prepare(
      `UPDATE tenant_channels
       SET provider = ?, status = ?, display_name = ?, external_id = ?,
           webhook_secret = ?, verify_token = ?, config_json = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(
        d.provider ?? existing.provider,
        d.status ?? existing.status,
        d.display_name?.trim() ?? existing.display_name,
        d.external_id !== undefined ? d.external_id?.trim() || null : existing.external_id,
        nextWebhookSecret,
        nextVerifyToken,
        JSON.stringify(nextCfg),
        existing.id,
        tenantId
      )
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO tenant_channels (
         id, tenant_id, channel, provider, status, display_name, external_id,
         webhook_secret, verify_token, config_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        createId('chn'),
        tenantId,
        channel,
        d.provider ?? 'SANDBOX',
        d.status ?? 'sandbox',
        d.display_name?.trim() || `${channel} Principal`,
        d.external_id?.trim() || null,
        nextWebhookSecret,
        nextVerifyToken,
        JSON.stringify(nextCfg)
      )
      .run();
  }

  apiLogger.info('SETTINGS', 'CHANNEL_UPDATED', {
    tenant_id: tenantId,
    channel,
    provider: d.provider ?? existing?.provider ?? 'SANDBOX',
  });

  return c.json({ ok: true, channel, verify_token: nextVerifyToken });
});

// Verifica credenciales oficiales de Meta WhatsApp Cloud API contra graph.facebook.com y guarda cifrado
settingsRoutes.post(
  '/channels/whatsapp/verify',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const parsed = verifyWhatsAppSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return c.json({ error: 'Datos de verificación inválidos.' }, 400);
    }

    const d = parsed.data;
    const existing = await c.env.DB.prepare(
      `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<Record<string, unknown>>();

    let prevCfg: Record<string, string> = {};
    if (existing?.config_json) {
      try {
        prevCfg = JSON.parse(String(existing.config_json)) as Record<string, string>;
      } catch {
        prevCfg = {};
      }
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const phoneNumberId =
      d.phone_number_id?.trim() || String(existing?.external_id ?? '').trim();
    const rawToken =
      d.access_token?.trim() ||
      (await decryptSecret(prevCfg.access_token, keyMaterial).catch(() => null)) ||
      '';

    if (!phoneNumberId || !rawToken) {
      return c.json(
        {
          error:
            'Ingresa el Phone Number ID y el Access Token permanente de Meta antes de verificar.',
        },
        400
      );
    }

    const check = await verifyMetaWhatsAppConnection({
      phoneNumberId,
      accessToken: rawToken,
    });

    if (!check.ok) {
      return c.json(
        {
          ok: false,
          error: check.error || 'Meta rechazó las credenciales.',
          error_code: check.error_code,
        },
        400
      );
    }

    const nextCfg: Record<string, string> = {
      ...prevCfg,
      access_token: keyMaterial
        ? await encryptSecret(rawToken, keyMaterial)
        : rawToken,
      verified_name: check.verified_name || prevCfg.verified_name || '',
      display_phone_number:
        check.display_phone_number || prevCfg.display_phone_number || '',
      quality_rating: check.quality_rating || prevCfg.quality_rating || '',
      code_verification_status:
        check.code_verification_status || prevCfg.code_verification_status || '',
      verified_at: new Date().toISOString(),
    };

    if (d.waba_id !== undefined && d.waba_id.trim()) {
      nextCfg.waba_id = d.waba_id.trim();
    }
    if (d.app_secret !== undefined && d.app_secret.trim()) {
      nextCfg.app_secret = keyMaterial
        ? await encryptSecret(d.app_secret.trim(), keyMaterial)
        : d.app_secret.trim();
    }

    // Consultar automáticamente si la App ya está suscrita al WABA (subscribed_apps)
    if (nextCfg.waba_id) {
      const subCheck = await checkMetaWabaSubscription({
        wabaId: nextCfg.waba_id,
        accessToken: rawToken,
      });
      if (subCheck.ok) {
        nextCfg.waba_subscribed = subCheck.subscribed ? 'true' : 'false';
      }
    }

    const displayName =
      d.display_name?.trim() ||
      check.verified_name ||
      String(existing?.display_name || 'WhatsApp Business Cloud');

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE tenant_channels
         SET provider = 'WHATSAPP_CLOUD',
             status = 'connected',
             display_name = ?,
             external_id = ?,
             config_json = ?,
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      )
        .bind(displayName, phoneNumberId, JSON.stringify(nextCfg), existing.id, tenantId)
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO tenant_channels (
           id, tenant_id, channel, provider, status, display_name, external_id,
           webhook_secret, verify_token, config_json
         ) VALUES (?, ?, 'WHATSAPP', 'WHATSAPP_CLOUD', 'connected', ?, ?, ?, ?, ?)`
      )
        .bind(
          createId('chn'),
          tenantId,
          displayName,
          phoneNumberId,
          generateSecretToken('whsec'),
          generateSecretToken('verify'),
          JSON.stringify(nextCfg)
        )
        .run();
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'WHATSAPP_CLOUD_CONNECTED',
      message: `WhatsApp Cloud API conectado (${check.display_phone_number || phoneNumberId}).`,
    });

    return c.json({
      ok: true,
      phone_number_id: phoneNumberId,
      display_phone_number: check.display_phone_number ?? null,
      verified_name: check.verified_name ?? null,
      quality_rating: check.quality_rating ?? null,
      code_verification_status: check.code_verification_status ?? null,
      waba_subscribed: nextCfg.waba_subscribed === 'true',
      meta_api_version: META_GRAPH_VERSION,
      verified_at: nextCfg.verified_at,
    });
  }
);

// Verificar y conectar Instagram DM real (Meta Messaging API / Graph API)
settingsRoutes.post(
  '/channels/instagram/verify',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = verifyInstagramSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message || 'Datos de Instagram inválidos.' },
        400
      );
    }

    const existing = await c.env.DB.prepare(
      `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = 'INSTAGRAM'`
    )
      .bind(tenantId)
      .first<Record<string, unknown>>();

    let prevCfg: Record<string, string> = {};
    if (existing?.config_json) {
      try {
        prevCfg = JSON.parse(String(existing.config_json)) as Record<string, string>;
      } catch {
        prevCfg = {};
      }
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const d = parsed.data;
    let rawToken = d.access_token?.trim() || '';
    if (!rawToken && prevCfg.access_token) {
      rawToken =
        (await decryptSecret(prevCfg.access_token, keyMaterial).catch(() => '')) ||
        '';
    }
    if (!rawToken) {
      return c.json(
        { error: 'Ingresa tu Access Token de Meta Messaging para Instagram.' },
        400
      );
    }

    const check = await verifyMetaInstagramConnection({
      accountId: d.account_id.trim(),
      accessToken: rawToken,
    });
    if (!check.ok) {
      return c.json({ ok: false, error: check.error }, 400);
    }

    const nextCfg: Record<string, string> = {
      ...prevCfg,
      access_token: keyMaterial
        ? await encryptSecret(rawToken, keyMaterial)
        : rawToken,
      verified_at: new Date().toISOString(),
    };
    if (check.username) nextCfg.verified_name = `@${check.username}`;
    else if (check.name) nextCfg.verified_name = check.name;

    if (d.app_secret?.trim()) {
      nextCfg.app_secret = keyMaterial
        ? await encryptSecret(d.app_secret.trim(), keyMaterial)
        : d.app_secret.trim();
    }

    const displayName =
      d.display_name?.trim() ||
      (check.username ? `Instagram @${check.username}` : check.name) ||
      String(existing?.display_name || 'Instagram Direct');

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE tenant_channels
         SET provider = 'META_MESSAGING',
             status = 'connected',
             display_name = ?,
             external_id = ?,
             config_json = ?,
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      )
        .bind(displayName, check.accountId, JSON.stringify(nextCfg), existing.id, tenantId)
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO tenant_channels (
           id, tenant_id, channel, provider, status, display_name, external_id,
           webhook_secret, verify_token, config_json
         ) VALUES (?, ?, 'INSTAGRAM', 'META_MESSAGING', 'connected', ?, ?, ?, ?, ?)`
      )
        .bind(
          createId('chn'),
          tenantId,
          displayName,
          check.accountId,
          generateSecretToken('whsec'),
          generateSecretToken('verify'),
          JSON.stringify(nextCfg)
        )
        .run();
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'INSTAGRAM_DM_CONNECTED',
      message: `Instagram DM conectado (${check.username ? `@${check.username}` : check.accountId}).`,
    });

    return c.json({
      ok: true,
      account_id: check.accountId,
      name: check.name ?? null,
      username: check.username ?? null,
      verified_at: nextCfg.verified_at,
    });
  }
);

// Suscribe la App al WABA (`POST /{waba_id}/subscribed_apps`) para que Meta entregue los webhooks entrantes
settingsRoutes.post(
  '/channels/whatsapp/subscribe-app',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');

    const waChannel = await c.env.DB.prepare(
      `SELECT id, config_json FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<{ id: string; config_json: string }>();

    let cfg: Record<string, string> = {};
    if (waChannel?.config_json) {
      try {
        cfg = JSON.parse(waChannel.config_json) as Record<string, string>;
      } catch {
        cfg = {};
      }
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const accessToken = await decryptSecret(cfg.access_token, keyMaterial).catch(
      () => null
    );
    if (!waChannel || !cfg.waba_id || !accessToken) {
      return c.json(
        {
          error:
            'Guarda primero tu WABA ID y Access Token permanente antes de suscribir la app.',
        },
        400
      );
    }

    const res = await subscribeMetaWabaApp({
      wabaId: cfg.waba_id,
      accessToken,
    });
    if (!res.ok) {
      return c.json(
        { ok: false, error: res.error, error_code: res.error_code },
        400
      );
    }

    const nextCfg = {
      ...cfg,
      waba_subscribed: 'true',
      waba_subscribed_at: new Date().toISOString(),
    };
    await c.env.DB.prepare(
      `UPDATE tenant_channels SET config_json = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
    )
      .bind(JSON.stringify(nextCfg), waChannel.id, tenantId)
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'WHATSAPP_WABA_SUBSCRIBED',
      message: `App suscrita oficialmente al WABA ${cfg.waba_id} (subscribed_apps).`,
    });

    return c.json({ ok: true, waba_id: cfg.waba_id, waba_subscribed: true });
  }
);

// Registra el número en Cloud API con su PIN de 6 dígitos (`POST /{phone_number_id}/register`)
settingsRoutes.post(
  '/channels/whatsapp/register-phone',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = registerWhatsAppPhoneSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'El PIN debe tener exactamente 6 dígitos numéricos.',
        },
        400
      );
    }

    const waChannel = await c.env.DB.prepare(
      `SELECT id, external_id, config_json FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<{ id: string; external_id: string | null; config_json: string }>();

    let cfg: Record<string, string> = {};
    if (waChannel?.config_json) {
      try {
        cfg = JSON.parse(waChannel.config_json) as Record<string, string>;
      } catch {
        cfg = {};
      }
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const accessToken = await decryptSecret(cfg.access_token, keyMaterial).catch(
      () => null
    );
    if (!waChannel?.external_id || !accessToken) {
      return c.json(
        {
          error:
            'Primero guarda y verifica tu Phone Number ID y Access Token permanente.',
        },
        400
      );
    }

    const regRes = await registerMetaPhoneNumber({
      phoneNumberId: waChannel.external_id,
      accessToken,
      pin: parsed.data.pin,
    });
    if (!regRes.ok) {
      return c.json(
        { ok: false, error: regRes.error, error_code: regRes.error_code },
        400
      );
    }

    // Nunca persistimos el PIN; únicamente marcamos el número como registrado
    const nextCfg = {
      ...cfg,
      phone_registered: 'true',
      phone_registered_at: new Date().toISOString(),
    };
    await c.env.DB.prepare(
      `UPDATE tenant_channels SET config_json = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
    )
      .bind(JSON.stringify(nextCfg), waChannel.id, tenantId)
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'WHATSAPP_PHONE_REGISTERED',
      message: `Número WhatsApp Cloud API (${waChannel.external_id}) registrado con PIN 2FA.`,
    });

    return c.json({
      ok: true,
      phone_number_id: waChannel.external_id,
      phone_registered: true,
    });
  }
);

// Envía un mensaje de prueba real (plantilla hello_world o texto) para comprobar salida en Meta
settingsRoutes.post(
  '/channels/whatsapp/test-send',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const body = await c.req.json().catch(() => null);
    const parsed = testWhatsAppSendSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Datos inválidos para mensaje de prueba.',
        },
        400
      );
    }

    const waChannel = await c.env.DB.prepare(
      `SELECT external_id, config_json FROM tenant_channels
       WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<{ external_id: string | null; config_json: string }>();

    let cfg: Record<string, string> = {};
    if (waChannel?.config_json) {
      try {
        cfg = JSON.parse(waChannel.config_json) as Record<string, string>;
      } catch {
        cfg = {};
      }
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const accessToken = await decryptSecret(cfg.access_token, keyMaterial).catch(
      () => null
    );
    if (!waChannel?.external_id || !accessToken) {
      return c.json(
        {
          error:
            'Primero guarda y verifica tu Phone Number ID y Access Token de Meta.',
        },
        400
      );
    }

    const d = parsed.data;
    const sendRes = await sendMetaWhatsAppMessage({
      phoneNumberId: waChannel.external_id,
      accessToken,
      recipientPhone: d.to_phone,
      body:
        d.mode === 'text'
          ? d.body?.trim() || 'Mensaje de prueba desde Enton Suite · WhatsApp Cloud API'
          : undefined,
      template:
        d.mode === 'template'
          ? {
              name: d.template_name,
              language: d.template_language,
            }
          : undefined,
    });

    if (!sendRes.ok) {
      return c.json(
        {
          ok: false,
          error: sendRes.errorMessage || 'Meta rechazó el envío de prueba.',
          error_code: sendRes.errorCode,
        },
        400
      );
    }

    return c.json({
      ok: true,
      external_message_id: sendRes.externalMessageId,
    });
  }
);

const whatsappTemplateButtonSchema = z.object({
  type: z.enum(['QUICK_REPLY', 'URL', 'PHONE_NUMBER']),
  text: z.string().trim().min(1).max(25),
  url: z.string().trim().url().max(2000).optional(),
  phone_number: z.string().trim().min(6).max(24).optional(),
});

const whatsappTemplateVariableMapSchema = z.object({
  header: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,80}$/)
    .nullable()
    .optional(),
  body: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[a-z0-9_]{1,80}$/)
    )
    .max(20)
    .optional(),
});

const createWhatsAppTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9_]{2,512}$/,
      'El nombre debe usar solo minúsculas, números y guion bajo (ej. bienvenida_lead).'
    ),
  language: z.string().trim().min(2).max(16).default('es'),
  category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
  header_text: z.string().trim().max(60).optional().nullable(),
  header_example: z.string().trim().max(60).optional().nullable(),
  body_text: z.string().trim().min(1).max(1024),
  body_examples: z.array(z.string().trim().max(200)).max(20).optional(),
  footer_text: z.string().trim().max(60).optional().nullable(),
  buttons: z.array(whatsappTemplateButtonSchema).max(3).optional(),
  variable_map: whatsappTemplateVariableMapSchema.optional(),
});

const updateWhatsAppTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{2,512}$/)
    .optional(),
  language: z.string().trim().min(2).max(16).optional(),
  category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).optional(),
  header_text: z.string().trim().max(60).optional().nullable(),
  header_example: z.string().trim().max(60).optional().nullable(),
  body_text: z.string().trim().min(1).max(1024),
  body_examples: z.array(z.string().trim().max(200)).max(20).optional(),
  footer_text: z.string().trim().max(60).optional().nullable(),
  buttons: z.array(whatsappTemplateButtonSchema).max(3).optional(),
  variable_map: whatsappTemplateVariableMapSchema.optional(),
});

async function loadTenantWhatsAppWabaCredentials(
  db: D1Database,
  env: AppEnv['Bindings'],
  tenantId: string
): Promise<{ wabaId: string | null; accessToken: string | null }> {
  const waChannel = await db
    .prepare(
      `SELECT config_json FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
    .bind(tenantId)
    .first<{ config_json: string }>();

  let cfg: Record<string, string> = {};
  if (waChannel?.config_json) {
    try {
      cfg = JSON.parse(waChannel.config_json) as Record<string, string>;
    } catch {
      cfg = {};
    }
  }

  const keyMaterial = resolveSecretKeyMaterial(env);
  const accessToken = await decryptSecret(cfg.access_token, keyMaterial).catch(
    () => null
  );
  return {
    wabaId: cfg.waba_id?.trim() || null,
    accessToken: accessToken?.trim() || null,
  };
}

// Sincroniza y lista plantillas del WABA desde Meta Graph API
// Por defecto devuelve solo APPROVED (para Inbox/Workflows); con ?include_all=1 devuelve todos los estados
settingsRoutes.get('/channels/whatsapp/templates', async (c) => {
  const tenantId = c.get('tenantId');
  const includeAll =
    c.req.query('include_all') === '1' ||
    c.req.query('include_all') === 'true';
  const { wabaId, accessToken } = await loadTenantWhatsAppWabaCredentials(
    c.env.DB,
    c.env,
    tenantId
  );

  if (!wabaId || !accessToken) {
    return c.json(
      {
        ok: false,
        templates: [],
        error:
          'Configura tu WABA ID y Access Token para consultar las plantillas de Meta.',
      },
      400
    );
  }

  const res = await fetchMetaWhatsAppTemplates({
    wabaId,
    accessToken,
    includeAllStatuses: includeAll,
  });

  if (!res.ok) {
    return c.json({ ok: false, templates: [], error: res.error }, 400);
  }

  let mapsByKey = new Map<string, { header: string | null; body: string[] }>();
  try {
    const { results } = await c.env.DB.prepare(
      `SELECT template_name, language, header_token, body_tokens_json
       FROM whatsapp_template_variable_maps
       WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .all<{
        template_name: string;
        language: string;
        header_token: string | null;
        body_tokens_json: string;
      }>();
    for (const row of results) {
      let body: string[] = [];
      try {
        const parsedBody = JSON.parse(row.body_tokens_json || '[]');
        if (Array.isArray(parsedBody)) {
          body = parsedBody.map((item) => String(item));
        }
      } catch {
        body = [];
      }
      mapsByKey.set(`${row.template_name}::${row.language}`, {
        header: row.header_token ?? null,
        body,
      });
    }
  } catch {
    mapsByKey = new Map();
  }

  const enrichedTemplates = res.templates.map((tpl) => ({
    ...tpl,
    variable_map: mapsByKey.get(`${tpl.name}::${tpl.language}`) ?? null,
  }));

  return c.json({ ok: true, templates: enrichedTemplates });
});

// Crea una nueva plantilla en Meta WhatsApp Cloud API
settingsRoutes.post(
  '/channels/whatsapp/templates',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const authUser = c.get('user');
    const parsed = createWhatsAppTemplateSchema.safeParse(
      await c.req.json().catch(() => ({}))
    );
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues[0]?.message ||
            'Datos inválidos para crear la plantilla de WhatsApp.',
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const { wabaId, accessToken } = await loadTenantWhatsAppWabaCredentials(
      c.env.DB,
      c.env,
      tenantId
    );
    if (!wabaId || !accessToken) {
      return c.json(
        {
          ok: false,
          error:
            'Configura tu WABA ID y Access Token antes de crear plantillas en Meta.',
        },
        400
      );
    }

    const res = await createMetaWhatsAppTemplate({
      wabaId,
      accessToken,
      name: parsed.data.name,
      language: parsed.data.language,
      category: parsed.data.category,
      headerText: parsed.data.header_text,
      headerExample: parsed.data.header_example,
      bodyText: parsed.data.body_text,
      bodyExamples: parsed.data.body_examples,
      footerText: parsed.data.footer_text,
      buttons: parsed.data.buttons,
    });

    if (!res.ok) {
      return c.json(
        { ok: false, error: res.error, error_code: res.error_code },
        400
      );
    }

    if (parsed.data.variable_map) {
      try {
        await c.env.DB.prepare(
          `INSERT INTO whatsapp_template_variable_maps
             (tenant_id, template_name, language, header_token, body_tokens_json, updated_at)
           VALUES (?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(tenant_id, template_name, language) DO UPDATE SET
             header_token = excluded.header_token,
             body_tokens_json = excluded.body_tokens_json,
             updated_at = excluded.updated_at`
        )
          .bind(
            tenantId,
            parsed.data.name,
            parsed.data.language,
            parsed.data.variable_map.header ?? null,
            JSON.stringify(parsed.data.variable_map.body ?? [])
          )
          .run();
      } catch {
        // Si la migración 0030 aún no se aplicó, no bloquear la creación en Meta
      }
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: authUser.userId,
      category: 'TENANT',
      event: 'WHATSAPP_TEMPLATE_CREATED',
      message: `Plantilla WhatsApp "${parsed.data.name}" (${parsed.data.language}) creada y enviada a revisión.`,
      payload: {
        id: res.id ?? parsed.data.name,
        name: parsed.data.name,
        language: parsed.data.language,
        category: res.category ?? parsed.data.category,
        status: res.status ?? 'PENDING',
      },
    });

    return c.json(
      {
        ok: true,
        id: res.id,
        name: parsed.data.name,
        language: parsed.data.language,
        status: res.status ?? 'PENDING',
        category: res.category ?? parsed.data.category,
      },
      201
    );
  }
);

// Edita los componentes de una plantilla existente en Meta por template_id
settingsRoutes.patch(
  '/channels/whatsapp/templates/:templateId',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const authUser = c.get('user');
    const templateId = c.req.param('templateId')?.trim();
    if (!templateId) {
      return c.json({ ok: false, error: 'ID de plantilla requerido.' }, 400);
    }

    const parsed = updateWhatsAppTemplateSchema.safeParse(
      await c.req.json().catch(() => ({}))
    );
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues[0]?.message ||
            'Datos inválidos para editar la plantilla.',
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const { accessToken } = await loadTenantWhatsAppWabaCredentials(
      c.env.DB,
      c.env,
      tenantId
    );
    if (!accessToken) {
      return c.json(
        {
          ok: false,
          error:
            'Configura tu Access Token de WhatsApp Cloud API antes de editar plantillas.',
        },
        400
      );
    }

    const res = await updateMetaWhatsAppTemplate({
      templateId,
      accessToken,
      category: parsed.data.category,
      headerText: parsed.data.header_text,
      headerExample: parsed.data.header_example,
      bodyText: parsed.data.body_text,
      bodyExamples: parsed.data.body_examples,
      footerText: parsed.data.footer_text,
      buttons: parsed.data.buttons,
    });

    if (!res.ok) {
      return c.json(
        { ok: false, error: res.error, error_code: res.error_code },
        400
      );
    }

    if (
      parsed.data.variable_map &&
      parsed.data.name &&
      parsed.data.language
    ) {
      try {
        await c.env.DB.prepare(
          `INSERT INTO whatsapp_template_variable_maps
             (tenant_id, template_name, language, header_token, body_tokens_json, updated_at)
           VALUES (?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(tenant_id, template_name, language) DO UPDATE SET
             header_token = excluded.header_token,
             body_tokens_json = excluded.body_tokens_json,
             updated_at = excluded.updated_at`
        )
          .bind(
            tenantId,
            parsed.data.name,
            parsed.data.language,
            parsed.data.variable_map.header ?? null,
            JSON.stringify(parsed.data.variable_map.body ?? [])
          )
          .run();
      } catch {
        // Si la migración 0030 aún no se aplicó, no bloquear la edición en Meta
      }
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: authUser.userId,
      category: 'TENANT',
      event: 'WHATSAPP_TEMPLATE_UPDATED',
      message: `Plantilla WhatsApp (${templateId}) actualizada en Meta Cloud API.`,
      payload: {
        template_id: templateId,
        category: parsed.data.category ?? null,
      },
    });

    return c.json({ ok: true, id: templateId });
  }
);

// Elimina una plantilla del WABA en Meta
settingsRoutes.delete(
  '/channels/whatsapp/templates/:name',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const authUser = c.get('user');
    const name = c.req.param('name')?.trim();
    const hsmId = c.req.query('hsm_id')?.trim() || null;

    if (!name) {
      return c.json(
        { ok: false, error: 'Nombre de plantilla requerido.' },
        400
      );
    }

    const { wabaId, accessToken } = await loadTenantWhatsAppWabaCredentials(
      c.env.DB,
      c.env,
      tenantId
    );
    if (!wabaId || !accessToken) {
      return c.json(
        {
          ok: false,
          error:
            'Configura tu WABA ID y Access Token antes de eliminar plantillas.',
        },
        400
      );
    }

    const res = await deleteMetaWhatsAppTemplate({
      wabaId,
      accessToken,
      name,
      hsmId,
    });

    if (!res.ok) {
      return c.json(
        { ok: false, error: res.error, error_code: res.error_code },
        400
      );
    }

    try {
      await c.env.DB.prepare(
        `DELETE FROM whatsapp_template_variable_maps
         WHERE tenant_id = ? AND template_name = ?`
      )
        .bind(tenantId, name)
        .run();
    } catch {
      // No bloquear la respuesta si la migración 0030 aún no se aplicó
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: authUser.userId,
      category: 'TENANT',
      event: 'WHATSAPP_TEMPLATE_DELETED',
      message: `Plantilla WhatsApp "${name}" eliminada del WABA en Meta.`,
      payload: { name, hsm_id: hsmId },
    });

    return c.json({ ok: true, deleted: true, name });
  }
);

settingsRoutes.get('/automation', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const tenantRow = await c.env.DB.prepare(
    'SELECT slug FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ slug: string }>();

  let settings = await c.env.DB.prepare(
    'SELECT * FROM tenant_settings WHERE tenant_id = ?'
  )
    .bind(tenantId)
    .first<{
      tenant_id: string;
      lead_webhook_secret: string;
      round_robin_enabled: number;
      last_assigned_user_id: string | null;
      conversion_webhook_url: string | null;
      conversion_webhook_secret: string | null;
      restrict_reps_to_own_records: number;
      allow_member_csv_export: number;
      lost_reasons_json: string;
    }>();

  if (!settings) {
    const secret = generateSecretToken('whsec');
    const reasonsJson = JSON.stringify(DEFAULT_LOST_REASONS);
    await c.env.DB.prepare(
      `INSERT INTO tenant_settings (tenant_id, lead_webhook_secret, round_robin_enabled, restrict_reps_to_own_records, allow_member_csv_export, lost_reasons_json)
       VALUES (?, ?, 1, 0, 0, ?)`
    )
      .bind(tenantId, secret, reasonsJson)
      .run();
    settings = {
      tenant_id: tenantId,
      lead_webhook_secret: secret,
      round_robin_enabled: 1,
      last_assigned_user_id: null,
      conversion_webhook_url: null,
      conversion_webhook_secret: null,
      restrict_reps_to_own_records: 0,
      allow_member_csv_export: 0,
      lost_reasons_json: reasonsJson,
    };
  }

  const slaBundle = await loadTenantSlaConfig(c.env.DB, tenantId);

  return c.json({
    tenant_slug: tenantRow?.slug ?? '',
    timezone: slaBundle.timezone,
    business_hours_status: slaBundle.business_status,
    automation: {
      lead_webhook_secret: settings.lead_webhook_secret,
      round_robin_enabled: settings.round_robin_enabled === 1,
      conversion_webhook_url: settings.conversion_webhook_url || '',
      has_conversion_secret: Boolean(settings.conversion_webhook_secret),
      restrict_reps_to_own_records:
        Number(settings.restrict_reps_to_own_records ?? 0) === 1,
      allow_member_csv_export:
        Number(settings.allow_member_csv_export ?? 0) === 1,
      lost_reasons: parseLostReasons(settings.lost_reasons_json),
      ...slaBundle.config,
    },
  });
});

settingsRoutes.patch('/automation', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const body = await c.req.json().catch(() => null);
  const parsed = patchAutomationSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Configuración de automatización inválida.' },
      400
    );
  }

  let existing = await c.env.DB.prepare(
    'SELECT * FROM tenant_settings WHERE tenant_id = ?'
  )
    .bind(tenantId)
    .first<{
      lead_webhook_secret: string;
      round_robin_enabled: number;
      conversion_webhook_url: string | null;
      conversion_webhook_secret: string | null;
      restrict_reps_to_own_records: number;
      allow_member_csv_export: number;
      lost_reasons_json: string;
      sla_enabled?: number;
      sla_warning_minutes?: number;
      sla_breach_minutes?: number;
      sla_auto_reassign_enabled?: number;
      sla_auto_reassign_minutes?: number;
      business_hours_enabled?: number;
      business_hours_json?: string;
      off_hours_auto_reply_enabled?: number;
      off_hours_auto_reply_text?: string;
    }>();

  if (!existing) {
    const initialSecret = generateSecretToken('whsec');
    const reasonsJson = JSON.stringify(DEFAULT_LOST_REASONS);
    await c.env.DB.prepare(
      `INSERT INTO tenant_settings (tenant_id, lead_webhook_secret, round_robin_enabled, restrict_reps_to_own_records, allow_member_csv_export, lost_reasons_json)
       VALUES (?, ?, 1, 0, 0, ?)`
    )
      .bind(tenantId, initialSecret, reasonsJson)
      .run();
    existing = {
      lead_webhook_secret: initialSecret,
      round_robin_enabled: 1,
      conversion_webhook_url: null,
      conversion_webhook_secret: null,
      restrict_reps_to_own_records: 0,
      allow_member_csv_export: 0,
      lost_reasons_json: reasonsJson,
    };
  }

  const d = parsed.data;
  const nextLeadSecret = d.regenerate_lead_secret
    ? generateSecretToken('whsec')
    : existing.lead_webhook_secret;
  const nextRoundRobin =
    typeof d.round_robin_enabled === 'boolean'
      ? d.round_robin_enabled
        ? 1
        : 0
      : existing.round_robin_enabled;
  const nextConvUrl =
    d.conversion_webhook_url !== undefined
      ? d.conversion_webhook_url?.trim() || null
      : existing.conversion_webhook_url;
  const nextConvSecret =
    d.conversion_webhook_secret !== undefined &&
    d.conversion_webhook_secret?.trim()
      ? d.conversion_webhook_secret.trim()
      : existing.conversion_webhook_secret;
  const nextRestrictReps =
    typeof d.restrict_reps_to_own_records === 'boolean'
      ? d.restrict_reps_to_own_records
        ? 1
        : 0
      : Number(existing.restrict_reps_to_own_records ?? 0);
  const nextAllowCsv =
    typeof d.allow_member_csv_export === 'boolean'
      ? d.allow_member_csv_export
        ? 1
        : 0
      : Number(existing.allow_member_csv_export ?? 0);
  const nextLostReasonsJson = d.lost_reasons
    ? JSON.stringify(d.lost_reasons.map((r) => r.trim()).filter(Boolean))
    : existing.lost_reasons_json || JSON.stringify(DEFAULT_LOST_REASONS);

  const nextSlaEnabled =
    typeof d.sla_enabled === 'boolean'
      ? d.sla_enabled
        ? 1
        : 0
      : Number(existing.sla_enabled ?? 1);
  const nextSlaWarning = Math.max(
    1,
    d.sla_warning_minutes ?? Number(existing.sla_warning_minutes ?? 5)
  );
  const nextSlaBreach = Math.max(
    nextSlaWarning + 1,
    d.sla_breach_minutes ?? Number(existing.sla_breach_minutes ?? 15)
  );
  const nextAutoReassign =
    typeof d.sla_auto_reassign_enabled === 'boolean'
      ? d.sla_auto_reassign_enabled
        ? 1
        : 0
      : Number(existing.sla_auto_reassign_enabled ?? 0);
  const nextAutoReassignMin = Math.max(
    2,
    d.sla_auto_reassign_minutes ?? Number(existing.sla_auto_reassign_minutes ?? 20)
  );
  const nextBhEnabled =
    typeof d.business_hours_enabled === 'boolean'
      ? d.business_hours_enabled
        ? 1
        : 0
      : Number(existing.business_hours_enabled ?? 0);
  const nextBhJson = d.business_hours
    ? JSON.stringify({
        days: Array.from(new Set(d.business_hours.days)).sort((a, b) => a - b),
        start: d.business_hours.start,
        end: d.business_hours.end,
      })
    : existing.business_hours_json ||
      JSON.stringify(parseBusinessHoursJson(null));
  const nextOffHoursEnabled =
    typeof d.off_hours_auto_reply_enabled === 'boolean'
      ? d.off_hours_auto_reply_enabled
        ? 1
        : 0
      : Number(existing.off_hours_auto_reply_enabled ?? 0);
  const nextOffHoursText =
    d.off_hours_auto_reply_text?.trim() ||
    existing.off_hours_auto_reply_text?.trim() ||
    DEFAULT_OFF_HOURS_REPLY;

  await c.env.DB.prepare(
    `UPDATE tenant_settings
     SET lead_webhook_secret = ?, round_robin_enabled = ?,
         conversion_webhook_url = ?, conversion_webhook_secret = ?,
         restrict_reps_to_own_records = ?, allow_member_csv_export = ?,
         lost_reasons_json = ?,
         sla_enabled = ?, sla_warning_minutes = ?, sla_breach_minutes = ?,
         sla_auto_reassign_enabled = ?, sla_auto_reassign_minutes = ?,
         business_hours_enabled = ?, business_hours_json = ?,
         off_hours_auto_reply_enabled = ?, off_hours_auto_reply_text = ?,
         updated_at = datetime('now')
     WHERE tenant_id = ?`
  )
    .bind(
      nextLeadSecret,
      nextRoundRobin,
      nextConvUrl,
      nextConvSecret,
      nextRestrictReps,
      nextAllowCsv,
      nextLostReasonsJson,
      nextSlaEnabled,
      nextSlaWarning,
      nextSlaBreach,
      nextAutoReassign,
      nextAutoReassignMin,
      nextBhEnabled,
      nextBhJson,
      nextOffHoursEnabled,
      nextOffHoursText,
      tenantId
    )
    .run();

  const updatedSla = await loadTenantSlaConfig(c.env.DB, tenantId);

  return c.json({
    ok: true,
    lead_webhook_secret: nextLeadSecret,
    round_robin_enabled: nextRoundRobin === 1,
    restrict_reps_to_own_records: nextRestrictReps === 1,
    allow_member_csv_export: nextAllowCsv === 1,
    lost_reasons: parseLostReasons(nextLostReasonsJson),
    business_hours_status: updatedSla.business_status,
    ...updatedSla.config,
  });
});

// --- FASE 27 (PRIORIDAD 4): CONFIGURACIÓN Y SIMULADOR DEL PRE-VENDEDOR IA (PLAN ESCALA) ---
const patchAiPresellerSchema = z.object({
  enabled: z.boolean().optional(),
  mode: z.enum(['off_hours', 'always_until_human']).optional(),
  tone: z.enum(['friendly', 'consultative', 'direct']).optional(),
  max_turns: z.number().int().min(1).max(10).optional(),
  include_stock: z.boolean().optional(),
  include_offers: z.boolean().optional(),
  handoff_keywords: z.string().max(400).optional(),
  custom_instructions: z.string().max(1200).optional(),
  channels: z
    .array(z.enum(['WHATSAPP', 'INSTAGRAM', 'WEBCHAT']))
    .min(1)
    .max(3)
    .optional(),
});

settingsRoutes.get('/ai-preseller', async (c) => {
  const tenantId = c.get('tenantId');
  const [bundle, sla] = await Promise.all([
    loadTenantAiPresellerBundle(c.env.DB, tenantId),
    loadTenantSlaConfig(c.env.DB, tenantId),
  ]);
  return c.json({
    ...bundle,
    business_hours_enabled: sla.config.business_hours_enabled,
    business_hours_status: sla.business_status,
  });
});

settingsRoutes.patch('/ai-preseller', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const access = await resolveTenantAiSuiteAccess(c.env.DB, tenantId);
  if (!access.allowed) {
    return c.json(
      {
        error:
          'El Pre-vendedor IA 24/7 está incluido en el Plan Escala (o solicítalo a tu agencia como add-on).',
        code: 'ESCALA_PLAN_REQUIRED',
        current_plan: access.plan,
      },
      403
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = patchAiPresellerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Configuración de Pre-vendedor IA inválida.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const current = (await loadTenantAiPresellerBundle(c.env.DB, tenantId)).config;
  const d = parsed.data;
  const next = {
    enabled: d.enabled ?? current.enabled,
    mode: d.mode ?? current.mode,
    tone: d.tone ?? current.tone,
    max_turns: d.max_turns ?? current.max_turns,
    include_stock: d.include_stock ?? current.include_stock,
    include_offers: d.include_offers ?? current.include_offers,
    handoff_keywords:
      d.handoff_keywords !== undefined
        ? d.handoff_keywords.trim()
        : current.handoff_keywords,
    custom_instructions:
      d.custom_instructions !== undefined
        ? d.custom_instructions.trim()
        : current.custom_instructions,
    channels: d.channels ?? current.channels,
  };

  await c.env.DB.prepare(
    `UPDATE tenant_settings
     SET ai_preseller_enabled = ?,
         ai_preseller_mode = ?,
         ai_preseller_tone = ?,
         ai_preseller_max_turns = ?,
         ai_preseller_include_stock = ?,
         ai_preseller_include_offers = ?,
         ai_preseller_handoff_keywords = ?,
         ai_preseller_custom_instructions = ?,
         ai_preseller_channels_json = ?,
         updated_at = datetime('now')
     WHERE tenant_id = ?`
  )
    .bind(
      next.enabled ? 1 : 0,
      next.mode,
      next.tone,
      next.max_turns,
      next.include_stock ? 1 : 0,
      next.include_offers ? 1 : 0,
      next.handoff_keywords,
      next.custom_instructions,
      JSON.stringify(next.channels),
      tenantId
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: user.userId,
    category: 'TENANT',
    event: 'AI_PRESELLER_UPDATED',
    message: `Pre-vendedor IA ${next.enabled ? 'activado' : 'pausado'} (modo: ${next.mode}, máx ${next.max_turns} turnos).`,
  });

  const updated = await loadTenantAiPresellerBundle(c.env.DB, tenantId);
  return c.json({ ok: true, ...updated });
});

settingsRoutes.post('/ai-preseller/simulate', requireOwnerOrAgency, async (c) => {
  const tenantId = c.get('tenantId');
  const access = await resolveTenantAiSuiteAccess(c.env.DB, tenantId);
  if (!access.allowed) {
    return c.json(
      {
        error: 'El simulador de Pre-vendedor IA requiere Plan Escala.',
        code: 'ESCALA_PLAN_REQUIRED',
      },
      403
    );
  }

  const body = await c.req.json().catch(() => null);
  const message =
    body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string'
      ? (body as { message: string }).message.trim()
      : '';
  const contactName =
    body && typeof body === 'object' && typeof (body as { contact_name?: unknown }).contact_name === 'string'
      ? (body as { contact_name: string }).contact_name.trim()
      : 'Camila';

  if (message.length < 2 || message.length > 600) {
    return c.json(
      { error: 'Escribe un mensaje de cliente de prueba (2 a 600 caracteres).' },
      400
    );
  }

  const res = await simulateAiPresellerReply({
    env: c.env,
    tenantId,
    incomingText: message,
    contactName,
    isOffHours: true,
  });

  return c.json({ ok: true, ...res });
});

// ============================================================================
// META TECH PROVIDER · EMBEDDED SIGNUP V3 (CONEXIÓN EN 1 CLIC)
// ============================================================================

const embeddedSignupExchangeSchema = z.object({
  code: z.string().min(4, 'Código OAuth de Meta requerido.'),
  phone_number_id: z.string().min(4, 'Phone Number ID requerido.').max(64),
  waba_id: z.string().min(4, 'WABA ID requerido.').max(64),
  business_id: z.string().max(64).optional(),
  pin: z
    .string()
    .regex(/^\d{6}$/, 'El PIN debe tener exactamente 6 dígitos.')
    .optional(),
  display_name: z.string().max(100).optional(),
});

settingsRoutes.get(
  '/channels/whatsapp/embedded-signup/config',
  requireOwnerOrAgency,
  async (c) => {
    const appId = c.env.META_APP_ID?.trim() || '';
    const configId = c.env.META_EMBEDDED_SIGNUP_CONFIG_ID?.trim() || '';
    const hasAppSecret = Boolean(c.env.META_APP_SECRET?.trim());
    const hasVerifyToken = Boolean(c.env.META_WEBHOOK_VERIFY_TOKEN?.trim());
    const enabled = Boolean(appId && configId && hasAppSecret);

    return c.json({
      enabled,
      app_id: appId || null,
      config_id: configId || null,
      has_app_secret: hasAppSecret,
      has_verify_token: hasVerifyToken,
      graph_version: META_GRAPH_VERSION,
      global_webhook_url:
        'https://api-entonsuite.monniagency.com/api/v1/webhooks/whatsapp',
    });
  }
);

settingsRoutes.post(
  '/channels/whatsapp/embedded-signup/exchange',
  requireOwnerOrAgency,
  async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = embeddedSignupExchangeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Datos incompletos de Meta Embedded Signup.',
        },
        400
      );
    }

    const appId = c.env.META_APP_ID?.trim() || '';
    const appSecret = c.env.META_APP_SECRET?.trim() || '';
    if (!appId || !appSecret) {
      return c.json(
        {
          error:
            'Faltan configurar META_APP_ID o META_APP_SECRET en Cloudflare Workers para completar el registro integrado.',
          code: 'META_TECH_PROVIDER_NOT_CONFIGURED',
        },
        503
      );
    }

    const d = parsed.data;
    const exchange = await exchangeMetaEmbeddedSignupCode({
      appId,
      appSecret,
      code: d.code,
    });
    if (!exchange.ok || !exchange.access_token) {
      return c.json(
        {
          ok: false,
          error: exchange.error || 'No se pudo canjear el código OAuth con Meta.',
          error_code: exchange.error_code,
        },
        400
      );
    }

    const rawToken = exchange.access_token;
    const phoneCheck = await verifyMetaWhatsAppConnection({
      phoneNumberId: d.phone_number_id,
      accessToken: rawToken,
    });

    const existing = await c.env.DB.prepare(
      `SELECT * FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
    )
      .bind(tenantId)
      .first<Record<string, unknown>>();

    let prevCfg: Record<string, string> = {};
    if (existing?.config_json) {
      try {
        prevCfg = JSON.parse(String(existing.config_json)) as Record<string, string>;
      } catch {
        prevCfg = {};
      }
    }

    const keyMaterial = resolveSecretKeyMaterial(c.env);
    const subRes = await subscribeMetaWabaApp({
      wabaId: d.waba_id,
      accessToken: rawToken,
    });

    let registered = false;
    if (d.pin) {
      const regRes = await registerMetaPhoneNumber({
        phoneNumberId: d.phone_number_id,
        accessToken: rawToken,
        pin: d.pin,
      });
      registered = regRes.ok;
    }

    const nextCfg: Record<string, string> = {
      ...prevCfg,
      waba_id: d.waba_id.trim(),
      business_id: d.business_id?.trim() || prevCfg.business_id || '',
      access_token: keyMaterial
        ? await encryptSecret(rawToken, keyMaterial)
        : rawToken,
      app_secret: keyMaterial
        ? await encryptSecret(appSecret, keyMaterial)
        : appSecret,
      verified_name:
        (phoneCheck.ok ? phoneCheck.verified_name : undefined) ||
        prevCfg.verified_name ||
        '',
      display_phone_number:
        (phoneCheck.ok ? phoneCheck.display_phone_number : undefined) ||
        prevCfg.display_phone_number ||
        '',
      quality_rating:
        (phoneCheck.ok ? phoneCheck.quality_rating : undefined) ||
        prevCfg.quality_rating ||
        '',
      code_verification_status:
        (phoneCheck.ok ? phoneCheck.code_verification_status : undefined) ||
        prevCfg.code_verification_status ||
        '',
      waba_subscribed: subRes.ok ? 'true' : prevCfg.waba_subscribed || 'false',
      onboarding_mode: 'embedded_signup',
      verified_at: new Date().toISOString(),
    };

    const displayName =
      d.display_name?.trim() ||
      (phoneCheck.ok ? phoneCheck.verified_name : undefined) ||
      String(existing?.display_name || 'WhatsApp Business Cloud');

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE tenant_channels
         SET provider = 'WHATSAPP_CLOUD',
             status = 'connected',
             display_name = ?,
             external_id = ?,
             config_json = ?,
             updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      )
        .bind(
          displayName,
          d.phone_number_id.trim(),
          JSON.stringify(nextCfg),
          existing.id,
          tenantId
        )
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO tenant_channels (
           id, tenant_id, channel, provider, status, display_name, external_id,
           webhook_secret, verify_token, config_json
         ) VALUES (?, ?, 'WHATSAPP', 'WHATSAPP_CLOUD', 'connected', ?, ?, ?, ?, ?)`
      )
        .bind(
          createId('chn'),
          tenantId,
          displayName,
          d.phone_number_id.trim(),
          generateSecretToken('whsec'),
          generateSecretToken('verify'),
          JSON.stringify(nextCfg)
        )
        .run();
    }

    await recordAuditLog(c.env.DB, {
      tenantId,
      actorUserId: user.userId,
      category: 'TENANT',
      event: 'WHATSAPP_EMBEDDED_SIGNUP_CONNECTED',
      message: `WhatsApp conectado vía Meta Embedded Signup (Phone ID: ${d.phone_number_id}, WABA: ${d.waba_id}, suscrito: ${subRes.ok ? 'sí' : 'no'}).`,
    });

    return c.json({
      ok: true,
      phone_number_id: d.phone_number_id.trim(),
      waba_id: d.waba_id.trim(),
      display_phone_number: nextCfg.display_phone_number || null,
      verified_name: nextCfg.verified_name || displayName,
      quality_rating: nextCfg.quality_rating || null,
      subscribed: subRes.ok,
      registered,
    });
  }
);

function buildUsageMetric(used: number, limit: number): {
  used: number;
  limit: number;
  pct: number;
  status: 'ok' | 'warning' | 'limit' | 'unlimited';
} {
  if (limit <= 0) {
    return { used, limit: 0, pct: 0, status: 'unlimited' };
  }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const status = pct >= 100 ? 'limit' : pct >= 80 ? 'warning' : 'ok';
  return { used, limit, pct, status };
}

settingsRoutes.get('/usage', async (c) => {
  const tenantId = c.get('tenantId');
  const now = new Date();
  const todayUtc = now.toISOString().slice(0, 10);
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  const planStmt = c.env.DB.prepare(
    `SELECT t.plan, t.plan_slug, t.status, t.monthly_price_cents, t.billing_currency,
            t.billing_cycle, t.billing_status, t.trial_ends_at, t.next_billing_at,
            t.max_users, t.max_monthly_conversations, t.max_storage_mb,
            COALESCE(ts.ai_daily_limit, 150) AS ai_daily_limit,
            ts.ai_daily_usage_date,
            COALESCE(ts.ai_daily_usage_count, 0) AS ai_daily_usage_count,
            COALESCE(ts.media_retention_days, 180) AS media_retention_days
     FROM tenants t
     LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
     WHERE t.id = ?`
  ).bind(tenantId);

  const countsStmt = c.env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE tenant_id = ? AND active = 1 AND role != 'AGENCY_ADMIN') AS active_users,
       (SELECT COUNT(*) FROM conversations WHERE tenant_id = ? AND created_at >= ?) AS conversations_30d,
       (SELECT COUNT(*) FROM messages WHERE tenant_id = ? AND created_at >= ?) AS messages_30d,
       (SELECT COUNT(*) FROM messages WHERE tenant_id = ? AND substr(created_at, 1, 10) = ?) AS messages_today,
       (SELECT COALESCE(SUM(size_bytes), 0) FROM media_files WHERE tenant_id = ?) AS storage_bytes`
  ).bind(
    tenantId,
    tenantId,
    since30d,
    tenantId,
    since30d,
    tenantId,
    todayUtc,
    tenantId
  );

  // 1 solo viaje D1 (DB.batch)
  const [planBatch, countsBatch] = await c.env.DB.batch([planStmt, countsStmt]);
  const planRow = (planBatch.results[0] as Record<string, unknown> | undefined) ?? null;
  if (!planRow) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }
  const countsRow = (countsBatch.results[0] as Record<string, unknown> | undefined) ?? {};
  const catalog = await loadPlanCatalog(c.env.DB);
  const displayPlanName = resolveDisplayPlanName(
    String(planRow.plan || 'Pro'),
    planRow.plan_slug ? String(planRow.plan_slug) : null,
    catalog
  );

  const status = String(planRow.status || 'active');
  const trialEndsAt = planRow.trial_ends_at ? String(planRow.trial_ends_at) : null;
  const nextBillingAt = planRow.next_billing_at ? String(planRow.next_billing_at) : null;
  const dueDate = status === 'trial' ? trialEndsAt : nextBillingAt;
  const daysUntilDue = computeDaysUntilIsoDate(dueDate);
  const rawBillingStatus = String(
    planRow.billing_status ||
      (status === 'trial' ? 'trial' : status === 'suspended' ? 'suspended' : 'current')
  );
  const effectiveBillingStatus =
    status === 'suspended'
      ? 'suspended'
      : daysUntilDue !== null && daysUntilDue < 0
        ? 'past_due'
        : rawBillingStatus;

  const activeUsers = Number(countsRow.active_users ?? 0);
  const maxUsers = Number(planRow.max_users ?? 5);
  const convs30d = Number(countsRow.conversations_30d ?? 0);
  const maxConvs = Number(planRow.max_monthly_conversations ?? 1500);
  const storageMb =
    Math.round((Number(countsRow.storage_bytes ?? 0) / (1024 * 1024)) * 10) / 10;
  const maxStorageMb = Number(planRow.max_storage_mb ?? 500);
  const aiLimit = Number(planRow.ai_daily_limit ?? 150);
  const aiUsedToday =
    String(planRow.ai_daily_usage_date ?? '') === todayUtc
      ? Number(planRow.ai_daily_usage_count ?? 0)
      : 0;

  const metrics = {
    users: buildUsageMetric(activeUsers, maxUsers),
    conversations_30d: buildUsageMetric(convs30d, maxConvs),
    storage_mb: buildUsageMetric(storageMb, maxStorageMb),
    ai_daily: buildUsageMetric(aiUsedToday, aiLimit),
  };

  const alerts: Array<{ key: string; level: 'warning' | 'limit'; message: string }> = [];
  if (metrics.users.status === 'limit') {
    alerts.push({
      key: 'users',
      level: 'limit',
      message: `Alcanzaste el límite de ${metrics.users.limit} usuarios activos. Solicita asientos adicionales para sumar más asesores.`,
    });
  } else if (metrics.users.status === 'warning') {
    alerts.push({
      key: 'users',
      level: 'warning',
      message: `Estás usando ${metrics.users.used} de ${metrics.users.limit} usuarios (${metrics.users.pct}%).`,
    });
  }

  if (metrics.conversations_30d.status === 'limit') {
    alerts.push({
      key: 'conversations_30d',
      level: 'limit',
      message: `Alcanzaste las ${metrics.conversations_30d.limit} conversaciones mensuales de tu plan.`,
    });
  } else if (metrics.conversations_30d.status === 'warning') {
    alerts.push({
      key: 'conversations_30d',
      level: 'warning',
      message: `Llevas ${metrics.conversations_30d.used} de ${metrics.conversations_30d.limit} conversaciones en los últimos 30 días (${metrics.conversations_30d.pct}%).`,
    });
  }

  if (metrics.storage_mb.status === 'limit') {
    alerts.push({
      key: 'storage_mb',
      level: 'limit',
      message: `Almacenamiento multimedia lleno (${metrics.storage_mb.used} / ${metrics.storage_mb.limit} MB).`,
    });
  } else if (metrics.storage_mb.status === 'warning') {
    alerts.push({
      key: 'storage_mb',
      level: 'warning',
      message: `Almacenamiento multimedia al ${metrics.storage_mb.pct}% (${metrics.storage_mb.used} / ${metrics.storage_mb.limit} MB).`,
    });
  }

  if (metrics.ai_daily.status === 'limit') {
    alerts.push({
      key: 'ai_daily',
      level: 'limit',
      message: `Agotaste tu cuota diaria de IA (${metrics.ai_daily.used}/${metrics.ai_daily.limit}). Se reinicia a las 7:00 p.m. hora Lima.`,
    });
  } else if (metrics.ai_daily.status === 'warning') {
    alerts.push({
      key: 'ai_daily',
      level: 'warning',
      message: `Cuota diaria de IA al ${metrics.ai_daily.pct}% (${metrics.ai_daily.used}/${metrics.ai_daily.limit}).`,
    });
  }

  return c.json({
    plan: displayPlanName,
    status,
    billing_status: effectiveBillingStatus,
    billing_cycle: String(planRow.billing_cycle || 'monthly'),
    monthly_price_cents: Number(planRow.monthly_price_cents ?? 0),
    billing_currency: String(planRow.billing_currency || 'PEN'),
    trial_ends_at: trialEndsAt,
    next_billing_at: nextBillingAt,
    days_until_due: daysUntilDue,
    media_retention_days: Number(planRow.media_retention_days ?? 180),
    messages_30d: Number(countsRow.messages_30d ?? 0),
    messages_today: Number(countsRow.messages_today ?? 0),
    metrics,
    alerts,
  });
});

