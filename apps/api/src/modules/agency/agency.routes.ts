import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  generateOpaqueRefreshToken,
  hashOpaqueToken,
} from '../../lib/auth';
import { findCatalogItem } from '../../lib/catalog-registry';
import {
  buildDefaultPipelineStatements,
  buildTenantPhase2DefaultsStatements,
  defaultModulesForBusinessModel,
} from '../../lib/defaults';
import { callGrowthInterop } from '../../lib/growth-interop';
import { createId, normalizeDomain, slugify } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { hashPassword } from '../../lib/password';
import { resolveAllowedAppOrigin } from '../../lib/rate-limit';
import {
  addDaysIsoDate,
  advanceNextBillingDate,
  BillingCycle,
  catalogToPresetsRecord,
  computeDaysUntilIsoDate,
  loadPlanCatalog,
  loadPlanPresetFromDb,
  normalizePlanSlug,
  resolveDisplayPlanName,
  resolvePlanSlug,
  SAAS_PLAN_PRESETS,
  toLegacyDbPlan,
} from '../../lib/saas-plans';
import {
  requireAgencyAdmin,
  requireAuth,
} from '../../middleware/auth.middleware';
import {
  AddonId,
  AppEnv,
  CrmModuleId,
  ExtensionId,
  GROWTH_ADDON_IDS,
} from '../../types/env';

const moduleEnum = z.enum([
  'dashboard',
  'inbox',
  'companies',
  'contacts',
  'pipeline',
  'tasks',
  'reports',
  'catalog',
  'appointments',
  'profitability',
  'growth',
  'settings',
]);

const addonIdEnum = z.enum([
  'addon_inbox',
  'addon_appointments',
  'addon_catalog',
  'addon_companies',
  'addon_profitability',
  'addon_growth_profit',
  'addon_growth_capi',
  'addon_growth_commissions',
  'addon_growth_recommendations',
]);

const extensionIdEnum = z.enum([
  'ext_entongrowth',
  'ext_ai_agent',
  'ext_pay',
  'ext_retention',
  'ext_invoicing',
]);

const extensionAssignmentSchema = z.object({
  extension_id: extensionIdEnum,
  status: z.enum(['active', 'trial', 'inactive']).default('active'),
  notes: z.string().max(400).optional(),
});

const patchExtensionRequestSchema = z.object({
  status: z
    .enum(['pending', 'in_review', 'quoted', 'approved', 'rejected'])
    .optional(),
  quoted_setup_cents: z.number().int().nonnegative().nullable().optional(),
  quoted_monthly_cents: z.number().int().nonnegative().nullable().optional(),
  currency: z.string().min(3).max(5).optional(),
  agency_notes: z.string().max(1500).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
});

const addonAssignmentSchema = z.object({
  addon_id: addonIdEnum,
  status: z.enum(['active', 'trial', 'inactive']).default('active'),
  billing_mode: z.enum(['included', 'addon', 'standalone']).default('addon'),
  trial_ends_at: z.string().nullable().optional(),
});

const templateStageSchema = z.object({
  name: z.string().min(1),
  color: z.string().default('#6366f1'),
  probability_pct: z.number().int().min(0).max(100).default(25),
  stage_type: z.enum(['open', 'won', 'lost']).default('open'),
  rotting_days: z.number().int().min(0).max(365).default(0),
});

const templateCustomFieldSchema = z.object({
  entity_type: z.enum(['contact', 'deal']),
  label: z.string().min(2).max(60),
  field_type: z.enum(['text', 'number', 'select', 'date', 'boolean']).default('text'),
  options: z.array(z.string()).default([]),
  required: z.boolean().default(false),
});

const createTemplateSchema = z.object({
  name: z.string().min(2, 'El nombre de la plantilla es obligatorio.').max(100),
  description: z.string().max(400).default(''),
  target_tenant_id: z.string().nullable().optional(),
  business_model: z.enum(['B2C', 'B2B', 'HYBRID']).default('B2C'),
  workspace_mode: z.enum(['suite', 'standalone']).default('suite'),
  standalone_addon_id: addonIdEnum.nullable().optional(),
  enabled_modules: z.array(moduleEnum).min(1),
  addons: z.array(addonAssignmentSchema).default([]),
  default_stages: z.array(templateStageSchema).nullable().optional(),
  default_custom_fields: z.array(templateCustomFieldSchema).nullable().optional(),
  restrict_reps_to_own_records: z.boolean().default(false),
  allow_member_csv_export: z.boolean().default(false),
});

const patchTemplateSchema = createTemplateSchema.partial();

const patchTenantAddonsSchema = z.object({
  apply_template_id: z.string().optional(),
  workspace_mode: z.enum(['suite', 'standalone']).optional(),
  standalone_addon_id: addonIdEnum.nullable().optional(),
  enabled_modules: z.array(moduleEnum).min(1).optional(),
  addons: z.array(addonAssignmentSchema).optional(),
  extensions: z.array(extensionAssignmentSchema).optional(),
  restrict_reps_to_own_records: z.boolean().optional(),
  allow_member_csv_export: z.boolean().optional(),
  growth_api_url: z.string().url().nullable().or(z.literal('')).optional(),
  growth_tenant_id: z.string().nullable().optional(),
  growth_interop_secret: z.string().nullable().optional(),
});

function syncModulesWithAddons(
  baseModules: CrmModuleId[],
  addons: Array<{ addon_id: AddonId; status: string }>,
  extensions?: Array<{ extension_id: ExtensionId; status: string }>
): CrmModuleId[] {
  const set = new Set<CrmModuleId>(baseModules);
  const activeMap = new Map(
    addons.map((a) => [a.addon_id, a.status === 'active' || a.status === 'trial'])
  );

  // Add-Ons independientes (Bandeja ahora es Base Estándar; Rentabilidad es independiente de EntonGrowth)
  const pairs: Array<[AddonId, CrmModuleId]> = [
    ['addon_appointments', 'appointments'],
    ['addon_catalog', 'catalog'],
    ['addon_companies', 'companies'],
    ['addon_profitability', 'profitability'],
  ];
  for (const [aid, mod] of pairs) {
    if (activeMap.has(aid)) {
      if (activeMap.get(aid)) set.add(mod);
      else set.delete(mod);
    }
  }

  if (extensions && extensions.length > 0) {
    const extMap = new Map(
      extensions.map((e) => [
        e.extension_id,
        e.status === 'active' || e.status === 'trial',
      ])
    );
    const anyLegacyGrowthActive = GROWTH_ADDON_IDS.some(
      (g) => activeMap.get(g) === true
    );
    if (extMap.has('ext_entongrowth')) {
      if (extMap.get('ext_entongrowth') || anyLegacyGrowthActive) set.add('growth');
      else set.delete('growth');
    }
  } else {
    const hasGrowthSpec = GROWTH_ADDON_IDS.some((g) => activeMap.has(g));
    if (hasGrowthSpec) {
      const anyGrowthActive = GROWTH_ADDON_IDS.some(
        (g) => activeMap.get(g) === true
      );
      if (anyGrowthActive) set.add('growth');
      else set.delete('growth');
    }
  }

  if (set.size === 0) set.add('dashboard');
  return Array.from(set);
}

const businessModelEnum = z.enum(['B2C', 'B2B', 'HYBRID']);

const loginMotionEnum = z.enum([
  'aurora',
  'pulse-grid',
  'floating-orbs',
  'diagonal-beams',
]);

const createTenantSchema = z.object({
  name: z.string().min(2),
  industry: z.string().min(2).default('Comercio y Servicios B2C'),
  currency: z.string().min(3).max(5).default('USD'),
  timezone: z.string().default('America/Lima'),
  plan: z.enum(['Prueba', 'Crece', 'Pro', 'Escala', 'Ascensión']).default('Crece'),
  status: z.enum(['active', 'trial', 'suspended']).optional(),
  business_model: businessModelEnum.default('B2C'),
  workspace_mode: z.enum(['suite', 'standalone']).default('suite'),
  standalone_addon_id: addonIdEnum.nullable().optional(),
  enabled_modules: z.array(moduleEnum).min(1).optional(),
  logo_url: z.string().nullable().optional(),
  brand_primary: z.string().default('#6366f1'),
  brand_secondary: z.string().default('#8b5cf6'),
  login_motion: loginMotionEnum.default('diagonal-beams'),
  tagline: z.string().default('Gestión comercial y seguimiento de clientes'),
  email_domain: z.string().nullable().optional(),
  template_id: z.string().nullable().optional(),
  monthly_price_cents: z.number().int().min(0).optional(),
  billing_currency: z.string().min(3).max(5).optional(),
  billing_cycle: z.enum(['monthly', 'quarterly', 'annual']).optional(),
  billing_contact_phone: z.string().max(40).nullable().optional(),
});

const patchTenantSchema = z.object({
  name: z.string().min(2).optional(),
  industry: z.string().min(2).optional(),
  currency: z.string().min(3).max(5).optional(),
  status: z.enum(['active', 'trial', 'suspended']).optional(),
  plan: z.enum(['Prueba', 'Crece', 'Pro', 'Escala', 'Ascensión']).optional(),
  business_model: businessModelEnum.optional(),
  enabled_modules: z.array(moduleEnum).min(1).optional(),
  logo_url: z.string().nullable().optional(),
  brand_primary: z.string().optional(),
  brand_secondary: z.string().optional(),
  login_motion: loginMotionEnum.optional(),
  tagline: z.string().optional(),
  email_domain: z.string().nullable().optional(),
  restrict_reps_to_own_records: z.boolean().optional(),
  allow_member_csv_export: z.boolean().optional(),
});

const createUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.'),
  role: z.enum(['CLIENT_OWNER', 'CLIENT_MEMBER']).default('CLIENT_MEMBER'),
  role_label: z.string().default('Ejecutivo Comercial'),
  tenant_id: z.string().min(1),
  account_status: z.enum(['active', 'trial', 'inactive']).optional(),
  trial_ends_at: z.string().nullable().optional(),
});

const patchUserSchema = z.object({
  name: z.string().min(2).optional(),
  role: z.enum(['CLIENT_OWNER', 'CLIENT_MEMBER']).optional(),
  role_label: z.string().optional(),
  tenant_id: z.string().min(1).optional(),
  active: z.boolean().optional(),
  account_status: z.enum(['active', 'trial', 'inactive']).optional(),
  trial_ends_at: z.string().nullable().optional(),
  allowed_modules: z.array(moduleEnum).min(1).optional(),
});

const resetPasswordSchema = z.object({
  new_password: z
    .string()
    .min(8, 'La nueva contraseña debe tener al menos 8 caracteres.'),
});

export const agencyRoutes = new Hono<AppEnv>();

agencyRoutes.use('*', requireAuth, requireAgencyAdmin);

// 1. Empresas Clientes (Tenants)
agencyRoutes.get('/tenants', async (c) => {
  const [tenantsRes, addonsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT t.*,
              COALESCE(ts.restrict_reps_to_own_records, 0) AS restrict_reps_to_own_records,
              COALESCE(ts.allow_member_csv_export, 0) AS allow_member_csv_export,
              COALESCE(ts.workspace_mode, 'suite') AS workspace_mode,
              ts.standalone_addon_id,
              ts.growth_api_url,
              ts.growth_tenant_id,
              CASE WHEN ts.growth_tenant_id IS NOT NULL AND ts.growth_interop_secret IS NOT NULL THEN 1 ELSE 0 END AS has_growth_connection,
              (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.active = 1) AS active_users_count,
              (SELECT COUNT(*) FROM contacts ct WHERE ct.tenant_id = t.id AND ct.deleted_at IS NULL) AS contacts_count,
              (SELECT COUNT(*) FROM companies cp WHERE cp.tenant_id = t.id AND cp.deleted_at IS NULL) AS companies_count,
              (SELECT COUNT(*) FROM deals d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL AND d.status = 'open') AS open_deals_count,
              (SELECT COALESCE(SUM(d.amount_cents), 0) FROM deals d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL AND d.status = 'open') AS open_pipeline_cents
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       ORDER BY t.created_at DESC`
    ).all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT tenant_id, addon_id, status, billing_mode, trial_ends_at
       FROM tenant_addons`
    ).all<{
      tenant_id: string;
      addon_id: string;
      status: string;
      billing_mode: string;
      trial_ends_at: string | null;
    }>(),
  ]);

  const addonsByTenant = new Map<
    string,
    Array<{
      addon_id: string;
      status: string;
      billing_mode: string;
      trial_ends_at: string | null;
    }>
  >();
  for (const row of addonsRes.results) {
    const arr = addonsByTenant.get(row.tenant_id) ?? [];
    arr.push({
      addon_id: row.addon_id,
      status: row.status,
      billing_mode: row.billing_mode,
      trial_ends_at: row.trial_ends_at,
    });
    addonsByTenant.set(row.tenant_id, arr);
  }

  const tenants = tenantsRes.results.map((row) => ({
    ...row,
    enabled_modules: JSON.parse(String(row.enabled_modules ?? '[]')),
    restrict_reps_to_own_records: Number(row.restrict_reps_to_own_records ?? 0) === 1,
    allow_member_csv_export: Number(row.allow_member_csv_export ?? 0) === 1,
    has_growth_connection: Number(row.has_growth_connection ?? 0) === 1,
    addons: addonsByTenant.get(String(row.id)) ?? [],
  }));

  return c.json({ tenants });
});

agencyRoutes.post('/tenants', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createTenantSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de empresa inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const d = parsed.data;
  const id = createId('ten');
  let slug = slugify(d.name) || id;

  const slugExists = await c.env.DB.prepare(
    'SELECT id FROM tenants WHERE slug = ?'
  )
    .bind(slug)
    .first();
  if (slugExists) {
    slug = `${slug}-${id.slice(-4)}`;
  }

  const status = d.status ?? (d.plan === 'Prueba' ? 'trial' : 'active');
  const normalizedEmailDomain = normalizeDomain(d.email_domain);

  let templateRow: Record<string, unknown> | null = null;
  if (d.template_id) {
    templateRow = await c.env.DB.prepare(
      'SELECT * FROM agency_templates WHERE id = ?'
    )
      .bind(d.template_id)
      .first<Record<string, unknown>>();
  }

  const resolvedBusinessModel = (
    templateRow?.business_model ?? d.business_model
  ) as 'B2C' | 'B2B' | 'HYBRID';
  const resolvedWorkspaceMode = (
    templateRow?.workspace_mode ?? d.workspace_mode ?? 'suite'
  ) as 'suite' | 'standalone';
  const resolvedStandaloneAddonId =
    resolvedWorkspaceMode === 'standalone'
      ? (templateRow?.standalone_addon_id
          ? String(templateRow.standalone_addon_id)
          : d.standalone_addon_id ?? 'addon_growth_profit')
      : null;
  const isGrowthStandalone =
    resolvedWorkspaceMode === 'standalone' &&
    resolvedStandaloneAddonId === 'addon_growth_profit';

  const resolvedModules: CrmModuleId[] = isGrowthStandalone
    ? ['growth', 'settings']
    : (d.enabled_modules ??
        (templateRow
          ? (JSON.parse(
              String(templateRow.enabled_modules_json)
            ) as CrmModuleId[])
          : (defaultModulesForBusinessModel(
              resolvedBusinessModel
            ) as CrmModuleId[])));

  const customStages = templateRow?.default_stages_json
    ? (JSON.parse(String(templateRow.default_stages_json)) as Array<{
        name: string;
        color: string;
        probability_pct: number;
        stage_type: 'open' | 'won' | 'lost';
        rotting_days?: number;
      }>)
    : null;

  let pipelineId: string;
  let pipelineStmts: D1PreparedStatement[];
  if (customStages && customStages.length >= 2) {
    pipelineId = createId('pip');
    pipelineStmts = [
      c.env.DB.prepare(
        `INSERT INTO pipelines (id, tenant_id, name, is_default) VALUES (?, ?, ?, 1)`
      ).bind(pipelineId, id, `Embudo ${d.name.trim()}`),
      ...customStages.map((stg, idx) =>
        c.env.DB.prepare(
          `INSERT INTO pipeline_stages (id, tenant_id, pipeline_id, name, color, position, probability_pct, stage_type, rotting_days)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          createId('stg'),
          id,
          pipelineId,
          stg.name,
          stg.color || '#6366f1',
          idx,
          stg.probability_pct ?? 20,
          stg.stage_type ?? 'open',
          stg.rotting_days ?? 0
        )
      ),
    ];
  } else {
    const built = buildDefaultPipelineStatements(c.env.DB, id, {
      businessModel: resolvedBusinessModel,
    });
    pipelineId = built.pipelineId;
    pipelineStmts = built.statements;
  }

  const planPreset = await loadPlanPresetFromDb(c.env.DB, d.plan);
  const initialBillingStatus =
    status === 'suspended'
      ? 'suspended'
      : status === 'trial'
        ? 'trial'
        : 'current';
  const initialTrialEndsAt =
    status === 'trial'
      ? addDaysIsoDate(planPreset.default_trial_days || 14)
      : null;
  const initialNextBillingAt =
    status === 'trial' ? initialTrialEndsAt : addDaysIsoDate(30);
  const initialPriceCents =
    d.monthly_price_cents !== undefined
      ? d.monthly_price_cents
      : planPreset.suggested_monthly_price_pen_cents;
  const initialBillingCurrency = (d.billing_currency || 'PEN').toUpperCase();
  const initialBillingCycle = d.billing_cycle || 'monthly';

  const tenantInsert = c.env.DB.prepare(
    `INSERT INTO tenants
       (id, slug, name, industry, currency, timezone, plan, plan_slug, status, business_model, enabled_modules,
        logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain,
        monthly_price_cents, billing_currency, billing_cycle, billing_status,
        trial_ends_at, next_billing_at, billing_contact_phone,
        max_users, max_monthly_conversations, max_storage_mb)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    slug,
    d.name.trim(),
    d.industry.trim(),
    d.currency.toUpperCase(),
    d.timezone,
    toLegacyDbPlan(d.plan),
    resolvePlanSlug(d.plan),
    status,
    resolvedBusinessModel,
    JSON.stringify(resolvedModules),
    d.logo_url ?? null,
    d.brand_primary,
    d.brand_secondary,
    d.login_motion,
    d.tagline.trim(),
    normalizedEmailDomain,
    initialPriceCents,
    initialBillingCurrency,
    initialBillingCycle,
    initialBillingStatus,
    initialTrialEndsAt,
    initialNextBillingAt,
    d.billing_contact_phone?.trim() || null,
    planPreset.max_users,
    planPreset.max_monthly_conversations,
    planPreset.max_storage_mb
  );

  const phase2Stmts = buildTenantPhase2DefaultsStatements(c.env.DB, id);
  const templateExtraStmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE tenant_settings
       SET ai_daily_limit = ?, media_retention_days = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`
    ).bind(planPreset.ai_daily_limit, planPreset.media_retention_days, id),
  ];

  if (templateRow) {
    templateExtraStmts.push(
      c.env.DB.prepare(
        `UPDATE tenant_settings
         SET workspace_mode = ?, standalone_addon_id = ?,
             restrict_reps_to_own_records = ?, allow_member_csv_export = ?,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      ).bind(
        String(templateRow.workspace_mode || 'suite'),
        templateRow.standalone_addon_id ? String(templateRow.standalone_addon_id) : null,
        Number(templateRow.restrict_reps_to_own_records ?? 0),
        Number(templateRow.allow_member_csv_export ?? 0),
        id
      )
    );

    const tplAddons = JSON.parse(String(templateRow.addons_json || '[]')) as Array<{
      addon_id: string;
      status: string;
      billing_mode?: string;
    }>;
    for (const a of tplAddons) {
      templateExtraStmts.push(
        c.env.DB.prepare(
          `INSERT OR REPLACE INTO tenant_addons (tenant_id, addon_id, status, billing_mode, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))`
        ).bind(
          id,
          a.addon_id,
          a.status || 'active',
          a.billing_mode ||
            (templateRow.workspace_mode === 'standalone' ? 'standalone' : 'addon')
        )
      );
    }

    if (templateRow.default_custom_fields_json) {
      const tplFields = JSON.parse(
        String(templateRow.default_custom_fields_json)
      ) as Array<{
        entity_type: 'contact' | 'deal';
        label: string;
        field_type: string;
        options?: string[];
        required?: boolean;
      }>;
      tplFields.forEach((cf, idx) => {
        const key = slugify(cf.label).replace(/-/g, '_') || `campo_${idx + 1}`;
        templateExtraStmts.push(
          c.env.DB.prepare(
            `INSERT OR IGNORE INTO custom_field_definitions
               (id, tenant_id, entity_type, field_key, label, field_type, options_json, required, position, active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
          ).bind(
            createId('cfd'),
            id,
            cf.entity_type,
            key,
            cf.label,
            cf.field_type || 'text',
            JSON.stringify(cf.options ?? []),
            cf.required ? 1 : 0,
            idx
          )
        );
      });
    }
  } else {
    // Backfill default commercial addons matching resolvedModules or Solo EntonGrowth
    if (isGrowthStandalone) {
      const currentMonth = new Date().toISOString().slice(0, 7);
      templateExtraStmts.push(
        c.env.DB.prepare(
          `UPDATE tenant_settings
           SET workspace_mode = 'standalone',
               standalone_addon_id = 'addon_growth_profit',
               updated_at = datetime('now')
           WHERE tenant_id = ?`
        ).bind(id),
        c.env.DB.prepare(
          `INSERT OR REPLACE INTO tenant_extensions (tenant_id, extension_id, status, notes, updated_at)
           VALUES (?, 'ext_entongrowth', 'active', 'Producto independiente EntonGrowth Standalone', datetime('now'))`
        ).bind(id),
        c.env.DB.prepare(
          `INSERT OR REPLACE INTO tenant_addons (tenant_id, addon_id, status, billing_mode, updated_at)
           VALUES (?, 'addon_growth_profit', 'active', 'standalone', datetime('now'))`
        ).bind(id),
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO growth_goals (
             id, tenant_id, period_label, channel, revenue_target, net_profit_target,
             roas_target, max_cpa_target, min_emq_target
           ) VALUES (?, ?, ?, 'ALL', 30000, 9000, 3.0, 25, 7.5)`
        ).bind(createId('ggr'), id, currentMonth)
      );
    } else {
      if (resolvedWorkspaceMode === 'standalone' && resolvedStandaloneAddonId) {
        templateExtraStmts.push(
          c.env.DB.prepare(
            `UPDATE tenant_settings
             SET workspace_mode = 'standalone',
                 standalone_addon_id = ?,
                 updated_at = datetime('now')
             WHERE tenant_id = ?`
          ).bind(resolvedStandaloneAddonId, id)
        );
      }
      const defaultAddons: Array<[AddonId, CrmModuleId]> = [
        ['addon_inbox', 'inbox'],
        ['addon_appointments', 'appointments'],
        ['addon_catalog', 'catalog'],
        ['addon_companies', 'companies'],
      ];
      for (const [aid, mod] of defaultAddons) {
        if (resolvedModules.includes(mod)) {
          templateExtraStmts.push(
            c.env.DB.prepare(
              `INSERT OR IGNORE INTO tenant_addons (tenant_id, addon_id, status, billing_mode) VALUES (?, ?, 'active', 'addon')`
            ).bind(id, aid)
          );
        }
      }
    }
  }

  await c.env.DB.batch([
    tenantInsert,
    ...pipelineStmts,
    ...phase2Stmts,
    ...templateExtraStmts,
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId: id,
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'TENANT_CREATED',
    message: `Nueva empresa cliente "${d.name.trim()}" (${d.business_model} · ${d.plan}) creada con embudo comercial predeterminado.`,
    payload: { slug, business_model: d.business_model, pipeline_id: pipelineId },
  });

  apiLogger.info('AGENCY', 'TENANT_CREATED', {
    tenant_id: id,
    slug,
    business_model: d.business_model,
    pipeline_id: pipelineId,
    actor: c.get('user').userId,
  });

  return c.json(
    {
      id,
      slug,
      status,
      business_model: resolvedBusinessModel,
      workspace_mode: resolvedWorkspaceMode,
      standalone_addon_id: resolvedStandaloneAddonId,
      enabled_modules: resolvedModules,
      default_pipeline_id: pipelineId,
    },
    201
  );
});

agencyRoutes.patch('/tenants/:id', async (c) => {
  const tenantId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchTenantSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, name, industry, currency, status, billing_status, plan, business_model, enabled_modules,
            logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain
     FROM tenants WHERE id = ?`
  )
    .bind(tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  const d = parsed.data;
  const nextStatus = (d.status ?? existing.status ?? 'active') as
    | 'active'
    | 'trial'
    | 'suspended';
  const existingBillingStatus = String(existing.billing_status ?? 'current');
  const nextBillingStatus = d.status
    ? nextStatus === 'suspended'
      ? 'suspended'
      : nextStatus === 'trial'
        ? 'trial'
        : existingBillingStatus === 'suspended' ||
            existingBillingStatus === 'trial'
          ? 'current'
          : existingBillingStatus
    : existingBillingStatus;
  const nextBusinessModel = (d.business_model ?? existing.business_model ?? 'B2C') as
    | 'B2C'
    | 'B2B'
    | 'HYBRID';
  const nextModules = d.enabled_modules
    ? d.enabled_modules
    : d.business_model && d.business_model !== existing.business_model
      ? defaultModulesForBusinessModel(nextBusinessModel)
      : null;
  const nextModulesJson = nextModules
    ? JSON.stringify(nextModules)
    : String(existing.enabled_modules);

  const nextLogoUrl =
    d.logo_url !== undefined ? d.logo_url : (existing.logo_url as string | null);
  const nextEmailDomain =
    d.email_domain !== undefined
      ? normalizeDomain(d.email_domain)
      : (existing.email_domain as string | null);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE tenants
       SET name = ?, industry = ?, currency = ?, status = ?, billing_status = ?, plan = ?, plan_slug = ?, business_model = ?,
           enabled_modules = ?, logo_url = ?, brand_primary = ?, brand_secondary = ?,
           login_motion = ?, tagline = ?, email_domain = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      d.name?.trim() ?? existing.name,
      d.industry?.trim() ?? existing.industry,
      d.currency?.toUpperCase() ?? existing.currency,
      nextStatus,
      nextBillingStatus,
      d.plan ? toLegacyDbPlan(d.plan) : existing.plan,
      d.plan ? resolvePlanSlug(d.plan) : (existing.plan_slug ?? resolvePlanSlug(String(existing.plan ?? 'Pro'))),
      nextBusinessModel,
      nextModulesJson,
      nextLogoUrl,
      d.brand_primary ?? existing.brand_primary,
      d.brand_secondary ?? existing.brand_secondary,
      d.login_motion ?? existing.login_motion,
      d.tagline?.trim() ?? existing.tagline,
      nextEmailDomain,
      tenantId
    ),
  ];

  // Si la empresa pasa a Inactiva / Suspendida, revocar tokens de sus usuarios de inmediato
  if (d.status === 'suspended') {
    statements.push(
      c.env.DB.prepare(
        `UPDATE refresh_tokens
         SET revoked_at = datetime('now')
         WHERE revoked_at IS NULL
           AND user_id IN (SELECT id FROM users WHERE tenant_id = ?)`
      ).bind(tenantId)
    );
  }

  if (nextModules) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE users SET allowed_modules = ?, updated_at = datetime('now') WHERE tenant_id = ?`
      ).bind(nextModulesJson, tenantId)
    );
  }

  if (
    d.restrict_reps_to_own_records !== undefined ||
    d.allow_member_csv_export !== undefined
  ) {
    const existingSettings = await c.env.DB.prepare(
      `SELECT restrict_reps_to_own_records, allow_member_csv_export FROM tenant_settings WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<{
        restrict_reps_to_own_records: number;
        allow_member_csv_export: number;
      }>();

    if (existingSettings) {
      statements.push(
        c.env.DB.prepare(
          `UPDATE tenant_settings
           SET restrict_reps_to_own_records = ?,
               allow_member_csv_export = ?,
               updated_at = datetime('now')
           WHERE tenant_id = ?`
        ).bind(
          d.restrict_reps_to_own_records !== undefined
            ? d.restrict_reps_to_own_records
              ? 1
              : 0
            : existingSettings.restrict_reps_to_own_records,
          d.allow_member_csv_export !== undefined
            ? d.allow_member_csv_export
              ? 1
              : 0
            : existingSettings.allow_member_csv_export,
          tenantId
        )
      );
    }
  }

  await c.env.DB.batch(statements);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'TENANT_UPDATED',
    message: `Configuración/branding de "${String(d.name ?? existing.name)}" actualizado.`,
    payload: { fields: Object.keys(d) },
  });

  return c.json({ ok: true, id: tenantId });
});

// 2. Usuarios y Permisos
agencyRoutes.get('/users', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.role_label, u.tenant_id, u.active,
            u.account_status, u.trial_ends_at, u.allowed_modules, u.created_at,
            t.name AS tenant_name, t.status AS tenant_status
     FROM users u
     LEFT JOIN tenants t ON t.id = u.tenant_id
     WHERE u.role != 'AGENCY_ADMIN'
     ORDER BY u.created_at DESC`
  ).all<Record<string, unknown>>();

  const users = results.map((u) => {
    const rawStatus = String(u.account_status ?? '');
    const accountStatus: 'active' | 'trial' | 'inactive' =
      rawStatus === 'trial' || rawStatus === 'inactive' || rawStatus === 'active'
        ? rawStatus
        : Number(u.active) === 1
          ? 'active'
          : 'inactive';
    return {
      ...u,
      active: Number(u.active) === 1 && accountStatus !== 'inactive',
      account_status: accountStatus,
      trial_ends_at: u.trial_ends_at ? String(u.trial_ends_at) : null,
      tenant_status: u.tenant_status ? String(u.tenant_status) : null,
      allowed_modules: JSON.parse(String(u.allowed_modules ?? '[]')),
    };
  });

  return c.json({ users });
});

agencyRoutes.post('/users', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de usuario inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const emailNorm = d.email.trim().toLowerCase();

  const existingEmail = await c.env.DB.prepare(
    'SELECT id FROM users WHERE lower(email) = ?'
  )
    .bind(emailNorm)
    .first();
  if (existingEmail) {
    return c.json({ error: 'Ya existe un usuario con ese correo.' }, 409);
  }

  const tenant = await c.env.DB.prepare(
    'SELECT id, name, enabled_modules FROM tenants WHERE id = ?'
  )
    .bind(d.tenant_id)
    .first<{ id: string; name: string; enabled_modules: string }>();

  if (!tenant) {
    return c.json({ error: 'Empresa destino no encontrada.' }, 404);
  }

  const id = createId('usr');
  const passwordHash = await hashPassword(d.password);
  const accountStatus = d.account_status ?? 'active';
  const activeFlag = accountStatus === 'inactive' ? 0 : 1;
  const trialEndsAt =
    accountStatus === 'trial' ? (d.trial_ends_at?.trim() || null) : null;

  await c.env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, name, role, role_label, tenant_id, active, account_status, trial_ends_at, allowed_modules)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      emailNorm,
      passwordHash,
      d.name.trim(),
      d.role,
      d.role_label.trim(),
      d.tenant_id,
      activeFlag,
      accountStatus,
      trialEndsAt,
      tenant.enabled_modules
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId: d.tenant_id,
    actorUserId: c.get('user').userId,
    category: 'USER',
    event: 'USER_CREATED',
    message: `Usuario ${d.name.trim()} (${emailNorm}) asignado a ${tenant.name} [${accountStatus}].`,
  });

  return c.json({ id, tenant_id: d.tenant_id, account_status: accountStatus }, 201);
});

agencyRoutes.patch('/users/:id', async (c) => {
  const userId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de usuario inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, name, role, role_label, tenant_id, active, account_status, trial_ends_at, allowed_modules
     FROM users WHERE id = ? AND role != 'AGENCY_ADMIN'`
  )
    .bind(userId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Usuario no encontrado.' }, 404);
  }

  const d = parsed.data;
  let nextTenantId = existing.tenant_id as string | null;
  let nextAllowedModules = String(existing.allowed_modules);

  if (d.tenant_id && d.tenant_id !== existing.tenant_id) {
    const newTenant = await c.env.DB.prepare(
      'SELECT id, enabled_modules FROM tenants WHERE id = ?'
    )
      .bind(d.tenant_id)
      .first<{ id: string; enabled_modules: string }>();

    if (!newTenant) {
      return c.json({ error: 'Empresa destino no encontrada.' }, 404);
    }
    nextTenantId = newTenant.id;
    nextAllowedModules = d.allowed_modules
      ? JSON.stringify(d.allowed_modules)
      : newTenant.enabled_modules;
  } else if (d.allowed_modules) {
    nextAllowedModules = JSON.stringify(d.allowed_modules);
  }

  const currentAccountStatus: 'active' | 'trial' | 'inactive' =
    existing.account_status === 'trial' ||
    existing.account_status === 'inactive' ||
    existing.account_status === 'active'
      ? (existing.account_status as 'active' | 'trial' | 'inactive')
      : Number(existing.active) === 1
        ? 'active'
        : 'inactive';

  let nextAccountStatus: 'active' | 'trial' | 'inactive' = currentAccountStatus;
  if (d.account_status !== undefined) {
    nextAccountStatus = d.account_status;
  } else if (typeof d.active === 'boolean') {
    nextAccountStatus = d.active ? 'active' : 'inactive';
  }
  const nextActive = nextAccountStatus === 'inactive' ? 0 : 1;

  const nextTrialEndsAt =
    d.trial_ends_at !== undefined
      ? d.trial_ends_at?.trim() || null
      : nextAccountStatus === 'trial'
        ? existing.trial_ends_at
          ? String(existing.trial_ends_at)
          : null
        : null;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE users
       SET name = ?, role = ?, role_label = ?, tenant_id = ?, active = ?,
           account_status = ?, trial_ends_at = ?, allowed_modules = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      d.name?.trim() ?? existing.name,
      d.role ?? existing.role,
      d.role_label?.trim() ?? existing.role_label,
      nextTenantId,
      nextActive,
      nextAccountStatus,
      nextTrialEndsAt,
      nextAllowedModules,
      userId
    ),
  ];

  // Si se desactiva al usuario, revocar sus refresh tokens activos inmediatamente
  if (nextActive === 0) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
      ).bind(userId)
    );
  }

  await c.env.DB.batch(stmts);

  await recordAuditLog(c.env.DB, {
    tenantId: nextTenantId,
    actorUserId: c.get('user').userId,
    category: 'USER',
    event: 'USER_UPDATED',
    message: `Estancia/permisos de ${String(d.name ?? existing.name)} actualizados (${nextAccountStatus}).`,
    payload: { changes: Object.keys(d), account_status: nextAccountStatus },
  });

  return c.json({
    ok: true,
    id: userId,
    active: nextActive === 1,
    account_status: nextAccountStatus,
    trial_ends_at: nextTrialEndsAt,
  });
});

agencyRoutes.patch('/users/:id/password', async (c) => {
  const userId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Contraseña inválida.' },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, tenant_id, name FROM users WHERE id = ? AND role != 'AGENCY_ADMIN'`
  )
    .bind(userId)
    .first<{ id: string; tenant_id: string | null; name: string }>();

  if (!existing) {
    return c.json({ error: 'Usuario no encontrado.' }, 404);
  }

  const nextHash = await hashPassword(parsed.data.new_password);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(nextHash, userId),
    c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
    ).bind(userId),
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId: existing.tenant_id,
    actorUserId: c.get('user').userId,
    category: 'USER',
    event: 'PASSWORD_RESET',
    message: `Contraseña restablecida para ${existing.name}.`,
  });

  return c.json({ ok: true, id: userId });
});

// 3. Actividad Global de la Agencia
agencyRoutes.get('/activity', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.tenant_id, a.actor_user_id, a.category, a.event, a.message, a.created_at,
            COALESCE(t.name, 'Plataforma') AS tenant_name,
            COALESCE(u.name, 'Sistema') AS actor_name
     FROM audit_logs a
     LEFT JOIN tenants t ON t.id = a.tenant_id
     LEFT JOIN users u ON u.id = a.actor_user_id
     ORDER BY a.created_at DESC
     LIMIT 100`
  ).all();

  return c.json({ activities: results });
});

// 4. Plantillas Editables de Negocio (Globales o exclusivas para un cliente)
agencyRoutes.get('/templates', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT at.*, t.name AS target_tenant_name
     FROM agency_templates at
     LEFT JOIN tenants t ON t.id = at.target_tenant_id
     ORDER BY CASE WHEN at.target_tenant_id IS NULL THEN 0 ELSE 1 END, at.updated_at DESC`
  ).all<Record<string, unknown>>();

  const templates = results.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    target_tenant_id: r.target_tenant_id ?? null,
    target_tenant_name: r.target_tenant_name ?? null,
    business_model: r.business_model,
    workspace_mode: r.workspace_mode,
    standalone_addon_id: r.standalone_addon_id ?? null,
    enabled_modules: JSON.parse(String(r.enabled_modules_json ?? '[]')),
    addons: JSON.parse(String(r.addons_json ?? '[]')),
    default_stages: r.default_stages_json
      ? JSON.parse(String(r.default_stages_json))
      : null,
    default_custom_fields: r.default_custom_fields_json
      ? JSON.parse(String(r.default_custom_fields_json))
      : null,
    restrict_reps_to_own_records: Number(r.restrict_reps_to_own_records ?? 0) === 1,
    allow_member_csv_export: Number(r.allow_member_csv_export ?? 0) === 1,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));

  return c.json({ templates });
});

agencyRoutes.post('/templates', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message || 'Datos de plantilla inválidos.',
        details: parsed.error.flatten(),
      },
      400
    );
  }

  const d = parsed.data;
  const id = createId('tpl');
  const syncedModules = syncModulesWithAddons(d.enabled_modules, d.addons);

  await c.env.DB.prepare(
    `INSERT INTO agency_templates
       (id, name, description, target_tenant_id, business_model, workspace_mode, standalone_addon_id,
        enabled_modules_json, addons_json, default_stages_json, default_custom_fields_json,
        restrict_reps_to_own_records, allow_member_csv_export)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      d.name.trim(),
      d.description.trim(),
      d.target_tenant_id || null,
      d.business_model,
      d.workspace_mode,
      d.workspace_mode === 'standalone' ? (d.standalone_addon_id ?? null) : null,
      JSON.stringify(syncedModules),
      JSON.stringify(d.addons),
      d.default_stages ? JSON.stringify(d.default_stages) : null,
      d.default_custom_fields ? JSON.stringify(d.default_custom_fields) : null,
      d.restrict_reps_to_own_records ? 1 : 0,
      d.allow_member_csv_export ? 1 : 0
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId: d.target_tenant_id || null,
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'TEMPLATE_CREATED',
    message: `Plantilla personalizada "${d.name.trim()}" creada (${d.workspace_mode}).`,
  });

  return c.json({ id, name: d.name.trim() }, 201);
});

agencyRoutes.patch('/templates/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de plantilla inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM agency_templates WHERE id = ?'
  )
    .bind(id)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Plantilla no encontrada.' }, 404);
  }

  const d = parsed.data;
  const nextAddons =
    d.addons ??
    (JSON.parse(String(existing.addons_json ?? '[]')) as Array<{
      addon_id: AddonId;
      status: string;
    }>);
  const baseModules =
    d.enabled_modules ??
    (JSON.parse(String(existing.enabled_modules_json ?? '[]')) as CrmModuleId[]);
  const syncedModules =
    d.enabled_modules || d.addons
      ? syncModulesWithAddons(baseModules, nextAddons)
      : baseModules;
  const nextWorkspaceMode = d.workspace_mode ?? String(existing.workspace_mode);

  await c.env.DB.prepare(
    `UPDATE agency_templates
     SET name = ?, description = ?, target_tenant_id = ?, business_model = ?,
         workspace_mode = ?, standalone_addon_id = ?, enabled_modules_json = ?,
         addons_json = ?, default_stages_json = ?, default_custom_fields_json = ?,
         restrict_reps_to_own_records = ?, allow_member_csv_export = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      d.name?.trim() ?? existing.name,
      d.description !== undefined ? d.description.trim() : existing.description,
      d.target_tenant_id !== undefined
        ? d.target_tenant_id || null
        : existing.target_tenant_id,
      d.business_model ?? existing.business_model,
      nextWorkspaceMode,
      nextWorkspaceMode === 'standalone'
        ? d.standalone_addon_id !== undefined
          ? d.standalone_addon_id
          : existing.standalone_addon_id
        : null,
      JSON.stringify(syncedModules),
      JSON.stringify(nextAddons),
      d.default_stages !== undefined
        ? d.default_stages
          ? JSON.stringify(d.default_stages)
          : null
        : existing.default_stages_json,
      d.default_custom_fields !== undefined
        ? d.default_custom_fields
          ? JSON.stringify(d.default_custom_fields)
          : null
        : existing.default_custom_fields_json,
      d.restrict_reps_to_own_records !== undefined
        ? d.restrict_reps_to_own_records
          ? 1
          : 0
        : existing.restrict_reps_to_own_records,
      d.allow_member_csv_export !== undefined
        ? d.allow_member_csv_export
          ? 1
          : 0
        : existing.allow_member_csv_export,
      id
    )
    .run();

  return c.json({ ok: true, id });
});

agencyRoutes.delete('/templates/:id', async (c) => {
  const id = c.req.param('id');
  const res = await c.env.DB.prepare('DELETE FROM agency_templates WHERE id = ?')
    .bind(id)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Plantilla no encontrada.' }, 404);
  }
  return c.json({ ok: true, id });
});

// 5. Gestión de Add-Ons, Modo Standalone y Conexión EntonGrowth por Empresa
agencyRoutes.get('/tenants/:id/addons', async (c) => {
  const tenantId = c.req.param('id');
  const [tenantRow, settingsRow, addonsRes, extsRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT id, name, slug, business_model, enabled_modules FROM tenants WHERE id = ?'
    )
      .bind(tenantId)
      .first<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT workspace_mode, standalone_addon_id, restrict_reps_to_own_records, allow_member_csv_export,
              growth_api_url, growth_tenant_id, growth_interop_secret
       FROM tenant_settings WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT addon_id, status, billing_mode, trial_ends_at, updated_at
       FROM tenant_addons WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .all(),
    c.env.DB.prepare(
      `SELECT extension_id, status, activated_at, notes, updated_at
       FROM tenant_extensions WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .all(),
  ]);

  if (!tenantRow) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  return c.json({
    tenant_id: tenantId,
    business_model: tenantRow.business_model,
    enabled_modules: JSON.parse(String(tenantRow.enabled_modules ?? '[]')),
    workspace_mode: String(settingsRow?.workspace_mode || 'suite'),
    standalone_addon_id: settingsRow?.standalone_addon_id ?? null,
    restrict_reps_to_own_records:
      Number(settingsRow?.restrict_reps_to_own_records ?? 0) === 1,
    allow_member_csv_export:
      Number(settingsRow?.allow_member_csv_export ?? 0) === 1,
    addons: addonsRes.results,
    extensions: extsRes.results,
    growth_connection: {
      growth_api_url: String(settingsRow?.growth_api_url ?? ''),
      growth_tenant_id: String(settingsRow?.growth_tenant_id ?? ''),
      has_interop_secret: Boolean(settingsRow?.growth_interop_secret),
    },
  });
});

agencyRoutes.patch('/tenants/:id/addons', async (c) => {
  const tenantId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchTenantAddonsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Configuración de Add-Ons inválida.', details: parsed.error.flatten() },
      400
    );
  }

  const [tenantRow, existingSettings] = await Promise.all([
    c.env.DB.prepare(
      'SELECT id, name, business_model, enabled_modules FROM tenants WHERE id = ?'
    )
      .bind(tenantId)
      .first<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT * FROM tenant_settings WHERE tenant_id = ?')
      .bind(tenantId)
      .first<Record<string, unknown>>(),
  ]);

  if (!tenantRow) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  const d = parsed.data;
  let nextModules = (d.enabled_modules ??
    JSON.parse(String(tenantRow.enabled_modules ?? '[]'))) as CrmModuleId[];
  let nextAddons = d.addons;
  let nextWorkspaceMode = d.workspace_mode ?? String(existingSettings?.workspace_mode ?? 'suite');
  let nextStandaloneAddon =
    d.standalone_addon_id !== undefined
      ? d.standalone_addon_id
      : (existingSettings?.standalone_addon_id as string | null) ?? null;
  let nextRestrictReps =
    d.restrict_reps_to_own_records !== undefined
      ? d.restrict_reps_to_own_records
      : Number(existingSettings?.restrict_reps_to_own_records ?? 0) === 1;
  let nextAllowCsv =
    d.allow_member_csv_export !== undefined
      ? d.allow_member_csv_export
      : Number(existingSettings?.allow_member_csv_export ?? 0) === 1;
  let nextBusinessModel = String(tenantRow.business_model);

  // Si se solicita aplicar una plantilla completa a esta empresa existente
  if (d.apply_template_id) {
    const tpl = await c.env.DB.prepare(
      'SELECT * FROM agency_templates WHERE id = ?'
    )
      .bind(d.apply_template_id)
      .first<Record<string, unknown>>();
    if (!tpl) {
      return c.json({ error: 'Plantilla no encontrada.' }, 404);
    }
    nextBusinessModel = String(tpl.business_model);
    nextWorkspaceMode = String(tpl.workspace_mode || 'suite');
    nextStandaloneAddon = tpl.standalone_addon_id
      ? String(tpl.standalone_addon_id)
      : null;
    nextModules = JSON.parse(String(tpl.enabled_modules_json)) as CrmModuleId[];
    nextAddons = JSON.parse(String(tpl.addons_json || '[]'));
    nextRestrictReps = Number(tpl.restrict_reps_to_own_records ?? 0) === 1;
    nextAllowCsv = Number(tpl.allow_member_csv_export ?? 0) === 1;
  }

  if (nextAddons || d.extensions) {
    nextModules = syncModulesWithAddons(
      nextModules,
      nextAddons ?? [],
      d.extensions
    );
  }

  // Modo Producto Independiente: Solo EntonGrowth (oculta CRM y activa ext_entongrowth)
  const switchingToGrowthStandalone =
    nextWorkspaceMode === 'standalone' &&
    nextStandaloneAddon === 'addon_growth_profit';
  if (switchingToGrowthStandalone) {
    nextModules = ['growth', 'settings'];
  }

  const nextModulesJson = JSON.stringify(nextModules);
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE tenants
       SET business_model = ?, enabled_modules = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(nextBusinessModel, nextModulesJson, tenantId),
    c.env.DB.prepare(
      `UPDATE users SET allowed_modules = ?, updated_at = datetime('now') WHERE tenant_id = ?`
    ).bind(nextModulesJson, tenantId),
  ];

  if (existingSettings) {
    const nextGrowthUrl =
      d.growth_api_url !== undefined
        ? d.growth_api_url?.trim() || null
        : existingSettings.growth_api_url;
    const nextGrowthTenant =
      d.growth_tenant_id !== undefined
        ? d.growth_tenant_id?.trim() || null
        : existingSettings.growth_tenant_id;
    const nextGrowthSecret =
      d.growth_interop_secret !== undefined && d.growth_interop_secret?.trim()
        ? d.growth_interop_secret.trim()
        : existingSettings.growth_interop_secret;

    stmts.push(
      c.env.DB.prepare(
        `UPDATE tenant_settings
         SET workspace_mode = ?, standalone_addon_id = ?,
             restrict_reps_to_own_records = ?, allow_member_csv_export = ?,
             growth_api_url = ?, growth_tenant_id = ?, growth_interop_secret = ?,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      ).bind(
        nextWorkspaceMode,
        nextWorkspaceMode === 'standalone' ? nextStandaloneAddon : null,
        nextRestrictReps ? 1 : 0,
        nextAllowCsv ? 1 : 0,
        nextGrowthUrl,
        nextGrowthTenant,
        nextGrowthSecret,
        tenantId
      )
    );
  }

  if (nextAddons) {
    // Si se aplica una plantilla, limpiamos add-ons anteriores antes de aplicar el set de la plantilla
    if (d.apply_template_id) {
      stmts.push(
        c.env.DB.prepare('DELETE FROM tenant_addons WHERE tenant_id = ?').bind(
          tenantId
        )
      );
    }
    for (const a of nextAddons) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO tenant_addons (tenant_id, addon_id, status, billing_mode, trial_ends_at, updated_at)
           VALUES (?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(tenant_id, addon_id) DO UPDATE SET
             status = excluded.status,
             billing_mode = excluded.billing_mode,
             trial_ends_at = excluded.trial_ends_at,
             updated_at = datetime('now')`
        ).bind(
          tenantId,
          a.addon_id,
          a.status,
          a.billing_mode ??
            (nextWorkspaceMode === 'standalone' ? 'standalone' : 'addon'),
          a.trial_ends_at ?? null
        )
      );
    }
  }

  if (d.extensions) {
    for (const ext of d.extensions) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO tenant_extensions (tenant_id, extension_id, status, notes, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(tenant_id, extension_id) DO UPDATE SET
             status = excluded.status,
             notes = excluded.notes,
             updated_at = datetime('now')`
        ).bind(tenantId, ext.extension_id, ext.status, ext.notes ?? '')
      );
    }
  }

  if (switchingToGrowthStandalone) {
    const currentMonth = new Date().toISOString().slice(0, 7);
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO tenant_extensions (tenant_id, extension_id, status, notes, updated_at)
         VALUES (?, 'ext_entongrowth', 'active', 'Producto independiente EntonGrowth Standalone', datetime('now'))
         ON CONFLICT(tenant_id, extension_id) DO UPDATE SET
           status = 'active',
           updated_at = datetime('now')`
      ).bind(tenantId),
      c.env.DB.prepare(
        `INSERT INTO tenant_addons (tenant_id, addon_id, status, billing_mode, updated_at)
         VALUES (?, 'addon_growth_profit', 'active', 'standalone', datetime('now'))
         ON CONFLICT(tenant_id, addon_id) DO UPDATE SET
           status = 'active',
           billing_mode = 'standalone',
           updated_at = datetime('now')`
      ).bind(tenantId),
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO growth_goals (
           id, tenant_id, period_label, channel, revenue_target, net_profit_target,
           roas_target, max_cpa_target, min_emq_target
         ) VALUES (?, ?, ?, 'ALL', 30000, 9000, 3.0, 25, 7.5)`
      ).bind(createId('ggr'), tenantId, currentMonth)
    );
  }

  await c.env.DB.batch(stmts);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'TENANT_ADDONS_UPDATED',
    message: `Plan modular / Add-Ons de "${String(tenantRow.name)}" actualizado (${nextWorkspaceMode}, ${nextModules.length} vistas).`,
  });

  return c.json({
    ok: true,
    tenant_id: tenantId,
    workspace_mode: nextWorkspaceMode,
    enabled_modules: nextModules,
  });
});

agencyRoutes.post('/tenants/:id/growth/test-connection', async (c) => {
  const tenantId = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as {
    growth_api_url?: string;
    growth_tenant_id?: string;
    growth_interop_secret?: string;
  };

  const settings = await c.env.DB.prepare(
    `SELECT growth_api_url, growth_tenant_id, growth_interop_secret
     FROM tenant_settings WHERE tenant_id = ?`
  )
    .bind(tenantId)
    .first<{
      growth_api_url: string | null;
      growth_tenant_id: string | null;
      growth_interop_secret: string | null;
    }>();

  const result = await callGrowthInterop<{
    ok: boolean;
    tenant_name: string;
    plan: string;
  }>(
    c.env,
    {
      growthApiUrl: body.growth_api_url?.trim() || settings?.growth_api_url || null,
      growthTenantId:
        body.growth_tenant_id?.trim() || settings?.growth_tenant_id || null,
      growthInteropSecret:
        body.growth_interop_secret?.trim() ||
        settings?.growth_interop_secret ||
        null,
    },
    'GET',
    '/ping'
  );

  if (!result.ok) {
    return c.json({ ok: false, error: result.error }, 502);
  }
  return c.json({ ok: true, remote: result.data });
});

// ============================================================================
// PETICIONES DE EXTENSIONES Y ADD-ONS (Evaluación de costos + Activación)
// ============================================================================

agencyRoutes.get('/requests', async (c) => {
  const status = c.req.query('status');
  const where =
    status && status !== 'all' ? 'WHERE r.status = ?' : '';
  const stmt = c.env.DB.prepare(
    `SELECT r.*, t.name AS tenant_name, t.slug AS tenant_slug, t.plan AS tenant_plan, t.industry AS tenant_industry
     FROM extension_requests r
     JOIN tenants t ON t.id = r.tenant_id
     ${where}
     ORDER BY
       CASE r.status
         WHEN 'pending' THEN 0
         WHEN 'in_review' THEN 1
         WHEN 'quoted' THEN 2
         WHEN 'approved' THEN 3
         ELSE 4
       END,
       r.created_at DESC`
  );

  const { results } =
    status && status !== 'all'
      ? await stmt.bind(status).all<Record<string, unknown>>()
      : await stmt.all<Record<string, unknown>>();

  const pendingCount = results.filter(
    (r) => r.status === 'pending' || r.status === 'in_review'
  ).length;

  return c.json({
    requests: results,
    pending_count: pendingCount,
  });
});

agencyRoutes.patch('/requests/:id', async (c) => {
  const reqId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchExtensionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de evaluación inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT * FROM extension_requests WHERE id = ?'
  )
    .bind(reqId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Petición no encontrada.' }, 404);
  }

  const d = parsed.data;
  const updates: string[] = [];
  const params: unknown[] = [];

  if (d.status !== undefined) {
    updates.push('status = ?');
    params.push(d.status);
  }
  if (d.quoted_setup_cents !== undefined) {
    updates.push('quoted_setup_cents = ?');
    params.push(d.quoted_setup_cents);
  }
  if (d.quoted_monthly_cents !== undefined) {
    updates.push('quoted_monthly_cents = ?');
    params.push(d.quoted_monthly_cents);
  }
  if (d.currency !== undefined) {
    updates.push('currency = ?');
    params.push(d.currency);
  }
  if (d.agency_notes !== undefined) {
    updates.push('agency_notes = ?');
    params.push(d.agency_notes);
  }
  if (d.priority !== undefined) {
    updates.push('priority = ?');
    params.push(d.priority);
  }

  updates.push('reviewed_by_user_id = ?');
  params.push(c.get('user').userId);
  updates.push("reviewed_at = datetime('now')");
  updates.push("updated_at = datetime('now')");
  params.push(reqId);

  await c.env.DB.prepare(
    `UPDATE extension_requests SET ${updates.join(', ')} WHERE id = ?`
  )
    .bind(...params)
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId: String(existing.tenant_id),
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'EXTENSION_REQUEST_EVALUATED',
    message: `Petición "${String(existing.item_name)}" actualizada a estado ${d.status ?? String(existing.status)}.`,
  });

  const updated = await c.env.DB.prepare(
    `SELECT r.*, t.name AS tenant_name, t.slug AS tenant_slug, t.plan AS tenant_plan
     FROM extension_requests r
     JOIN tenants t ON t.id = r.tenant_id
     WHERE r.id = ?`
  )
    .bind(reqId)
    .first();

  return c.json({ request: updated });
});

/**
 * Aprobar una petición de Extensión o Add-On:
 * guarda la cotización/notas finales y activa automáticamente el ítem en el tenant.
 */
agencyRoutes.post('/requests/:id/approve', async (c) => {
  const reqId = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as {
    quoted_setup_cents?: number | null;
    quoted_monthly_cents?: number | null;
    agency_notes?: string;
  };

  const existing = await c.env.DB.prepare(
    'SELECT * FROM extension_requests WHERE id = ?'
  )
    .bind(reqId)
    .first<Record<string, unknown>>();
  if (!existing) {
    return c.json({ error: 'Petición no encontrada.' }, 404);
  }

  const tenantId = String(existing.tenant_id);
  const itemId = String(existing.item_id);
  const itemType = String(existing.item_type);
  const spec = findCatalogItem(itemId);

  const tenantRow = await c.env.DB.prepare(
    'SELECT id, name, enabled_modules FROM tenants WHERE id = ?'
  )
    .bind(tenantId)
    .first<{ id: string; name: string; enabled_modules: string }>();
  if (!tenantRow) {
    return c.json({ error: 'Empresa cliente no encontrada.' }, 404);
  }

  const currentModules = JSON.parse(
    tenantRow.enabled_modules || '[]'
  ) as CrmModuleId[];
  const nextModulesSet = new Set<CrmModuleId>(currentModules);
  if (spec) {
    for (const m of spec.enables_modules) nextModulesSet.add(m);
  }
  const nextModulesJson = JSON.stringify(Array.from(nextModulesSet));

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE extension_requests
       SET status = 'approved',
           quoted_setup_cents = COALESCE(?, quoted_setup_cents),
           quoted_monthly_cents = COALESCE(?, quoted_monthly_cents),
           agency_notes = COALESCE(?, agency_notes),
           reviewed_by_user_id = ?,
           reviewed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      body.quoted_setup_cents ?? null,
      body.quoted_monthly_cents ?? null,
      body.agency_notes ?? null,
      c.get('user').userId,
      reqId
    ),
    c.env.DB.prepare(
      `UPDATE tenants SET enabled_modules = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(nextModulesJson, tenantId),
    c.env.DB.prepare(
      `UPDATE users SET allowed_modules = ?, updated_at = datetime('now') WHERE tenant_id = ?`
    ).bind(nextModulesJson, tenantId),
  ];

  if (itemType === 'extension' && spec?.enables_extension) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO tenant_extensions (tenant_id, extension_id, status, notes, updated_at)
         VALUES (?, ?, 'active', ?, datetime('now'))
         ON CONFLICT(tenant_id, extension_id) DO UPDATE SET
           status = 'active',
           notes = excluded.notes,
           updated_at = datetime('now')`
      ).bind(
        tenantId,
        spec.enables_extension,
        body.agency_notes ?? 'Aprobada desde Panel de Peticiones'
      )
    );
  }

  if (spec) {
    for (const aid of spec.enables_addons) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO tenant_addons (tenant_id, addon_id, status, billing_mode, updated_at)
           VALUES (?, ?, 'active', 'addon', datetime('now'))
           ON CONFLICT(tenant_id, addon_id) DO UPDATE SET
             status = 'active',
             updated_at = datetime('now')`
        ).bind(tenantId, aid)
      );
    }
  }

  await c.env.DB.batch(stmts);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'EXTENSION_REQUEST_APPROVED',
    message: `Agencia aprobó y activó "${String(existing.item_name)}" para "${tenantRow.name}".`,
    payload: { request_id: reqId, item_id: itemId },
  });

  const updated = await c.env.DB.prepare(
    `SELECT r.*, t.name AS tenant_name, t.slug AS tenant_slug
     FROM extension_requests r
     JOIN tenants t ON t.id = r.tenant_id
     WHERE r.id = ?`
  )
    .bind(reqId)
    .first();

  return c.json({
    ok: true,
    request: updated,
    enabled_modules: Array.from(nextModulesSet),
  });
});

// ============================================================================
// 8. CONTROL SAAS DE AGENCIA (MRR, COBRANZA, LÍMITES REALES Y MONITOR CLOUDFLARE)
// ============================================================================

const patchTenantSubscriptionSchema = z.object({
  plan: z.enum(['Prueba', 'Crece', 'Pro', 'Escala', 'Ascensión']).optional(),
  status: z.enum(['active', 'trial', 'suspended']).optional(),
  monthly_price_cents: z.number().int().min(0).max(100_000_000).optional(),
  billing_currency: z.string().min(3).max(5).optional(),
  billing_cycle: z.enum(['monthly', 'quarterly', 'annual']).optional(),
  billing_status: z.enum(['trial', 'current', 'past_due', 'suspended']).optional(),
  trial_ends_at: z.string().nullable().optional(),
  next_billing_at: z.string().nullable().optional(),
  billing_contact_phone: z.string().max(40).nullable().optional(),
  billing_notes: z.string().max(600).optional(),
  max_users: z.number().int().min(0).max(500).optional(),
  max_monthly_conversations: z.number().int().min(0).max(500_000).optional(),
  max_storage_mb: z.number().int().min(0).max(100_000).optional(),
  ai_daily_limit: z.number().int().min(0).max(10_000).optional(),
  media_retention_days: z.number().int().min(0).max(3650).optional(),
  ai_suite_override: z.boolean().optional(),
  apply_plan_preset: z.boolean().optional(),
});

const recordBillingPaymentSchema = z.object({
  amount_cents: z.number().int().positive('El monto debe ser mayor a 0.'),
  currency: z.string().min(3).max(5).default('PEN'),
  payment_method: z
    .enum(['TRANSFER', 'YAPE_PLIN', 'CARD', 'CASH', 'OTHER'])
    .default('YAPE_PLIN'),
  period_label: z.string().min(2).max(80),
  reference_code: z.string().max(80).nullable().optional(),
  notes: z.string().max(400).optional().default(''),
  advance_next_billing: z.boolean().optional().default(true),
  reactivate_tenant: z.boolean().optional().default(true),
});

agencyRoutes.get('/saas/overview', async (c) => {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const monthPrefix = todayUtc.slice(0, 7);
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  const [tenantsRes, paymentsMonthRes, globalUsageRow, planCatalog] = await Promise.all([
    c.env.DB.prepare(
      `SELECT t.id, t.slug, t.name, t.industry, t.currency, t.plan, t.plan_slug, t.status,
              t.logo_url, t.brand_primary, t.brand_secondary, t.created_at,
              t.monthly_price_cents, t.billing_currency, t.billing_cycle,
              t.billing_status, t.trial_ends_at, t.next_billing_at, t.last_paid_at,
              t.billing_contact_phone, t.billing_notes,
              t.max_users, t.max_monthly_conversations, t.max_storage_mb,
              COALESCE(ts.ai_daily_limit, 150) AS ai_daily_limit,
              COALESCE(ts.ai_suite_override, 0) AS ai_suite_override,
              COALESCE(ts.ai_preseller_enabled, 0) AS ai_preseller_enabled,
              ts.ai_daily_usage_date,
              COALESCE(ts.ai_daily_usage_count, 0) AS ai_daily_usage_count,
              COALESCE(ts.media_retention_days, 180) AS media_retention_days,
              COALESCE(ts.tax_configured, 0) AS tax_configured,
              COALESCE(ts.workspace_mode, 'suite') AS workspace_mode,
              ts.standalone_addon_id,
              (SELECT COUNT(*) FROM growth_meta_integrations gmi WHERE gmi.tenant_id = t.id AND gmi.ad_account_id IS NOT NULL AND gmi.ads_access_token_enc IS NOT NULL) AS meta_ads_connected,
              (SELECT COUNT(*) FROM growth_meta_integrations gmi WHERE gmi.tenant_id = t.id AND gmi.pixel_id IS NOT NULL AND gmi.capi_access_token_enc IS NOT NULL) AS meta_capi_connected,
              (SELECT COUNT(*) FROM growth_product_economics gpe WHERE gpe.tenant_id = t.id) AS growth_econ_count,
              (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.active = 1 AND u.role != 'AGENCY_ADMIN') AS active_users_count,
              (SELECT COUNT(*) FROM conversations cv WHERE cv.tenant_id = t.id AND cv.created_at >= ?) AS conversations_30d,
              (SELECT COUNT(*) FROM messages m WHERE m.tenant_id = t.id AND m.created_at >= ?) AS messages_30d,
              (SELECT COUNT(*) FROM messages m WHERE m.tenant_id = t.id AND substr(m.created_at, 1, 10) = ?) AS messages_today,
              (SELECT COALESCE(SUM(mf.size_bytes), 0) FROM media_files mf WHERE mf.tenant_id = t.id) AS storage_bytes,
              (SELECT COUNT(*) FROM tenant_channels tc WHERE tc.tenant_id = t.id AND tc.channel = 'WHATSAPP' AND tc.status = 'connected') AS wa_connected,
              (SELECT COUNT(*) FROM products p WHERE p.tenant_id = t.id AND p.active = 1) AS products_count,
              (SELECT COUNT(*) FROM sales_offers so WHERE so.tenant_id = t.id AND so.active = 1) AS offers_count,
              (SELECT COUNT(*) FROM deals d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL AND d.status = 'won') AS won_deals_count
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'trial' THEN 1 ELSE 2 END, t.created_at DESC`
    )
      .bind(since30d, since30d, todayUtc)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT currency, COALESCE(SUM(amount_cents), 0) AS total_cents, COUNT(*) AS payments_count
       FROM tenant_billing_payments
       WHERE substr(paid_at, 1, 7) = ?
       GROUP BY currency`
    )
      .bind(monthPrefix)
      .all<{ currency: string; total_cents: number; payments_count: number }>(),
    c.env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM messages) AS total_messages_all_time,
         (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL) AS total_contacts_all_time,
         (SELECT COUNT(*) FROM deals WHERE deleted_at IS NULL) AS total_deals_all_time,
         (SELECT COALESCE(SUM(size_bytes), 0) FROM media_files WHERE storage_backend = 'r2') AS total_r2_bytes,
         (SELECT COALESCE(SUM(size_bytes), 0) FROM media_files WHERE storage_backend = 'd1') AS total_d1_media_bytes`
    ).first<{
      total_messages_all_time: number;
      total_contacts_all_time: number;
      total_deals_all_time: number;
      total_r2_bytes: number;
      total_d1_media_bytes: number;
    }>(),
    loadPlanCatalog(c.env.DB),
  ]);

  const aiPlanSlugs = new Set(
    planCatalog.filter((p) => p.ai_suite_included).map((p) => p.slug)
  );

  const mrrByCurrency: Record<string, number> = {};
  const collectedByCurrency: Record<string, number> = {};
  for (const p of paymentsMonthRes.results) {
    collectedByCurrency[p.currency] = Number(p.total_cents ?? 0);
  }

  let activeTenants = 0;
  let trialTenants = 0;
  let suspendedTenants = 0;
  let pastDueTenants = 0;
  let expiringSoonCount = 0;
  let totalSeatsUsed = 0;
  let totalSeatsLimit = 0;
  let totalMessages30d = 0;
  let totalMessagesToday = 0;
  let totalConversations30d = 0;
  let totalAiCallsToday = 0;

  const tenants = tenantsRes.results.map((r) => {
    const status = String(r.status || 'active') as 'active' | 'trial' | 'suspended';
    const billingCycle = String(r.billing_cycle || 'monthly') as BillingCycle;
    const rawBillingStatus = String(r.billing_status || (status === 'trial' ? 'trial' : status === 'suspended' ? 'suspended' : 'current'));
    const priceCents = Number(r.monthly_price_cents ?? 0);
    const billingCurrency = String(r.billing_currency || 'PEN');
    const trialEndsAt = r.trial_ends_at ? String(r.trial_ends_at) : null;
    const nextBillingAt = r.next_billing_at ? String(r.next_billing_at) : null;
    const dueDate = status === 'trial' ? trialEndsAt : nextBillingAt;
    const daysUntilDue = computeDaysUntilIsoDate(dueDate);

    let effectiveBillingStatus = rawBillingStatus;
    if (status === 'suspended') {
      effectiveBillingStatus = 'suspended';
    } else if (daysUntilDue !== null && daysUntilDue < 0) {
      effectiveBillingStatus = 'past_due';
    }

    if (status === 'active') activeTenants++;
    else if (status === 'trial') trialTenants++;
    else suspendedTenants++;

    if (effectiveBillingStatus === 'past_due') pastDueTenants++;
    if (daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= 7 && status !== 'suspended') {
      expiringSoonCount++;
    }

    if (status === 'active' && priceCents > 0) {
      const mrrNormalized =
        billingCycle === 'annual'
          ? Math.round(priceCents / 12)
          : billingCycle === 'quarterly'
            ? Math.round(priceCents / 3)
            : priceCents;
      mrrByCurrency[billingCurrency] =
        (mrrByCurrency[billingCurrency] ?? 0) + mrrNormalized;
    }

    const activeUsers = Number(r.active_users_count ?? 0);
    const maxUsers = Number(r.max_users ?? 5);
    const convs30d = Number(r.conversations_30d ?? 0);
    const maxConvs = Number(r.max_monthly_conversations ?? 1500);
    const msgs30d = Number(r.messages_30d ?? 0);
    const msgsToday = Number(r.messages_today ?? 0);
    const storageBytes = Number(r.storage_bytes ?? 0);
    const storageMb = Math.round((storageBytes / (1024 * 1024)) * 10) / 10;
    const maxStorageMb = Number(r.max_storage_mb ?? 500);
    const aiLimit = Number(r.ai_daily_limit ?? 150);
    const aiUsedToday =
      String(r.ai_daily_usage_date ?? '') === todayUtc
        ? Number(r.ai_daily_usage_count ?? 0)
        : 0;

    totalSeatsUsed += activeUsers;
    totalSeatsLimit += maxUsers;
    totalMessages30d += msgs30d;
    totalMessagesToday += msgsToday;
    totalConversations30d += convs30d;
    totalAiCallsToday += aiUsedToday;

    // Porcentaje de onboarding (adaptado si es Solo EntonGrowth o Enton Suite)
    const isGrowthSolo =
      String(r.workspace_mode ?? 'suite') === 'standalone' &&
      String(r.standalone_addon_id ?? '') === 'addon_growth_profit';
    let onbScore = 0;
    let onbTotal = 5;
    if (isGrowthSolo) {
      onbTotal = 4;
      if (Number(r.meta_ads_connected ?? 0) > 0) onbScore++;
      if (Number(r.meta_capi_connected ?? 0) > 0) onbScore++;
      if (
        Number(r.products_count ?? 0) > 0 ||
        Number(r.growth_econ_count ?? 0) > 0
      ) {
        onbScore++;
      }
      if (Number(r.tax_configured ?? 0) === 1 || Boolean(r.logo_url)) onbScore++;
    } else {
      if (Number(r.tax_configured ?? 0) === 1 || Boolean(r.logo_url)) onbScore++;
      if (Number(r.wa_connected ?? 0) > 0) onbScore++;
      if (Number(r.products_count ?? 0) > 0 && Number(r.offers_count ?? 0) > 0) onbScore++;
      if (activeUsers >= 2) onbScore++;
      if (Number(r.won_deals_count ?? 0) > 0) onbScore++;
    }

    return {
      id: String(r.id),
      slug: String(r.slug),
      name: String(r.name),
      industry: String(r.industry ?? ''),
      currency: String(r.currency ?? 'PEN'),
      plan: resolveDisplayPlanName(
        String(r.plan ?? 'Pro'),
        r.plan_slug ? String(r.plan_slug) : null,
        planCatalog
      ),
      plan_slug: r.plan_slug ? String(r.plan_slug) : resolvePlanSlug(String(r.plan ?? 'Pro')),
      status,
      workspace_mode: String(r.workspace_mode ?? 'suite') as 'suite' | 'standalone',
      standalone_addon_id: r.standalone_addon_id ? String(r.standalone_addon_id) : null,
      logo_url: r.logo_url ? String(r.logo_url) : null,
      brand_primary: String(r.brand_primary ?? '#6366f1'),
      brand_secondary: String(r.brand_secondary ?? '#8b5cf6'),
      monthly_price_cents: priceCents,
      billing_currency: billingCurrency,
      billing_cycle: billingCycle,
      billing_status: effectiveBillingStatus,
      trial_ends_at: trialEndsAt,
      next_billing_at: nextBillingAt,
      last_paid_at: r.last_paid_at ? String(r.last_paid_at) : null,
      days_until_due: daysUntilDue,
      billing_contact_phone: r.billing_contact_phone
        ? String(r.billing_contact_phone)
        : null,
      billing_notes: String(r.billing_notes ?? ''),
      active_users_count: activeUsers,
      max_users: maxUsers,
      conversations_30d: convs30d,
      max_monthly_conversations: maxConvs,
      messages_30d: msgs30d,
      messages_today: msgsToday,
      storage_mb: storageMb,
      max_storage_mb: maxStorageMb,
      ai_used_today: aiUsedToday,
      ai_daily_limit: aiLimit,
      ai_suite_override: Number(r.ai_suite_override ?? 0) === 1,
      ai_suite_allowed:
        aiPlanSlugs.has(
          r.plan_slug
            ? normalizePlanSlug(String(r.plan_slug))
            : normalizePlanSlug(String(r.plan ?? 'Pro'))
        ) ||
        (planCatalog.length === 0 &&
          (normalizePlanSlug(String(r.plan_slug ?? r.plan ?? 'Pro')) === 'escala' ||
            normalizePlanSlug(String(r.plan_slug ?? r.plan ?? 'Pro')) === 'ascension')) ||
        Number(r.ai_suite_override ?? 0) === 1,
      ai_preseller_enabled: Number(r.ai_preseller_enabled ?? 0) === 1,
      media_retention_days: Number(r.media_retention_days ?? 180),
      wa_connected: Number(r.wa_connected ?? 0) > 0,
      onboarding_completed: onbScore,
      onboarding_total: onbTotal,
      onboarding_pct: Math.round((onbScore / onbTotal) * 100),
      created_at: String(r.created_at),
    };
  });

  // Semáforo de salud Cloudflare Plan Free ($0/mes)
  const totalR2Bytes = Number(globalUsageRow?.total_r2_bytes ?? 0);
  const totalR2Gb = Math.round((totalR2Bytes / (1024 * 1024 * 1024)) * 1000) / 1000;
  const r2FreePct = Math.min(100, Math.round((totalR2Gb / 10) * 1000) / 10);
  const estNeuronsToday = totalAiCallsToday * 14;
  const aiFreePct = Math.min(100, Math.round((estNeuronsToday / 10000) * 1000) / 10);
  const estD1WritesToday = Math.round(totalMessagesToday * 7);
  const d1FreeWritesPct = Math.min(
    100,
    Math.round((estD1WritesToday / 100000) * 1000) / 10
  );
  const totalMsgsAll = Number(globalUsageRow?.total_messages_all_time ?? 0);
  const estD1Mb = Math.round(
    ((totalMsgsAll * 1.4 +
      Number(globalUsageRow?.total_contacts_all_time ?? 0) * 1.2 +
      Number(globalUsageRow?.total_deals_all_time ?? 0) * 1.0) /
      1024 +
      Number(globalUsageRow?.total_d1_media_bytes ?? 0) / (1024 * 1024)) *
      10
  ) / 10;
  const d1FreeSizePct = Math.min(100, Math.round((estD1Mb / 500) * 1000) / 10);

  const maxFreePressure = Math.max(
    r2FreePct,
    aiFreePct,
    d1FreeWritesPct,
    d1FreeSizePct
  );
  const freeTierStatus: 'free_safe' | 'watch_free' | 'upgrade_recommended' =
    maxFreePressure >= 70
      ? 'upgrade_recommended'
      : maxFreePressure >= 45
        ? 'watch_free'
        : 'free_safe';

  const livePresets =
    planCatalog.length > 0 ? catalogToPresetsRecord(planCatalog) : SAAS_PLAN_PRESETS;

  return c.json({
    period_month: monthPrefix,
    plan_presets: livePresets,
    plan_catalog: planCatalog,
    summary: {
      total_tenants: tenants.length,
      active_tenants: activeTenants,
      trial_tenants: trialTenants,
      suspended_tenants: suspendedTenants,
      past_due_tenants: pastDueTenants,
      expiring_soon_count: expiringSoonCount,
      total_seats_used: totalSeatsUsed,
      total_seats_limit: totalSeatsLimit,
      mrr_by_currency: mrrByCurrency,
      collected_month_by_currency: collectedByCurrency,
    },
    cloudflare_health: {
      status: freeTierStatus,
      total_messages_30d: totalMessages30d,
      total_messages_today: totalMessagesToday,
      total_conversations_30d: totalConversations30d,
      r2_used_gb: totalR2Gb,
      r2_free_limit_gb: 10,
      r2_free_pct: r2FreePct,
      ai_calls_today: totalAiCallsToday,
      ai_est_neurons_today: estNeuronsToday,
      ai_free_limit_neurons: 10000,
      ai_free_pct: aiFreePct,
      d1_est_mb: estD1Mb,
      d1_free_limit_mb: 500,
      d1_free_size_pct: d1FreeSizePct,
      d1_est_writes_today: estD1WritesToday,
      d1_free_writes_limit: 100000,
      d1_free_writes_pct: d1FreeWritesPct,
      recommendation:
        freeTierStatus === 'upgrade_recommended'
          ? 'Te acercas a un tope del Plan Free (>70%). Activa Cloudflare Workers Paid ($5/mes) para subir D1 a 10 GB y 50M writes/mes.'
          : freeTierStatus === 'watch_free'
            ? 'Consumo moderado en Plan Free ($0/mes). Vigila retención R2 (90d) y cuota diaria de IA.'
            : 'Operando cómodamente dentro del Plan Free de Cloudflare ($0/mes) con amplio margen libre.',
    },
    tenants,
  });
});

agencyRoutes.patch('/tenants/:id/subscription', async (c) => {
  const tenantId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = patchTenantSubscriptionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de suscripción inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    `SELECT t.*, COALESCE(ts.ai_daily_limit, 150) AS ai_daily_limit,
            COALESCE(ts.ai_suite_override, 0) AS ai_suite_override,
            COALESCE(ts.media_retention_days, 180) AS media_retention_days
     FROM tenants t
     LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
     WHERE t.id = ?`
  )
    .bind(tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  const d = parsed.data;
  const nextPlan = d.plan ?? String(existing.plan || 'Pro');
  const preset = d.apply_plan_preset
    ? await loadPlanPresetFromDb(c.env.DB, nextPlan)
    : null;

  const nextBillingStatus =
    d.billing_status ?? String(existing.billing_status || 'current');
  const nextStatus =
    d.status ??
    (nextBillingStatus === 'suspended'
      ? 'suspended'
      : nextBillingStatus === 'trial'
        ? 'trial'
        : String(existing.status || 'active') === 'suspended' &&
            nextBillingStatus === 'current'
          ? 'active'
          : String(existing.status || 'active'));

  const nextPrice =
    d.monthly_price_cents !== undefined
      ? d.monthly_price_cents
      : preset
        ? preset.suggested_monthly_price_pen_cents
        : Number(existing.monthly_price_cents ?? 0);
  const nextBillingCurrency = (
    d.billing_currency ?? String(existing.billing_currency || 'PEN')
  ).toUpperCase();
  const nextBillingCycle = d.billing_cycle ?? String(existing.billing_cycle || 'monthly');
  const nextTrialEndsAt =
    d.trial_ends_at !== undefined
      ? d.trial_ends_at?.trim() || null
      : existing.trial_ends_at
        ? String(existing.trial_ends_at)
        : null;
  const nextBillingAt =
    d.next_billing_at !== undefined
      ? d.next_billing_at?.trim() || null
      : existing.next_billing_at
        ? String(existing.next_billing_at)
        : null;
  const nextPhone =
    d.billing_contact_phone !== undefined
      ? d.billing_contact_phone?.trim() || null
      : existing.billing_contact_phone
        ? String(existing.billing_contact_phone)
        : null;
  const nextNotes =
    d.billing_notes !== undefined
      ? d.billing_notes.trim()
      : String(existing.billing_notes ?? '');

  const nextMaxUsers =
    d.max_users !== undefined
      ? d.max_users
      : preset
        ? preset.max_users
        : Number(existing.max_users ?? 5);
  const nextMaxConvs =
    d.max_monthly_conversations !== undefined
      ? d.max_monthly_conversations
      : preset
        ? preset.max_monthly_conversations
        : Number(existing.max_monthly_conversations ?? 1500);
  const nextMaxStorageMb =
    d.max_storage_mb !== undefined
      ? d.max_storage_mb
      : preset
        ? preset.max_storage_mb
        : Number(existing.max_storage_mb ?? 500);
  const nextAiLimit =
    d.ai_daily_limit !== undefined
      ? d.ai_daily_limit
      : preset
        ? preset.ai_daily_limit
        : Number(existing.ai_daily_limit ?? 150);
  const nextRetentionDays =
    d.media_retention_days !== undefined
      ? d.media_retention_days
      : preset
        ? preset.media_retention_days
        : Number(existing.media_retention_days ?? 180);
  const nextAiSuiteOverride =
    d.ai_suite_override !== undefined
      ? d.ai_suite_override
        ? 1
        : 0
      : Number(existing.ai_suite_override ?? 0);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE tenants
       SET plan = ?, plan_slug = ?, status = ?, monthly_price_cents = ?, billing_currency = ?,
           billing_cycle = ?, billing_status = ?, trial_ends_at = ?, next_billing_at = ?,
           billing_contact_phone = ?, billing_notes = ?,
           max_users = ?, max_monthly_conversations = ?, max_storage_mb = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      toLegacyDbPlan(nextPlan),
      d.plan
        ? resolvePlanSlug(d.plan)
        : (existing.plan_slug ? String(existing.plan_slug) : resolvePlanSlug(nextPlan)),
      nextStatus,
      nextPrice,
      nextBillingCurrency,
      nextBillingCycle,
      nextBillingStatus,
      nextTrialEndsAt,
      nextBillingAt,
      nextPhone,
      nextNotes,
      nextMaxUsers,
      nextMaxConvs,
      nextMaxStorageMb,
      tenantId
    ),
    c.env.DB.prepare(
      `UPDATE tenant_settings
       SET ai_daily_limit = ?, media_retention_days = ?, ai_suite_override = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`
    ).bind(nextAiLimit, nextRetentionDays, nextAiSuiteOverride, tenantId),
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: c.get('user').userId,
    category: 'TENANT',
    event: 'TENANT_SUBSCRIPTION_UPDATED',
    message: `Agencia actualizó plan/límites SaaS de "${String(existing.name)}" (${nextPlan} · ${nextMaxUsers} usuarios · IA ${nextAiLimit}/día).`,
  });

  return c.json({
    ok: true,
    tenant_id: tenantId,
    plan: nextPlan,
    status: nextStatus,
    billing_status: nextBillingStatus,
    monthly_price_cents: nextPrice,
    max_users: nextMaxUsers,
    ai_daily_limit: nextAiLimit,
  });
});

agencyRoutes.get('/tenants/:id/billing-payments', async (c) => {
  const tenantId = c.req.param('id');
  const { results } = await c.env.DB.prepare(
    `SELECT bp.*, u.name AS recorded_by_name
     FROM tenant_billing_payments bp
     LEFT JOIN users u ON u.id = bp.recorded_by_user_id
     WHERE bp.tenant_id = ?
     ORDER BY bp.paid_at DESC
     LIMIT 50`
  )
    .bind(tenantId)
    .all();

  return c.json({ payments: results });
});

agencyRoutes.post('/tenants/:id/billing-payments', async (c) => {
  const tenantId = c.req.param('id');
  const actor = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = recordBillingPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Datos de pago inválidos.' },
      400
    );
  }

  const tenant = await c.env.DB.prepare(
    `SELECT id, name, status, billing_cycle, next_billing_at FROM tenants WHERE id = ?`
  )
    .bind(tenantId)
    .first<{
      id: string;
      name: string;
      status: string;
      billing_cycle: BillingCycle;
      next_billing_at: string | null;
    }>();

  if (!tenant) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  const d = parsed.data;
  const paymentId = createId('bpay');
  const paidNowSql = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const nextBillingAt = d.advance_next_billing
    ? advanceNextBillingDate(tenant.billing_cycle || 'monthly', tenant.next_billing_at)
    : tenant.next_billing_at;
  const nextStatus = d.reactivate_tenant ? 'active' : tenant.status;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO tenant_billing_payments (
         id, tenant_id, amount_cents, currency, payment_method, period_label,
         reference_code, notes, recorded_by_user_id, paid_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      paymentId,
      tenantId,
      d.amount_cents,
      d.currency.toUpperCase(),
      d.payment_method,
      d.period_label.trim(),
      d.reference_code?.trim() || null,
      d.notes.trim(),
      actor.userId,
      paidNowSql
    ),
    c.env.DB.prepare(
      `UPDATE tenants
       SET status = ?, billing_status = 'current', last_paid_at = ?,
           next_billing_at = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(nextStatus, paidNowSql, nextBillingAt, tenantId),
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId,
    actorUserId: actor.userId,
    category: 'TENANT',
    event: 'SAAS_PAYMENT_RECORDED',
    message: `Pago SaaS registrado para "${tenant.name}" (${d.currency.toUpperCase()} ${(d.amount_cents / 100).toFixed(2)} · ${d.period_label.trim()}).`,
  });

  return c.json(
    {
      ok: true,
      payment_id: paymentId,
      next_billing_at: nextBillingAt,
      status: nextStatus,
    },
    201
  );
});

/**
 * Genera un enlace temporal seguro (válido 1 hora, 1 solo uso) para que el usuario
 * restablezca su propia contraseña sin que la agencia conozca la nueva clave.
 */
agencyRoutes.post('/users/:id/reset-link', async (c) => {
  const userId = c.req.param('id');
  const actor = c.get('user');

  const target = await c.env.DB.prepare(
    `SELECT id, email, name, tenant_id, active FROM users WHERE id = ?`
  )
    .bind(userId)
    .first<{
      id: string;
      email: string;
      name: string;
      tenant_id: string | null;
      active: number;
    }>();

  if (!target) {
    return c.json({ error: 'Usuario no encontrado.' }, 404);
  }
  if (target.active !== 1) {
    return c.json(
      { error: 'No se puede generar recuperación para un usuario desactivado.' },
      400
    );
  }

  const rawToken = generateOpaqueRefreshToken();
  const tokenHash = await hashOpaqueToken(rawToken);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  await c.env.DB.prepare(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_by_user_id)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(createId('prt'), target.id, tokenHash, expiresAt, actor.userId)
    .run();

  const appBase = resolveAllowedAppOrigin({
    reqOrigin: c.req.header('Origin'),
    corsOrigins: c.env.CORS_ORIGINS,
    appEnv: c.env.APP_ENV,
  });
  const resetUrl = `${appBase}/reset-password?token=${encodeURIComponent(rawToken)}`;

  await recordAuditLog(c.env.DB, {
    tenantId: target.tenant_id,
    actorUserId: actor.userId,
    category: 'USER',
    event: 'PASSWORD_RESET_LINK_ISSUED',
    message: `${actor.name} generó un enlace de recuperación (1 h) para ${target.email}.`,
  });

  return c.json(
    {
      ok: true,
      user_email: target.email,
      expires_at: expiresAt,
      reset_url: resetUrl,
    },
    201
  );
});

// ============================================================================
// 9. CATÁLOGO EDITABLE DE PLANES SAAS (FUENTE ÚNICA CRM + PÁGINA WEB PÚBLICA)
// ============================================================================

const patchPlanCatalogSchema = z.object({
  name: z.string().min(2).max(40).optional(),
  currency: z.string().min(3).max(5).optional(),
  monthly_price_cents: z.number().int().min(0).max(100_000_000).optional(),
  setup_fee_cents: z.number().int().min(0).max(100_000_000).optional(),
  extra_user_price_cents: z.number().int().min(0).max(10_000_000).optional(),
  max_users: z.number().int().min(0).max(500).optional(),
  max_monthly_conversations: z.number().int().min(0).max(500_000).optional(),
  max_storage_mb: z.number().int().min(0).max(100_000).optional(),
  ai_daily_limit: z.number().int().min(0).max(10_000).optional(),
  media_retention_days: z.number().int().min(0).max(3650).optional(),
  default_trial_days: z.number().int().min(0).max(90).optional(),
  meta_ad_spend_limit_cents: z.number().int().min(0).max(500_000_000).optional(),
  ai_suite_included: z.boolean().optional(),
  is_featured: z.boolean().optional(),
  show_on_web: z.boolean().optional(),
  tax_note: z.string().min(1).max(40).optional(),
  objective: z.string().max(120).optional(),
  headline: z.string().max(260).optional(),
  target_audience: z.string().max(260).optional(),
  base_label: z.string().max(80).optional(),
  features: z.array(z.string().min(1).max(200)).max(20).optional(),
  apply_to_existing_tenants: z.boolean().optional().default(false),
});

agencyRoutes.get('/plans', async (c) => {
  const plans = await loadPlanCatalog(c.env.DB);
  return c.json({ plans });
});

agencyRoutes.patch('/plans/:slug', async (c) => {
  const actor = c.get('user');
  const slug = normalizePlanSlug(c.req.param('slug'));
  const body = await c.req.json().catch(() => null);
  const parsed = patchPlanCatalogSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos del plan inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const catalog = await loadPlanCatalog(c.env.DB);
  const existing = catalog.find((p) => p.slug === slug);
  if (!existing) {
    return c.json({ error: 'Plan no encontrado en el catálogo.' }, 404);
  }

  const d = parsed.data;
  const next = {
    name: d.name !== undefined ? d.name.trim() : existing.name,
    currency: (d.currency ?? existing.currency).toUpperCase(),
    monthly_price_cents: d.monthly_price_cents ?? existing.monthly_price_cents,
    setup_fee_cents: d.setup_fee_cents ?? existing.setup_fee_cents,
    extra_user_price_cents: d.extra_user_price_cents ?? existing.extra_user_price_cents,
    max_users: d.max_users ?? existing.max_users,
    max_monthly_conversations:
      d.max_monthly_conversations ?? existing.max_monthly_conversations,
    max_storage_mb: d.max_storage_mb ?? existing.max_storage_mb,
    ai_daily_limit: d.ai_daily_limit ?? existing.ai_daily_limit,
    media_retention_days: d.media_retention_days ?? existing.media_retention_days,
    default_trial_days: d.default_trial_days ?? existing.default_trial_days,
    meta_ad_spend_limit_cents:
      d.meta_ad_spend_limit_cents ?? existing.meta_ad_spend_limit_cents,
    ai_suite_included:
      d.ai_suite_included !== undefined
        ? d.ai_suite_included
        : existing.ai_suite_included,
    is_featured: d.is_featured !== undefined ? d.is_featured : existing.is_featured,
    show_on_web: d.show_on_web !== undefined ? d.show_on_web : existing.show_on_web,
    tax_note: d.tax_note !== undefined ? d.tax_note.trim() : existing.tax_note,
    objective: d.objective !== undefined ? d.objective.trim() : existing.objective,
    headline: d.headline !== undefined ? d.headline.trim() : existing.headline,
    target_audience:
      d.target_audience !== undefined
        ? d.target_audience.trim()
        : existing.target_audience,
    base_label:
      d.base_label !== undefined ? d.base_label.trim() : existing.base_label,
    features: d.features !== undefined ? d.features.map((f) => f.trim()).filter(Boolean) : existing.features,
  };

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE saas_plan_catalog
       SET name = ?, currency = ?, monthly_price_cents = ?, setup_fee_cents = ?,
           extra_user_price_cents = ?, max_users = ?, max_monthly_conversations = ?,
           max_storage_mb = ?, ai_daily_limit = ?, media_retention_days = ?,
           default_trial_days = ?, meta_ad_spend_limit_cents = ?,
           ai_suite_included = ?, is_featured = ?, show_on_web = ?,
           tax_note = ?, objective = ?, headline = ?, target_audience = ?,
           base_label = ?, features_json = ?, updated_at = datetime('now')
       WHERE slug = ?`
    ).bind(
      next.name,
      next.currency,
      next.monthly_price_cents,
      next.setup_fee_cents,
      next.extra_user_price_cents,
      next.max_users,
      next.max_monthly_conversations,
      next.max_storage_mb,
      next.ai_daily_limit,
      next.media_retention_days,
      next.default_trial_days,
      next.meta_ad_spend_limit_cents,
      next.ai_suite_included ? 1 : 0,
      next.is_featured ? 1 : 0,
      next.show_on_web ? 1 : 0,
      next.tax_note,
      next.objective,
      next.headline,
      next.target_audience,
      next.base_label,
      JSON.stringify(next.features),
      slug
    ),
  ];

  // Si se marcó como destacado, desmarcar los demás para mantener 1 solo plan estrella
  if (d.is_featured === true) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE saas_plan_catalog SET is_featured = 0 WHERE slug != ?`
      ).bind(slug)
    );
  }

  let updatedTenantsCount = 0;
  if (d.apply_to_existing_tenants) {
    const matchRes = await c.env.DB.prepare(
      `SELECT id FROM tenants WHERE lower(COALESCE(plan_slug, '')) = ? OR lower(plan) = lower(?) OR lower(plan) = lower(?)`
    )
      .bind(slug, existing.name, next.name)
      .all<{ id: string }>();

    updatedTenantsCount = matchRes.results.length;
    for (const t of matchRes.results) {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE tenants
           SET plan = ?, plan_slug = ?, monthly_price_cents = ?, billing_currency = ?,
               max_users = ?, max_monthly_conversations = ?, max_storage_mb = ?
           WHERE id = ?`
        ).bind(
          toLegacyDbPlan(slug),
          slug,
          next.monthly_price_cents,
          next.currency,
          next.max_users,
          next.max_monthly_conversations,
          next.max_storage_mb,
          t.id
        ),
        c.env.DB.prepare(
          `UPDATE tenant_settings
           SET ai_daily_limit = ?, media_retention_days = ?, updated_at = datetime('now')
           WHERE tenant_id = ?`
        ).bind(next.ai_daily_limit, next.media_retention_days, t.id)
      );
    }
  }

  await c.env.DB.batch(stmts);

  await recordAuditLog(c.env.DB, {
    tenantId: null,
    actorUserId: actor.userId,
    category: 'TENANT',
    event: 'SAAS_PLAN_CATALOG_UPDATED',
    message: `${actor.name} actualizó el plan "${next.name}" (${next.currency} ${(next.monthly_price_cents / 100).toFixed(0)} · ${next.tax_note})${updatedTenantsCount > 0 ? ` y lo aplicó a ${updatedTenantsCount} empresa(s)` : ''}.`,
  });

  const updatedCatalog = await loadPlanCatalog(c.env.DB);
  const updatedPlan = updatedCatalog.find((p) => p.slug === slug);
  return c.json({
    ok: true,
    plan: updatedPlan,
    plans: updatedCatalog,
    updated_tenants_count: updatedTenantsCount,
  });
});
