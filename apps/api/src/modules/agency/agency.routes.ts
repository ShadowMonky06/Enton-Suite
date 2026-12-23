import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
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
  plan: z.enum(['Prueba', 'Pro', 'Escala']).default('Pro'),
  business_model: businessModelEnum.default('B2C'),
  enabled_modules: z.array(moduleEnum).min(1).optional(),
  logo_url: z.string().nullable().optional(),
  brand_primary: z.string().default('#6366f1'),
  brand_secondary: z.string().default('#8b5cf6'),
  login_motion: loginMotionEnum.default('diagonal-beams'),
  tagline: z.string().default('Gestión comercial y seguimiento de clientes'),
  email_domain: z.string().nullable().optional(),
  template_id: z.string().nullable().optional(),
});

const patchTenantSchema = z.object({
  name: z.string().min(2).optional(),
  industry: z.string().min(2).optional(),
  currency: z.string().min(3).max(5).optional(),
  status: z.enum(['active', 'trial', 'suspended']).optional(),
  plan: z.enum(['Prueba', 'Pro', 'Escala']).optional(),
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
});

const patchUserSchema = z.object({
  name: z.string().min(2).optional(),
  role: z.enum(['CLIENT_OWNER', 'CLIENT_MEMBER']).optional(),
  role_label: z.string().optional(),
  tenant_id: z.string().min(1).optional(),
  active: z.boolean().optional(),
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

  const status = d.plan === 'Prueba' ? 'trial' : 'active';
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
  const resolvedModules =
    d.enabled_modules ??
    (templateRow
      ? (JSON.parse(String(templateRow.enabled_modules_json)) as CrmModuleId[])
      : (defaultModulesForBusinessModel(resolvedBusinessModel) as CrmModuleId[]));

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

  const tenantInsert = c.env.DB.prepare(
    `INSERT INTO tenants
       (id, slug, name, industry, currency, timezone, plan, status, business_model, enabled_modules,
        logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    slug,
    d.name.trim(),
    d.industry.trim(),
    d.currency.toUpperCase(),
    d.timezone,
    d.plan,
    status,
    resolvedBusinessModel,
    JSON.stringify(resolvedModules),
    d.logo_url ?? null,
    d.brand_primary,
    d.brand_secondary,
    d.login_motion,
    d.tagline.trim(),
    normalizedEmailDomain
  );

  const phase2Stmts = buildTenantPhase2DefaultsStatements(c.env.DB, id);
  const templateExtraStmts: D1PreparedStatement[] = [];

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
    // Backfill default commercial addons matching resolvedModules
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
      business_model: d.business_model,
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
    `SELECT id, name, industry, currency, status, plan, business_model, enabled_modules,
            logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain
     FROM tenants WHERE id = ?`
  )
    .bind(tenantId)
    .first<Record<string, unknown>>();

  if (!existing) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }

  const d = parsed.data;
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
       SET name = ?, industry = ?, currency = ?, status = ?, plan = ?, business_model = ?,
           enabled_modules = ?, logo_url = ?, brand_primary = ?, brand_secondary = ?,
           login_motion = ?, tagline = ?, email_domain = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      d.name?.trim() ?? existing.name,
      d.industry?.trim() ?? existing.industry,
      d.currency?.toUpperCase() ?? existing.currency,
      d.status ?? existing.status,
      d.plan ?? existing.plan,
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
    `SELECT u.id, u.email, u.name, u.role, u.role_label, u.tenant_id, u.active, u.allowed_modules, u.created_at,
            t.name AS tenant_name
     FROM users u
     LEFT JOIN tenants t ON t.id = u.tenant_id
     WHERE u.role != 'AGENCY_ADMIN'
     ORDER BY u.created_at DESC`
  ).all<Record<string, unknown>>();

  const users = results.map((u) => ({
    ...u,
    active: u.active === 1,
    allowed_modules: JSON.parse(String(u.allowed_modules ?? '[]')),
  }));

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

  await c.env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  )
    .bind(
      id,
      emailNorm,
      passwordHash,
      d.name.trim(),
      d.role,
      d.role_label.trim(),
      d.tenant_id,
      tenant.enabled_modules
    )
    .run();

  await recordAuditLog(c.env.DB, {
    tenantId: d.tenant_id,
    actorUserId: c.get('user').userId,
    category: 'USER',
    event: 'USER_CREATED',
    message: `Usuario ${d.name.trim()} (${emailNorm}) asignado a ${tenant.name}.`,
  });

  return c.json({ id, tenant_id: d.tenant_id }, 201);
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
    `SELECT id, name, role, role_label, tenant_id, active, allowed_modules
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

  const nextActive =
    typeof d.active === 'boolean' ? (d.active ? 1 : 0) : Number(existing.active);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE users
       SET name = ?, role = ?, role_label = ?, tenant_id = ?, active = ?, allowed_modules = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      d.name?.trim() ?? existing.name,
      d.role ?? existing.role,
      d.role_label?.trim() ?? existing.role_label,
      nextTenantId,
      nextActive,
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
    message: `Permisos o estado de ${String(d.name ?? existing.name)} actualizados.`,
    payload: { changes: Object.keys(d) },
  });

  return c.json({ ok: true, id: userId });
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
