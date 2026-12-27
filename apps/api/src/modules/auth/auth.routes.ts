import { Hono } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AuthConfigError,
  generateOpaqueRefreshToken,
  hashOpaqueToken,
  refreshTokenExpiryIso,
  signAccessToken,
} from '../../lib/auth';
import { decryptSecret, resolveSecretKeyMaterial } from '../../lib/crypto';
import { createId } from '../../lib/ids';
import { apiLogger } from '../../lib/logger';
import { hashPassword, verifyPassword } from '../../lib/password';
import {
  clearRateLimit,
  getClientIp,
  isRateLimited,
  recordRateLimitAttempt,
  resolveAllowedAppOrigin,
} from '../../lib/rate-limit';
import { requireAuth } from '../../middleware/auth.middleware';
import { ALL_CRM_MODULES, AppEnv, CrmModuleId, UserRole } from '../../types/env';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refresh_token: z.string().min(16),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1, 'Ingresa tu contraseña actual.'),
  new_password: z
    .string()
    .min(10, 'La nueva contraseña debe tener al menos 10 caracteres.')
    .max(128, 'La nueva contraseña no puede superar 128 caracteres.')
    .refine(
      (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
      'La nueva contraseña debe incluir al menos una letra y un número.'
    ),
});

const logoutAllSchema = z.object({
  keep_current_session: z.boolean().optional().default(true),
});

const forgotPasswordSchema = z.object({
  email: z.string().email('Ingresa un correo válido.'),
});

const resetPasswordConfirmSchema = z.object({
  token: z.string().min(16, 'Enlace de recuperación inválido.'),
  new_password: z
    .string()
    .min(10, 'La nueva contraseña debe tener al menos 10 caracteres.')
    .max(128, 'La nueva contraseña no puede superar 128 caracteres.')
    .refine(
      (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
      'La nueva contraseña debe incluir al menos una letra y un número.'
    ),
});

interface UserDbRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: UserRole;
  role_label: string;
  tenant_id: string | null;
  active: number;
  account_status?: string | null;
  trial_ends_at?: string | null;
  allowed_modules: string;
}

interface TenantBrandRow {
  id: string;
  slug: string;
  name: string;
  industry: string;
  currency: string;
  timezone: string;
  plan: string;
  status: string;
  business_model: 'B2C' | 'B2B' | 'HYBRID';
  logo_url: string | null;
  brand_primary: string;
  brand_secondary: string;
  login_motion: string;
  tagline: string;
  email_domain: string | null;
  enabled_modules: string;
  workspace_mode?: 'suite' | 'standalone';
  standalone_addon_id?: string | null;
  billing_status?: string;
  next_billing_at?: string | null;
}

function parseModules(raw: string): CrmModuleId[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((m): m is CrmModuleId =>
        ALL_CRM_MODULES.includes(m as CrmModuleId)
      );
    }
  } catch {
    // ignore malformed json
  }
  return ['dashboard', 'companies', 'contacts', 'pipeline', 'tasks'];
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'Datos de acceso inválidos.', details: parsed.error.flatten() },
      400
    );
  }

  const clientIp = getClientIp(c.req);
  const emailNorm = parsed.data.email.trim().toLowerCase();
  const ipKey = `login:ip:${clientIp}`;
  const acctKey = `login:acct:${emailNorm}`;

  const [ipCheck, acctCheck] = await Promise.all([
    isRateLimited(c.env.DB, ipKey),
    isRateLimited(c.env.DB, acctKey),
  ]);
  if (ipCheck.blocked || acctCheck.blocked) {
    const retryAfter = Math.max(ipCheck.retryAfterSec, acctCheck.retryAfterSec);
    c.header('Retry-After', String(retryAfter));
    apiLogger.warn('AUTH', 'LOGIN_RATE_LIMITED', {
      ip: clientIp,
      email: emailNorm,
      retry_after: retryAfter,
    });
    return c.json(
      {
        error:
          'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentar.',
        retry_after_seconds: retryAfter,
      },
      429
    );
  }

  const user = await c.env.DB.prepare(
    `SELECT id, email, password_hash, name, role, role_label, tenant_id, active,
            account_status, trial_ends_at, allowed_modules
     FROM users
     WHERE lower(email) = lower(?)`
  )
    .bind(parsed.data.email.trim())
    .first<UserDbRow>();

  if (!user) {
    await Promise.all([
      recordRateLimitAttempt({
        db: c.env.DB,
        key: ipKey,
        maxAttempts: 20,
        windowSeconds: 900,
        blockSeconds: 900,
      }),
      recordRateLimitAttempt({
        db: c.env.DB,
        key: acctKey,
        maxAttempts: 8,
        windowSeconds: 900,
        blockSeconds: 900,
      }),
    ]);
    apiLogger.warn('AUTH', 'LOGIN_USER_NOT_FOUND', {
      email: emailNorm,
    });
    return c.json({ error: 'Correo o contraseña incorrectos.' }, 401);
  }

  const userAccountStatus =
    user.account_status === 'trial' || user.account_status === 'inactive'
      ? user.account_status
      : user.active === 1
        ? 'active'
        : 'inactive';

  if (user.active !== 1 || userAccountStatus === 'inactive') {
    apiLogger.warn('AUTH', 'LOGIN_USER_INACTIVE', { user_id: user.id });
    return c.json(
      { error: 'Tu usuario está inactivo por el administrador.' },
      403
    );
  }

  if (
    userAccountStatus === 'trial' &&
    user.trial_ends_at &&
    /^\d{4}-\d{2}-\d{2}/.test(user.trial_ends_at)
  ) {
    const todayIso = new Date().toISOString().slice(0, 10);
    if (todayIso > user.trial_ends_at.slice(0, 10)) {
      apiLogger.warn('AUTH', 'LOGIN_USER_TRIAL_EXPIRED', {
        user_id: user.id,
        trial_ends_at: user.trial_ends_at,
      });
      return c.json(
        {
          error:
            'El período de prueba de tu usuario venció. Contacta a tu agencia para activarlo.',
          code: 'USER_TRIAL_EXPIRED',
        },
        403
      );
    }
  }

  let tenant: TenantBrandRow | null = null;
  if (user.tenant_id) {
    tenant = await c.env.DB.prepare(
      `SELECT t.id, t.slug, t.name, t.industry, t.currency, t.timezone, t.plan, t.status, t.business_model,
              t.logo_url, t.brand_primary, t.brand_secondary, t.login_motion, t.tagline, t.email_domain, t.enabled_modules,
              t.billing_status, t.next_billing_at,
              COALESCE(ts.workspace_mode, 'suite') AS workspace_mode,
              ts.standalone_addon_id
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE t.id = ?`
    )
      .bind(user.tenant_id)
      .first<
        TenantBrandRow & {
          billing_status?: string;
          next_billing_at?: string | null;
        }
      >();

    if (tenant?.status === 'suspended') {
      return c.json(
        {
          error:
            'La cuenta de tu empresa está temporalmente suspendida. Contacta a tu agencia para reactivar el acceso.',
          code: 'TENANT_SUSPENDED',
          tenant_name: tenant.name,
          billing_status: tenant.billing_status ?? 'suspended',
          next_billing_at: tenant.next_billing_at ?? null,
        },
        403
      );
    }
  }

  const valid = await verifyPassword(parsed.data.password, user.password_hash);
  if (!valid) {
    await Promise.all([
      recordRateLimitAttempt({
        db: c.env.DB,
        key: ipKey,
        maxAttempts: 20,
        windowSeconds: 900,
        blockSeconds: 900,
      }),
      recordRateLimitAttempt({
        db: c.env.DB,
        key: acctKey,
        maxAttempts: 8,
        windowSeconds: 900,
        blockSeconds: 900,
      }),
    ]);
    apiLogger.warn('AUTH', 'LOGIN_INVALID_PASSWORD', { user_id: user.id });
    return c.json({ error: 'Correo o contraseña incorrectos.' }, 401);
  }

  await clearRateLimit(c.env.DB, acctKey);

  const authPayload = {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    roleLabel: user.role_label,
    tenantId: user.tenant_id,
    allowedModules: parseModules(user.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await hashOpaqueToken(refreshToken);

    await c.env.DB.prepare(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind(createId('rt'), user.id, refreshHash, refreshTokenExpiryIso())
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId: user.tenant_id,
      actorUserId: user.id,
      category: 'AUTH',
      event: 'LOGIN_SUCCESS',
      message: `${user.name} inició sesión en Enton CRM.`,
    });

    apiLogger.info('AUTH', 'LOGIN_SUCCESS', {
      user_id: user.id,
      role: user.role,
      tenant_id: user.tenant_id,
    });

    return c.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: authPayload.userId,
        email: authPayload.email,
        name: authPayload.name,
        role: authPayload.role,
        role_label: authPayload.roleLabel,
        tenant_id: authPayload.tenantId,
        account_status: userAccountStatus,
        trial_ends_at: user.trial_ends_at ?? null,
        allowed_modules: authPayload.allowedModules,
      },
      tenant: tenant
        ? {
            ...tenant,
            enabled_modules: parseModules(tenant.enabled_modules),
          }
        : null,
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      apiLogger.error('AUTH', 'JWT_SECRET_MISCONFIGURED', {
        message: err.message,
      });
      return c.json(
        { error: 'Servicio de autenticación no configurado (JWT_SECRET).' },
        500
      );
    }
    throw err;
  }
});

authRoutes.post('/refresh', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = refreshSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Refresh token inválido.' }, 400);
  }

  const incomingHash = await hashOpaqueToken(parsed.data.refresh_token);
  const tokenRow = await c.env.DB.prepare(
    `SELECT rt.id AS token_id, rt.user_id, rt.expires_at, rt.revoked_at,
            u.email, u.name, u.role, u.role_label, u.tenant_id, u.active,
            u.account_status, u.trial_ends_at, u.allowed_modules
     FROM refresh_tokens rt
     JOIN users u ON u.id = rt.user_id
     WHERE rt.token_hash = ?`
  )
    .bind(incomingHash)
    .first<{
      token_id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
      email: string;
      name: string;
      role: UserRole;
      role_label: string;
      tenant_id: string | null;
      active: number;
      account_status?: string | null;
      trial_ends_at?: string | null;
      allowed_modules: string;
    }>();

  if (!tokenRow || tokenRow.revoked_at) {
    return c.json({ error: 'Sesión expirada o revocada.' }, 401);
  }

  if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
    return c.json({ error: 'Refresh token expirado.' }, 401);
  }

  const refreshAccountStatus =
    tokenRow.account_status === 'trial' || tokenRow.account_status === 'inactive'
      ? tokenRow.account_status
      : tokenRow.active === 1
        ? 'active'
        : 'inactive';

  if (tokenRow.active !== 1 || refreshAccountStatus === 'inactive') {
    return c.json({ error: 'Usuario inactivo.' }, 403);
  }

  if (
    refreshAccountStatus === 'trial' &&
    tokenRow.trial_ends_at &&
    /^\d{4}-\d{2}-\d{2}/.test(tokenRow.trial_ends_at) &&
    new Date().toISOString().slice(0, 10) > tokenRow.trial_ends_at.slice(0, 10)
  ) {
    return c.json({ error: 'Período de prueba del usuario vencido.' }, 403);
  }

  if (tokenRow.tenant_id) {
    const t = await c.env.DB.prepare('SELECT status FROM tenants WHERE id = ?')
      .bind(tokenRow.tenant_id)
      .first<{ status: string }>();
    if (t?.status === 'suspended') {
      return c.json({ error: 'Empresa suspendida.' }, 403);
    }
  }

  const authPayload = {
    userId: tokenRow.user_id,
    email: tokenRow.email,
    name: tokenRow.name,
    role: tokenRow.role,
    roleLabel: tokenRow.role_label,
    tenantId: tokenRow.tenant_id,
    allowedModules: parseModules(tokenRow.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const nextRefresh = generateOpaqueRefreshToken();
    const nextHash = await hashOpaqueToken(nextRefresh);

    // Rotación atómica: revocar anterior e insertar el nuevo refresh token
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE id = ?`
      ).bind(tokenRow.token_id),
      c.env.DB.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).bind(createId('rt'), tokenRow.user_id, nextHash, refreshTokenExpiryIso()),
    ]);

    return c.json({
      access_token: accessToken,
      refresh_token: nextRefresh,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: authPayload.userId,
        email: authPayload.email,
        name: authPayload.name,
        role: authPayload.role,
        role_label: authPayload.roleLabel,
        tenant_id: authPayload.tenantId,
        account_status: refreshAccountStatus,
        trial_ends_at: tokenRow.trial_ends_at ?? null,
        allowed_modules: authPayload.allowedModules,
      },
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return c.json({ error: 'JWT_SECRET no configurado.' }, 500);
    }
    throw err;
  }
});

authRoutes.post('/logout', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = refreshSchema.safeParse(body);
  if (parsed.success) {
    const tokenHash = await hashOpaqueToken(parsed.data.refresh_token);
    await c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE token_hash = ?`
    )
      .bind(tokenHash)
      .run();
  }
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, async (c) => {
  const current = c.get('user');
  const userRow = await c.env.DB.prepare(
    `SELECT id, email, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE id = ?`
  )
    .bind(current.userId)
    .first<Omit<UserDbRow, 'password_hash'>>();

  if (!userRow || userRow.active !== 1) {
    return c.json({ error: 'Usuario no disponible.' }, 401);
  }

  let tenant: TenantBrandRow | null = null;
  if (userRow.tenant_id) {
    tenant = await c.env.DB.prepare(
      `SELECT t.id, t.slug, t.name, t.industry, t.currency, t.timezone, t.plan, t.status, t.business_model,
              t.logo_url, t.brand_primary, t.brand_secondary, t.login_motion, t.tagline, t.email_domain, t.enabled_modules,
              COALESCE(ts.workspace_mode, 'suite') AS workspace_mode,
              ts.standalone_addon_id
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE t.id = ?`
    )
      .bind(userRow.tenant_id)
      .first<TenantBrandRow>();
  }

  return c.json({
    user: {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      role_label: userRow.role_label,
      tenant_id: userRow.tenant_id,
      allowed_modules: parseModules(userRow.allowed_modules),
    },
    tenant: tenant
      ? {
          ...tenant,
          enabled_modules: parseModules(tenant.enabled_modules),
        }
      : null,
  });
});

authRoutes.post('/change-password', requireAuth, async (c) => {
  const currentUser = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error:
          parsed.error.issues[0]?.message || 'Datos de contraseña inválidos.',
      },
      400
    );
  }

  if (parsed.data.current_password === parsed.data.new_password) {
    return c.json(
      { error: 'La nueva contraseña debe ser diferente a la actual.' },
      400
    );
  }

  const userRow = await c.env.DB.prepare(
    `SELECT id, email, password_hash, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE id = ?`
  )
    .bind(currentUser.userId)
    .first<UserDbRow>();

  if (!userRow || userRow.active !== 1) {
    return c.json({ error: 'Usuario no encontrado.' }, 404);
  }

  const chPwdKey = `chpwd:user:${currentUser.userId}`;
  const chPwdBlocked = await isRateLimited(c.env.DB, chPwdKey);
  if (chPwdBlocked.blocked) {
    c.header('Retry-After', String(chPwdBlocked.retryAfterSec));
    return c.json(
      { error: 'Demasiados intentos incorrectos. Intenta nuevamente más tarde.' },
      429
    );
  }

  const matches = await verifyPassword(
    parsed.data.current_password,
    userRow.password_hash
  );
  if (!matches) {
    await recordRateLimitAttempt({
      db: c.env.DB,
      key: chPwdKey,
      maxAttempts: 8,
      windowSeconds: 900,
      blockSeconds: 900,
    });
    return c.json({ error: 'La contraseña actual es incorrecta.' }, 401);
  }
  await clearRateLimit(c.env.DB, chPwdKey);

  const nextHash = await hashPassword(parsed.data.new_password);
  const authPayload = {
    userId: userRow.id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
    roleLabel: userRow.role_label,
    tenantId: userRow.tenant_id,
    allowedModules: parseModules(userRow.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await hashOpaqueToken(refreshToken);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`
      ).bind(nextHash, userRow.id),
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
      ).bind(userRow.id),
      c.env.DB.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).bind(createId('rt'), userRow.id, refreshHash, refreshTokenExpiryIso()),
    ]);

    await recordAuditLog(c.env.DB, {
      tenantId: userRow.tenant_id,
      actorUserId: userRow.id,
      category: 'AUTH',
      event: 'PASSWORD_CHANGED',
      message: `${userRow.name} actualizó su contraseña y cerró otras sesiones activas.`,
    });

    apiLogger.info('AUTH', 'PASSWORD_CHANGED', { user_id: userRow.id });
    return c.json({
      ok: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      other_sessions_revoked: true,
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return c.json(
        { error: 'Servicio de autenticación no configurado (JWT_SECRET).' },
        500
      );
    }
    throw err;
  }
});

authRoutes.post('/logout-all', requireAuth, async (c) => {
  const currentUser = c.get('user');
  const rawBody = await c.req.json().catch(() => ({}));
  const parsed = logoutAllSchema.safeParse(rawBody ?? {});
  const keepCurrent = parsed.success ? parsed.data.keep_current_session : true;

  const userRow = await c.env.DB.prepare(
    `SELECT id, email, name, role, role_label, tenant_id, active, allowed_modules
     FROM users
     WHERE id = ?`
  )
    .bind(currentUser.userId)
    .first<Omit<UserDbRow, 'password_hash'>>();

  if (!userRow || userRow.active !== 1) {
    return c.json({ error: 'Usuario no disponible.' }, 401);
  }

  if (!keepCurrent) {
    await c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(userRow.id)
      .run();

    await recordAuditLog(c.env.DB, {
      tenantId: userRow.tenant_id,
      actorUserId: userRow.id,
      category: 'AUTH',
      event: 'SESSIONS_REVOKED',
      message: `${userRow.name} cerró todas sus sesiones activas.`,
    });

    return c.json({ ok: true, kept_current_session: false });
  }

  const authPayload = {
    userId: userRow.id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
    roleLabel: userRow.role_label,
    tenantId: userRow.tenant_id,
    allowedModules: parseModules(userRow.allowed_modules),
  };

  try {
    const accessToken = await signAccessToken(authPayload, c.env.JWT_SECRET);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await hashOpaqueToken(refreshToken);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
      ).bind(userRow.id),
      c.env.DB.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).bind(createId('rt'), userRow.id, refreshHash, refreshTokenExpiryIso()),
    ]);

    await recordAuditLog(c.env.DB, {
      tenantId: userRow.tenant_id,
      actorUserId: userRow.id,
      category: 'AUTH',
      event: 'SESSIONS_REVOKED',
      message: `${userRow.name} cerró sus sesiones en otros dispositivos.`,
    });

    apiLogger.info('AUTH', 'SESSIONS_REVOKED', { user_id: userRow.id });
    return c.json({
      ok: true,
      kept_current_session: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
    });
  } catch (err) {
    if (err instanceof AuthConfigError) {
      return c.json(
        { error: 'Servicio de autenticación no configurado (JWT_SECRET).' },
        500
      );
    }
    throw err;
  }
});

/**
 * Endpoint público (sin datos sensibles) para branding de login por ?empresa=<slug>
 * o detección automática por dominio de correo.
 */
authRoutes.get('/brand/:slug', async (c) => {
  const slug = c.req.param('slug').trim().toLowerCase();
  const brand = await c.env.DB.prepare(
    `SELECT id, slug, name, industry, logo_url, brand_primary, brand_secondary, login_motion, tagline, email_domain
     FROM tenants
     WHERE (lower(slug) = ? OR lower(email_domain) = ?) AND status != 'suspended'`
  )
    .bind(slug, slug)
    .first();

  if (!brand) {
    return c.json({ error: 'Empresa no encontrada.' }, 404);
  }
  return c.json({ brand });
});

/**
 * Solicitud self-service de recuperación de contraseña (anti-enumeración: siempre 200).
 * Si existe canal RESEND_EMAIL conectado en la empresa del usuario, envía el enlace directo;
 * en cualquier caso registra el evento y el Admin de Agencia también puede emitir enlace en /agency/users.
 */
authRoutes.post('/forgot-password', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = forgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Correo inválido.' },
      400
    );
  }

  const emailNorm = parsed.data.email.trim().toLowerCase();
  const clientIp = getClientIp(c.req);
  const [fpIp, fpAcct] = await Promise.all([
    recordRateLimitAttempt({
      db: c.env.DB,
      key: `forgot:ip:${clientIp}`,
      maxAttempts: 10,
      windowSeconds: 900,
      blockSeconds: 900,
    }),
    recordRateLimitAttempt({
      db: c.env.DB,
      key: `forgot:acct:${emailNorm}`,
      maxAttempts: 5,
      windowSeconds: 900,
      blockSeconds: 900,
    }),
  ]);
  if (!fpIp.allowed || !fpAcct.allowed) {
    const retryAfter = Math.max(fpIp.retryAfterSec, fpAcct.retryAfterSec);
    c.header('Retry-After', String(retryAfter));
    return c.json(
      {
        error:
          'Demasiadas solicitudes de recuperación. Espera unos minutos antes de reintentar.',
      },
      429
    );
  }

  const user = await c.env.DB.prepare(
    `SELECT id, email, name, tenant_id, active FROM users WHERE lower(email) = ?`
  )
    .bind(emailNorm)
    .first<{
      id: string;
      email: string;
      name: string;
      tenant_id: string | null;
      active: number;
    }>();

  let emailSent = false;
  if (user && user.active === 1) {
    const rawToken = generateOpaqueRefreshToken();
    const tokenHash = await hashOpaqueToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);

    await c.env.DB.prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind(createId('prt'), user.id, tokenHash, expiresAt)
      .run();

    const appBase = resolveAllowedAppOrigin({
      reqOrigin: c.req.header('Origin'),
      corsOrigins: c.env.CORS_ORIGINS,
      appEnv: c.env.APP_ENV,
    });
    const resetUrl = `${appBase}/reset-password?token=${encodeURIComponent(rawToken)}`;

    // Intentar enviar correo vía Resend si la empresa configuró canal EMAIL
    if (user.tenant_id) {
      const emailCh = await c.env.DB.prepare(
        `SELECT external_id, config_json FROM tenant_channels
         WHERE tenant_id = ? AND channel = 'EMAIL' AND provider = 'RESEND_EMAIL' AND status = 'connected'`
      )
        .bind(user.tenant_id)
        .first<{ external_id: string | null; config_json: string }>();

      if (emailCh?.config_json) {
        try {
          const cfg = JSON.parse(emailCh.config_json) as Record<string, string>;
          const apiKey =
            (await decryptSecret(
              cfg.api_key,
              resolveSecretKeyMaterial(c.env)
            )) ?? '';
          const fromEmail = cfg.from_email?.trim() || emailCh.external_id?.trim();
          if (apiKey && fromEmail) {
            const res = await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                from: fromEmail,
                to: [user.email],
                subject: 'Restablece tu contraseña · Enton Suite',
                text: `Hola ${user.name},\n\nRecibimos una solicitud para cambiar tu contraseña en Enton Suite.\nUsa este enlace seguro (válido por 1 hora):\n\n${resetUrl}\n\nSi no solicitaste este cambio, ignora este mensaje.`,
              }),
            });
            emailSent = res.ok;
          }
        } catch {
          emailSent = false;
        }
      }
    }

    await recordAuditLog(c.env.DB, {
      tenantId: user.tenant_id,
      actorUserId: user.id,
      category: 'AUTH',
      event: 'PASSWORD_RESET_REQUESTED',
      message: `${user.name} solicitó restablecer su contraseña (${emailSent ? 'correo enviado' : 'pendiente de enlace por agencia'}).`,
    });
  }

  return c.json({
    ok: true,
    message:
      'Si tu correo está registrado, enviamos las instrucciones de recuperación. Si no tienes correo saliente configurado, tu administrador de agencia puede generarte un enlace directo en 1 clic.',
  });
});

/**
 * Confirmar cambio de contraseña con token temporal de 1 solo uso.
 * Revoca todas las sesiones activas anteriores del usuario.
 */
authRoutes.post('/reset-password', async (c) => {
  const clientIp = getClientIp(c.req);
  const resetIpKey = `reset:ip:${clientIp}`;
  const resetBlocked = await isRateLimited(c.env.DB, resetIpKey);
  if (resetBlocked.blocked) {
    c.header('Retry-After', String(resetBlocked.retryAfterSec));
    return c.json(
      { error: 'Demasiados intentos inválidos. Espera unos minutos.' },
      429
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = resetPasswordConfirmSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || 'Datos inválidos.' },
      400
    );
  }

  const tokenHash = await hashOpaqueToken(parsed.data.token.trim());
  const tokenRow = await c.env.DB.prepare(
    `SELECT prt.id, prt.user_id, prt.expires_at, prt.used_at, u.email, u.name, u.tenant_id, u.active
     FROM password_reset_tokens prt
     JOIN users u ON u.id = prt.user_id
     WHERE prt.token_hash = ?`
  )
    .bind(tokenHash)
    .first<{
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
      email: string;
      name: string;
      tenant_id: string | null;
      active: number;
    }>();

  if (!tokenRow || tokenRow.used_at || tokenRow.active !== 1) {
    await recordRateLimitAttempt({
      db: c.env.DB,
      key: resetIpKey,
      maxAttempts: 15,
      windowSeconds: 900,
      blockSeconds: 900,
    });
    return c.json(
      { error: 'El enlace de recuperación es inválido o ya fue utilizado.' },
      400
    );
  }

  const expIso = tokenRow.expires_at.includes('T')
    ? tokenRow.expires_at
    : `${tokenRow.expires_at.replace(' ', 'T')}Z`;
  if (Date.parse(expIso) < Date.now()) {
    return c.json(
      { error: 'El enlace de recuperación expiró. Solicita uno nuevo.' },
      400
    );
  }

  const nextHash = await hashPassword(parsed.data.new_password);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(nextHash, tokenRow.user_id),
    c.env.DB.prepare(
      `UPDATE password_reset_tokens SET used_at = datetime('now') WHERE id = ?`
    ).bind(tokenRow.id),
    c.env.DB.prepare(
      `UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
    ).bind(tokenRow.user_id),
  ]);

  await recordAuditLog(c.env.DB, {
    tenantId: tokenRow.tenant_id,
    actorUserId: tokenRow.user_id,
    category: 'AUTH',
    event: 'PASSWORD_RESET_COMPLETED',
    message: `${tokenRow.name} restableció su contraseña mediante enlace seguro.`,
  });

  apiLogger.info('AUTH', 'PASSWORD_RESET_COMPLETED', {
    user_id: tokenRow.user_id,
  });

  return c.json({
    ok: true,
    email: tokenRow.email,
    message: 'Contraseña actualizada correctamente. Ya puedes iniciar sesión.',
  });
});
