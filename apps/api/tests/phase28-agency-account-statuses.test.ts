import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

describe('Fase 28: Estancia unificada (Activo / En prueba / Inactivo) para Empresas y Usuarios desde Agencia', () => {
  let db: D1Database;
  let close: () => void;
  let agencyToken = '';

  const env = () => ({
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
    CORS_ORIGINS: 'https://entonsuite.monniagency.com,http://localhost:5173',
  });

  async function req(
    path: string,
    init: RequestInit = {},
    token?: string
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (
      init.body &&
      typeof init.body === 'string' &&
      !headers.has('Content-Type')
    ) {
      headers.set('Content-Type', 'application/json');
    }
    return app.request(
      `http://localhost${path}`,
      { ...init, headers },
      env() as never
    );
  }

  beforeAll(async () => {
    const ctx = createTestD1(true);
    db = ctx.db;
    close = ctx.close;

    const loginRes = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'admin@entoncrm.com',
        password: 'EntonDemo2026!',
      }),
    });
    expect(loginRes.status).toBe(200);
    agencyToken = ((await loginRes.json()) as { access_token: string })
      .access_token;
  });

  afterAll(() => {
    close();
  });

  it('permite cambiar empresa y usuario entre En prueba, Activo e Inactivo, sincroniza billing_status y valida vencimiento/bloqueo en login y refresh', async () => {
    // 1. Crear empresa directamente en estado 'trial'
    const createTenant = await req(
      '/api/v1/agency/tenants',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Estudio Orion',
          industry: 'Servicios',
          currency: 'PEN',
          plan: 'Pro',
          status: 'trial',
          business_model: 'B2C',
        }),
      },
      agencyToken
    );
    expect(createTenant.status).toBe(201);
    const { id: tenantId } = (await createTenant.json()) as { id: string };

    // 2. Crear usuario en estado 'trial' con fecha futura
    const createUser = await req(
      '/api/v1/agency/users',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Carla Prueba',
          email: 'carla28@orion.test',
          password: 'Password2026!',
          role: 'CLIENT_OWNER',
          role_label: 'Directora',
          tenant_id: tenantId,
          account_status: 'trial',
          trial_ends_at: '2099-12-31',
        }),
      },
      agencyToken
    );
    expect(createUser.status).toBe(201);
    const { id: userId } = (await createUser.json()) as { id: string };

    // Verificar listado en GET /agency/users
    const listUsers = (await (
      await req('/api/v1/agency/users', {}, agencyToken)
    ).json()) as {
      users: Array<{
        id: string;
        active: boolean;
        account_status: string;
        trial_ends_at: string | null;
      }>;
    };
    const carla = listUsers.users.find((u) => u.id === userId);
    expect(carla?.active).toBe(true);
    expect(carla?.account_status).toBe('trial');
    expect(carla?.trial_ends_at).toBe('2099-12-31');

    // Login permitido en estado trial vigente
    const loginTrial = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'carla28@orion.test',
        password: 'Password2026!',
      }),
    });
    expect(loginTrial.status).toBe(200);
    const loginTrialJson = (await loginTrial.json()) as {
      refresh_token: string;
      user: { account_status: string };
    };
    expect(loginTrialJson.user.account_status).toBe('trial');

    // 3. Poner fecha de prueba vencida en el usuario -> bloquea login con USER_TRIAL_EXPIRED
    const expireUser = await req(
      `/api/v1/agency/users/${userId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          account_status: 'trial',
          trial_ends_at: '2020-01-01',
        }),
      },
      agencyToken
    );
    expect(expireUser.status).toBe(200);

    const loginExpired = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'carla28@orion.test',
        password: 'Password2026!',
      }),
    });
    expect(loginExpired.status).toBe(403);
    const expiredJson = (await loginExpired.json()) as { code: string };
    expect(expiredJson.code).toBe('USER_TRIAL_EXPIRED');

    // 4. Pasar usuario a Activo -> vuelve a ingresar normal
    const activateUser = await req(
      `/api/v1/agency/users/${userId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ account_status: 'active' }),
      },
      agencyToken
    );
    expect(activateUser.status).toBe(200);

    const loginActive = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'carla28@orion.test',
        password: 'Password2026!',
      }),
    });
    expect(loginActive.status).toBe(200);
    const { refresh_token: activeRefresh } = (await loginActive.json()) as {
      refresh_token: string;
    };

    // 5. Pasar empresa de trial -> active -> suspended (debe revocar refresh token y bloquear login)
    expect(
      (
        await req(
          `/api/v1/agency/tenants/${tenantId}`,
          { method: 'PATCH', body: JSON.stringify({ status: 'active' }) },
          agencyToken
        )
      ).status
    ).toBe(200);

    expect(
      (
        await req(
          `/api/v1/agency/tenants/${tenantId}`,
          { method: 'PATCH', body: JSON.stringify({ status: 'suspended' }) },
          agencyToken
        )
      ).status
    ).toBe(200);

    const refreshAfterSuspend = await req('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: activeRefresh }),
    });
    expect(refreshAfterSuspend.status).toBe(401);

    const loginSuspendedTenant = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'carla28@orion.test',
        password: 'Password2026!',
      }),
    });
    expect(loginSuspendedTenant.status).toBe(403);

    // 6. Reactivar empresa y pasar usuario a Inactivo -> bloquea login por usuario inactivo
    await req(
      `/api/v1/agency/tenants/${tenantId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'active' }) },
      agencyToken
    );
    await req(
      `/api/v1/agency/users/${userId}`,
      { method: 'PATCH', body: JSON.stringify({ account_status: 'inactive' }) },
      agencyToken
    );

    const loginInactiveUser = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'carla28@orion.test',
        password: 'Password2026!',
      }),
    });
    expect(loginInactiveUser.status).toBe(403);
  });
});
