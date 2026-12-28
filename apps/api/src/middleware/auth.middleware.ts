import { createMiddleware } from 'hono/factory';
import { AuthConfigError, verifyAccessToken } from '../lib/auth';
import { apiLogger } from '../lib/logger';
import {
  AddonId,
  ALL_ADDON_IDS,
  ALL_CRM_MODULES,
  ALL_EXTENSION_IDS,
  AppEnv,
  CrmModuleId,
  ExtensionId,
  WorkspaceMode,
} from '../types/env';

function parseTenantModules(raw: string | null | undefined): CrmModuleId[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((m): m is CrmModuleId =>
        ALL_CRM_MODULES.includes(m as CrmModuleId)
      );
    }
  } catch {
    // fallback below
  }
  return ['dashboard', 'inbox', 'contacts', 'pipeline', 'tasks', 'settings'];
}

function filterAddonIds(rows: Array<{ addon_id: string }>): AddonId[] {
  return rows
    .map((r) => r.addon_id)
    .filter((id): id is AddonId => ALL_ADDON_IDS.includes(id as AddonId));
}

function filterExtensionIds(
  rows: Array<{ extension_id: string }>
): ExtensionId[] {
  return rows
    .map((r) => r.extension_id)
    .filter((id): id is ExtensionId =>
      ALL_EXTENSION_IDS.includes(id as ExtensionId)
    );
}

/**
 * Valida Bearer JWT y adjunta `user` al contexto de Hono.
 * Fail-closed: si falta JWT_SECRET devuelve 500 de configuración.
 */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    apiLogger.warn('AUTH', 'MISSING_BEARER_TOKEN', { path: c.req.path });
    return c.json({ error: 'Sesión requerida (Bearer token faltante).' }, 401);
  }

  const token = authHeader.slice(7).trim();
  try {
    const user = await verifyAccessToken(token, c.env.JWT_SECRET);
    if (!user) {
      apiLogger.warn('AUTH', 'INVALID_OR_EXPIRED_TOKEN', { path: c.req.path });
      return c.json({ error: 'Token inválido o expirado.' }, 401);
    }

    // Verificar en D1 que la cuenta siga activa y no haya vencido su período de prueba
    const liveUser = await c.env.DB.prepare(
      `SELECT active, account_status, trial_ends_at, role, tenant_id
       FROM users
       WHERE id = ?`
    )
      .bind(user.userId)
      .first<{
        active: number;
        account_status: string | null;
        trial_ends_at: string | null;
        role: string;
        tenant_id: string | null;
      }>();

    const liveStatus =
      liveUser?.account_status === 'trial' || liveUser?.account_status === 'inactive'
        ? liveUser.account_status
        : liveUser?.active === 1
          ? 'active'
          : 'inactive';
    const trialExpired =
      liveStatus === 'trial' &&
      Boolean(liveUser?.trial_ends_at) &&
      /^\d{4}-\d{2}-\d{2}/.test(String(liveUser?.trial_ends_at)) &&
      new Date().toISOString().slice(0, 10) >
        String(liveUser?.trial_ends_at).slice(0, 10);

    if (!liveUser || liveUser.active !== 1 || liveStatus === 'inactive' || trialExpired) {
      apiLogger.warn('AUTH', 'REVOKED_OR_INACTIVE_USER_BLOCKED', {
        user_id: user.userId,
        path: c.req.path,
      });
      return c.json(
        {
          error: trialExpired
            ? 'El período de prueba de tu usuario venció.'
            : 'Tu usuario está inactivo o fue deshabilitado.',
        },
        403
      );
    }

    c.set('user', {
      ...user,
      role: liveUser.role as typeof user.role,
      tenantId: liveUser.tenant_id,
    });
    await next();
  } catch (err) {
    if (err instanceof AuthConfigError) {
      apiLogger.error('AUTH', 'JWT_SECRET_MISCONFIGURED', {
        message: err.message,
      });
      return c.json(
        { error: 'Servicio de autenticación no configurado correctamente.' },
        500
      );
    }
    throw err;
  }
});

/**
 * Acceso exclusivo para la Vista de Agencia (AGENCY_ADMIN).
 */
export const requireAgencyAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (user.role !== 'AGENCY_ADMIN') {
    apiLogger.warn('AGENCY', 'FORBIDDEN_NON_AGENCY_ACCESS', {
      user_id: user.userId,
      role: user.role,
      path: c.req.path,
    });
    return c.json(
      { error: 'Acceso exclusivo para administradores de agencia.' },
      403
    );
  }
  await next();
});

/**
 * Permite acciones administrativas dentro del tenant (CLIENT_OWNER o AGENCY_ADMIN).
 */
export const requireOwnerOrAgency = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (user.role !== 'AGENCY_ADMIN' && user.role !== 'CLIENT_OWNER') {
    return c.json(
      { error: 'Se requiere rol de propietario o administrador de agencia.' },
      403
    );
  }
  await next();
});

/**
 * Garantiza aislamiento estricto Multi-Tenant en Cloudflare D1,
 * carga los módulos y Add-Ons habilitados por la Agencia y las reglas anti-fuga del tenant.
 */
export const requireTenantContext = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  const requestedHeaderTenant = c.req.header('X-Tenant-Id')?.trim();

  if (user.role === 'AGENCY_ADMIN') {
    if (!requestedHeaderTenant) {
      return c.json(
        {
          error:
            'Header X-Tenant-Id requerido cuando la agencia consulta datos de una empresa.',
        },
        400
      );
    }

    const batchRes = await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT t.id, t.enabled_modules,
                COALESCE(ts.restrict_reps_to_own_records, 0) AS restrict_reps,
                COALESCE(ts.allow_member_csv_export, 0) AS allow_csv,
                COALESCE(ts.workspace_mode, 'suite') AS workspace_mode,
                ts.standalone_addon_id
         FROM tenants t
         LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
         WHERE t.id = ?`
      ).bind(requestedHeaderTenant),
      c.env.DB.prepare(
        `SELECT addon_id FROM tenant_addons WHERE tenant_id = ? AND status IN ('active', 'trial')`
      ).bind(requestedHeaderTenant),
      c.env.DB.prepare(
        `SELECT extension_id FROM tenant_extensions WHERE tenant_id = ? AND status IN ('active', 'trial')`
      ).bind(requestedHeaderTenant),
    ]);
    const tenantRow = (batchRes[0]?.results?.[0] ?? null) as {
      id: string;
      enabled_modules: string;
      restrict_reps: number;
      allow_csv: number;
      workspace_mode: WorkspaceMode;
      standalone_addon_id: AddonId | null;
    } | null;
    const activeAddons = filterAddonIds(
      (batchRes[1]?.results ?? []) as Array<{ addon_id: string }>
    );
    const activeExtensions = filterExtensionIds(
      (batchRes[2]?.results ?? []) as Array<{ extension_id: string }>
    );

    if (!tenantRow) {
      return c.json({ error: 'Empresa cliente no encontrada.' }, 404);
    }

    c.set('tenantId', requestedHeaderTenant);
    c.set('tenantEnabledModules', parseTenantModules(tenantRow.enabled_modules));
    c.set('tenantActiveAddons', activeAddons);
    c.set('tenantActiveExtensions', activeExtensions);
    c.set('workspaceMode', tenantRow.workspace_mode || 'suite');
    c.set('standaloneAddonId', tenantRow.standalone_addon_id ?? null);
    c.set('repRestricted', false);
    c.set('allowMemberCsvExport', true);
    await next();
    return;
  }

  if (!user.tenantId) {
    return c.json({ error: 'El usuario no tiene una empresa asignada.' }, 403);
  }

  if (requestedHeaderTenant && requestedHeaderTenant !== user.tenantId) {
    apiLogger.warn('TENANT', 'CROSS_TENANT_ACCESS_BLOCKED', {
      user_id: user.userId,
      assigned_tenant: user.tenantId,
      attempted_tenant: requestedHeaderTenant,
    });
    return c.json({ error: 'Acceso denegado a datos de otra empresa.' }, 403);
  }

  const batchRes = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT t.id, t.status, t.enabled_modules,
              COALESCE(ts.restrict_reps_to_own_records, 0) AS restrict_reps,
              COALESCE(ts.allow_member_csv_export, 0) AS allow_csv,
              COALESCE(ts.workspace_mode, 'suite') AS workspace_mode,
              ts.standalone_addon_id
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE t.id = ?`
    ).bind(user.tenantId),
    c.env.DB.prepare(
      `SELECT addon_id FROM tenant_addons WHERE tenant_id = ? AND status IN ('active', 'trial')`
    ).bind(user.tenantId),
    c.env.DB.prepare(
      `SELECT extension_id FROM tenant_extensions WHERE tenant_id = ? AND status IN ('active', 'trial')`
    ).bind(user.tenantId),
  ]);
  const tenantRow = (batchRes[0]?.results?.[0] ?? null) as {
    id: string;
    status: string;
    enabled_modules: string;
    restrict_reps: number;
    allow_csv: number;
    workspace_mode: WorkspaceMode;
    standalone_addon_id: AddonId | null;
  } | null;
  const activeAddons = filterAddonIds(
    (batchRes[1]?.results ?? []) as Array<{ addon_id: string }>
  );
  const activeExtensions = filterExtensionIds(
    (batchRes[2]?.results ?? []) as Array<{ extension_id: string }>
  );

  if (!tenantRow) {
    return c.json({ error: 'Empresa asignada no existe.' }, 403);
  }
  if (tenantRow.status === 'suspended') {
    return c.json(
      {
        error:
          'La cuenta de tu empresa está temporalmente suspendida por suscripción o administración. Contacta a tu agencia para reactivarla.',
        code: 'TENANT_SUSPENDED',
      },
      403
    );
  }

  const isRep = user.role === 'CLIENT_MEMBER';
  c.set('tenantId', user.tenantId);
  c.set('tenantEnabledModules', parseTenantModules(tenantRow.enabled_modules));
  c.set('tenantActiveAddons', activeAddons);
  c.set('tenantActiveExtensions', activeExtensions);
  c.set('workspaceMode', tenantRow.workspace_mode || 'suite');
  c.set('standaloneAddonId', tenantRow.standalone_addon_id ?? null);
  c.set('repRestricted', isRep && Number(tenantRow.restrict_reps ?? 0) === 1);
  c.set(
    'allowMemberCsvExport',
    !isRep || Number(tenantRow.allow_csv ?? 0) === 1
  );
  await next();
});

/**
 * Bloquea el acceso a rutas de un módulo cuando el Admin de Agencia
 * lo ha desactivado para la empresa cliente (403 MODULE_DISABLED).
 */
export function requireModule(moduleId: CrmModuleId) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    const enabled = c.get('tenantEnabledModules') ?? [];
    if (user.role !== 'AGENCY_ADMIN' && !enabled.includes(moduleId)) {
      apiLogger.warn('MODULES', 'MODULE_DISABLED_BLOCKED', {
        tenant_id: c.get('tenantId'),
        user_id: user.userId,
        module: moduleId,
      });
      return c.json(
        {
          error: `El módulo "${moduleId}" no está habilitado para esta empresa.`,
          code: 'MODULE_DISABLED',
          module: moduleId,
        },
        403
      );
    }
    await next();
  });
}

/**
 * Bloquea el acceso a un Add-On específico cuando no está en estado 'active' o 'trial'.
 */
export function requireAddon(addonId: AddonId) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    const activeAddons = c.get('tenantActiveAddons') ?? [];
    if (user.role !== 'AGENCY_ADMIN' && !activeAddons.includes(addonId)) {
      apiLogger.warn('ADDONS', 'ADDON_DISABLED_BLOCKED', {
        tenant_id: c.get('tenantId'),
        user_id: user.userId,
        addon: addonId,
      });
      return c.json(
        {
          error: `El Add-On "${addonId}" no está activo para esta empresa.`,
          code: 'ADDON_DISABLED',
          addon: addonId,
        },
        403
      );
    }
    await next();
  });
}

/**
 * Bloquea el acceso a una Extensión específica cuando no está activa para el tenant.
 */
export function requireExtension(extensionId: ExtensionId) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    const activeExts = c.get('tenantActiveExtensions') ?? [];
    if (user.role !== 'AGENCY_ADMIN' && !activeExts.includes(extensionId)) {
      apiLogger.warn('EXTENSIONS', 'EXTENSION_DISABLED_BLOCKED', {
        tenant_id: c.get('tenantId'),
        user_id: user.userId,
        extension: extensionId,
      });
      return c.json(
        {
          error: `La extensión "${extensionId}" no está activa para esta empresa. Puedes solicitar su evaluación desde el Catálogo de Extensiones.`,
          code: 'EXTENSION_DISABLED',
          extension: extensionId,
        },
        403
      );
    }
    await next();
  });
}

/**
 * Permite acceso si el tenant tiene activo el Add-On independiente OR la Extensión completa.
 * Ejemplo: Rentabilidad funciona con `addon_profitability` SIN requerir `ext_entongrowth`.
 */
export function requireAddonOrExtension(
  addonId: AddonId,
  extensionId: ExtensionId
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    const activeAddons = c.get('tenantActiveAddons') ?? [];
    const activeExts = c.get('tenantActiveExtensions') ?? [];
    if (
      user.role !== 'AGENCY_ADMIN' &&
      !activeAddons.includes(addonId) &&
      !activeExts.includes(extensionId)
    ) {
      return c.json(
        {
          error: `Se requiere el Add-On "${addonId}" o la extensión "${extensionId}".`,
          code: 'ADDON_DISABLED',
          addon: addonId,
        },
        403
      );
    }
    await next();
  });
}
