import { afterEach, describe, expect, it } from 'vitest';
import app from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

async function loginAs(
  db: D1Database,
  email: string,
  password = 'EntonDemo2026!'
): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 23 — Núcleo SaaS (Planes/Límites, MRR/Cobranza, Monitor Cloudflare, Onboarding y Recuperación de Clave)', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    if (closeDb) {
      closeDb();
      closeDb = null;
    }
  });

  it('aplica presets SaaS al crear empresa, bloquea asientos por max_users, registra pagos con MRR y expone monitor Cloudflare Free', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const agencyToken = await loginAs(db, 'admin@entoncrm.com');
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // 1. Limitar ten_lumia_b2c a 2 asientos (ya tiene daniela + sofia = 2 activos) y plan Pro PEN 249
    const subRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/agency/tenants/ten_lumia_b2c/subscription',
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${agencyToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            plan: 'Pro',
            monthly_price_cents: 24900,
            billing_currency: 'PEN',
            billing_cycle: 'monthly',
            max_users: 2,
            ai_daily_limit: 120,
            media_retention_days: 90,
          }),
        }
      ),
      env
    );
    expect(subRes.status).toBe(200);

    // 1b. El propio cliente puede consultar GET /api/v1/settings/usage y ver alerta de límite de usuarios
    const usageRes = await app.fetch(
      new Request('http://localhost/api/v1/settings/usage', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(usageRes.status).toBe(200);
    const usageJson = (await usageRes.json()) as {
      plan: string;
      monthly_price_cents: number;
      messages_30d: number;
      messages_today: number;
      metrics: {
        users: { used: number; limit: number; pct: number; status: string };
        conversations_30d: { used: number; limit: number; pct: number; status: string };
        storage_mb: { used: number; limit: number; pct: number; status: string };
        ai_daily: { used: number; limit: number; pct: number; status: string };
      };
      alerts: Array<{ key: string; level: string; message: string }>;
    };
    expect(usageJson.plan).toBe('Crece');
    expect(usageJson.monthly_price_cents).toBe(24900);
    expect(usageJson.metrics.users.used).toBe(2);
    expect(usageJson.metrics.users.limit).toBe(2);
    expect(usageJson.metrics.users.status).toBe('limit');
    expect(
      usageJson.alerts.some((a) => a.key === 'users' && a.level === 'limit')
    ).toBe(true);
    expect(typeof usageJson.metrics.conversations_30d.used).toBe('number');
    expect(typeof usageJson.metrics.storage_mb.used).toBe('number');
    expect(typeof usageJson.metrics.ai_daily.used).toBe('number');

    // 2. Dueño intenta agregar un 3.er usuario -> bloqueado con 403 PLAN_SEAT_LIMIT_REACHED
    const blockedRes = await app.fetch(
      new Request('http://localhost/api/v1/team/members', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Carlos Extra',
          email: 'carlos.extra@lumiaskincare.com',
          password: 'Password2026!',
          role: 'CLIENT_MEMBER',
        }),
      }),
      env
    );
    expect(blockedRes.status).toBe(403);
    const blockedJson = (await blockedRes.json()) as { code: string };
    expect(blockedJson.code).toBe('PLAN_SEAT_LIMIT_REACHED');

    // 3. Agencia amplía asientos a 5 -> ahora sí permite crear el miembro
    const upgradeRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/agency/tenants/ten_lumia_b2c/subscription',
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${agencyToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ max_users: 5 }),
        }
      ),
      env
    );
    expect(upgradeRes.status).toBe(200);

    const allowedRes = await app.fetch(
      new Request('http://localhost/api/v1/team/members', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Carlos Extra',
          email: 'carlos.extra@lumiaskincare.com',
          password: 'Password2026!',
          role: 'CLIENT_MEMBER',
        }),
      }),
      env
    );
    expect(allowedRes.status).toBe(201);

    // 4. Suspender empresa -> login devuelve code TENANT_SUSPENDED; registrar pago SaaS la reactiva
    await app.fetch(
      new Request(
        'http://localhost/api/v1/agency/tenants/ten_lumia_b2c/subscription',
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${agencyToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ billing_status: 'suspended', status: 'suspended' }),
        }
      ),
      env
    );

    const suspLogin = await app.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'daniela@lumiaskincare.com',
          password: 'EntonDemo2026!',
        }),
      }),
      env
    );
    expect(suspLogin.status).toBe(403);
    const suspJson = (await suspLogin.json()) as { code: string };
    expect(suspJson.code).toBe('TENANT_SUSPENDED');

    const payRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/agency/tenants/ten_lumia_b2c/billing-payments',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${agencyToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount_cents: 24900,
            currency: 'PEN',
            payment_method: 'YAPE_PLIN',
            period_label: 'Plan Pro · Dic 2026',
            reference_code: 'YAPE-88991',
            advance_next_billing: true,
            reactivate_tenant: true,
          }),
        }
      ),
      env
    );
    expect(payRes.status).toBe(201);

    // 5. Panel SaaS de Agencia devuelve MRR PEN 24900, cobrado del mes y semáforo Cloudflare Free
    const ovRes = await app.fetch(
      new Request('http://localhost/api/v1/agency/saas/overview', {
        headers: { Authorization: `Bearer ${agencyToken}` },
      }),
      env
    );
    expect(ovRes.status).toBe(200);
    const ovJson = (await ovRes.json()) as {
      summary: {
        mrr_by_currency: Record<string, number>;
        collected_month_by_currency: Record<string, number>;
      };
      cloudflare_health: {
        status: string;
        r2_free_limit_gb: number;
        ai_free_limit_neurons: number;
        d1_free_limit_mb: number;
      };
      tenants: Array<{ id: string; status: string; onboarding_pct: number }>;
    };
    expect(ovJson.summary.mrr_by_currency.PEN).toBeGreaterThanOrEqual(24900);
    expect(ovJson.summary.collected_month_by_currency.PEN).toBe(24900);
    expect(ovJson.cloudflare_health.status).toBe('free_safe');
    expect(ovJson.cloudflare_health.r2_free_limit_gb).toBe(10);
    expect(ovJson.cloudflare_health.d1_free_limit_mb).toBe(500);
    const lumia = ovJson.tenants.find((t) => t.id === 'ten_lumia_b2c');
    expect(lumia?.status).toBe('active');
    expect(lumia?.onboarding_pct).toBeGreaterThanOrEqual(20);
  });

  it('devuelve onboarding guiado en dashboard y soporta recuperación de contraseña segura de 1 solo uso', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    const agencyToken = await loginAs(db, 'admin@entoncrm.com');
    const ownerToken = await loginAs(db, 'daniela@lumiaskincare.com');

    // 1. Dashboard incluye checklist de 5 pasos y suscripción; dismiss lo oculta
    const dashRes = await app.fetch(
      new Request('http://localhost/api/v1/dashboard/summary', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(dashRes.status).toBe(200);
    const dashJson = (await dashRes.json()) as {
      onboarding: { dismissed: boolean; total_count: number; steps: unknown[] };
      subscription: { plan: string; max_users: number };
    };
    expect(dashJson.onboarding.total_count).toBe(5);
    expect(dashJson.onboarding.dismissed).toBe(false);
    expect(dashJson.subscription.max_users).toBeGreaterThan(0);

    const dismissRes = await app.fetch(
      new Request('http://localhost/api/v1/dashboard/onboarding/dismiss', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
      env
    );
    expect(dismissRes.status).toBe(200);

    // 2. Forgot-password anti-enumeración siempre 200
    const fpRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'no-existe@ejemplo.com' }),
      }),
      env
    );
    expect(fpRes.status).toBe(200);

    // 3. Agencia emite enlace de recuperación (1h) para sofia@lumiaskincare.com
    const linkRes = await app.fetch(
      new Request(
        'http://localhost/api/v1/agency/users/usr_lumia_rep/reset-link',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${agencyToken}` },
        }
      ),
      env
    );
    expect(linkRes.status).toBe(201);
    const linkJson = (await linkRes.json()) as { reset_url: string };
    const tokenParam = new URL(linkJson.reset_url).searchParams.get('token');
    expect(tokenParam).toBeTruthy();

    // 4. Restablecer contraseña con token -> funciona 1 vez y falla si se intenta reutilizar
    const resetRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenParam,
          new_password: 'NuevaClave2026!',
        }),
      }),
      env
    );
    expect(resetRes.status).toBe(200);

    const reuseRes = await app.fetch(
      new Request('http://localhost/api/v1/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenParam,
          new_password: 'OtraClave2026!',
        }),
      }),
      env
    );
    expect(reuseRes.status).toBe(400);

    // 5. Login exitoso con la nueva contraseña
    const newAccessToken = await loginAs(
      db,
      'sofia@lumiaskincare.com',
      'NuevaClave2026!'
    );
    expect(newAccessToken.length).toBeGreaterThan(20);
  });

  it('expone catálogo público de planes en soles y permite editarlo desde Agencia reflejándose al instante', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };

    // 1. Público ve Crece, Escala, Ascensión (NO Prueba)
    const pubBefore = await app.fetch(
      new Request('http://localhost/api/v1/public/plans'),
      env
    );
    expect(pubBefore.status).toBe(200);
    const pubBeforeJson = (await pubBefore.json()) as {
      plans: Array<{
        slug: string;
        name: string;
        monthly_price_cents: number;
        tax_note: string;
        ai_suite_included: boolean;
      }>;
    };
    expect(pubBeforeJson.plans.map((p) => p.slug)).toEqual([
      'crece',
      'escala',
      'ascension',
    ]);
    expect(pubBeforeJson.plans[0].monthly_price_cents).toBe(26900);
    expect(pubBeforeJson.plans[1].monthly_price_cents).toBe(49900);
    expect(pubBeforeJson.plans[2].monthly_price_cents).toBe(99900);

    // 2. Agencia edita el plan Escala (precio, nota fiscal e IA)
    const agencyToken = await loginAs(db, 'admin@entoncrm.com');
    const patchRes = await app.fetch(
      new Request('http://localhost/api/v1/agency/plans/escala', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${agencyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          monthly_price_cents: 54900,
          tax_note: '+ IGV',
          ai_suite_included: false,
        }),
      }),
      env
    );
    expect(patchRes.status).toBe(200);

    // 3. El endpoint público refleja el cambio al instante
    const pubAfter = await app.fetch(
      new Request('http://localhost/api/v1/public/plans'),
      env
    );
    expect(pubAfter.status).toBe(200);
    const pubAfterJson = (await pubAfter.json()) as {
      plans: Array<{
        slug: string;
        monthly_price_cents: number;
        tax_note: string;
        ai_suite_included: boolean;
      }>;
    };
    const escala = pubAfterJson.plans.find((p) => p.slug === 'escala');
    expect(escala?.monthly_price_cents).toBe(54900);
    expect(escala?.tax_note).toBe('+ IGV');
    expect(escala?.ai_suite_included).toBe(false);

    // 4. Persiste en GET /api/v1/agency/plans (incluyendo Prueba)
    const agencyPlansRes = await app.fetch(
      new Request('http://localhost/api/v1/agency/plans', {
        headers: { Authorization: `Bearer ${agencyToken}` },
      }),
      env
    );
    expect(agencyPlansRes.status).toBe(200);
    const agencyPlansJson = (await agencyPlansRes.json()) as {
      plans: Array<{ slug: string; monthly_price_cents: number }>;
    };
    expect(agencyPlansJson.plans.length).toBe(4);
    expect(
      agencyPlansJson.plans.find((p) => p.slug === 'escala')?.monthly_price_cents
    ).toBe(54900);
  });
});
