import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

describe('Fase 25: EntonGrowth como Producto Independiente (Standalone) dentro de Enton Suite', () => {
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
    const loginJson = (await loginRes.json()) as { access_token: string };
    agencyToken = loginJson.access_token;
  });

  afterAll(() => {
    close();
  });

  it('crea cliente Solo EntonGrowth aislado del CRM, expone workspace_mode en login/me, recibe pedidos por webhook externo y permite upgrade 1 clic a Enton Suite', async () => {
    // 1. Agencia crea empresa en modo Solo EntonGrowth (Standalone)
    const createRes = await req(
      '/api/v1/agency/tenants',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Kora Modas Growth',
          industry: 'Moda Ecommerce',
          currency: 'PEN',
          plan: 'Pro',
          business_model: 'B2C',
          workspace_mode: 'standalone',
          standalone_addon_id: 'addon_growth_profit',
        }),
      },
      agencyToken
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      slug: string;
      workspace_mode: string;
      standalone_addon_id: string;
      enabled_modules: string[];
    };
    expect(created.workspace_mode).toBe('standalone');
    expect(created.standalone_addon_id).toBe('addon_growth_profit');
    expect(created.enabled_modules).toEqual(['growth', 'settings']);

    // 2. Verificar visibilidad en Control SaaS (/agency/saas/overview)
    const saasRes = await req('/api/v1/agency/saas/overview', {}, agencyToken);
    expect(saasRes.status).toBe(200);
    const saasJson = (await saasRes.json()) as {
      tenants: Array<{
        id: string;
        workspace_mode: string;
        standalone_addon_id: string | null;
        onboarding_total: number;
      }>;
    };
    const soloRow = saasJson.tenants.find((t) => t.id === created.id);
    expect(soloRow?.workspace_mode).toBe('standalone');
    expect(soloRow?.standalone_addon_id).toBe('addon_growth_profit');
    expect(soloRow?.onboarding_total).toBe(4);

    // 3. Crear usuario propietario del cliente Solo EntonGrowth e iniciar sesión
    const createUserRes = await req(
      '/api/v1/agency/users',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Valeria Kora',
          email: 'valeria@koramodas.pe',
          password: 'KoraGrowth2026!',
          role: 'CLIENT_OWNER',
          role_label: 'Directora de Marketing',
          tenant_id: created.id,
        }),
      },
      agencyToken
    );
    expect(createUserRes.status).toBe(201);

    const clientLoginRes = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'valeria@koramodas.pe',
        password: 'KoraGrowth2026!',
      }),
    });
    expect(clientLoginRes.status).toBe(200);
    const clientLogin = (await clientLoginRes.json()) as {
      access_token: string;
      tenant: {
        id: string;
        workspace_mode: string;
        standalone_addon_id: string | null;
        enabled_modules: string[];
      };
    };
    expect(clientLogin.tenant.workspace_mode).toBe('standalone');
    expect(clientLogin.tenant.standalone_addon_id).toBe('addon_growth_profit');
    expect(clientLogin.tenant.enabled_modules).toEqual(['growth', 'settings']);
    const clientToken = clientLogin.access_token;

    // /auth/me también conserva workspace_mode
    const meRes = await req('/api/v1/auth/me', {}, clientToken);
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      tenant: { workspace_mode: string; standalone_addon_id: string | null };
    };
    expect(meJson.tenant.workspace_mode).toBe('standalone');
    expect(meJson.tenant.standalone_addon_id).toBe('addon_growth_profit');

    // 4. Aislamiento estricto: módulos del CRM bloqueados con 403 MODULE_DISABLED
    const inboxBlocked = await req(
      '/api/v1/inbox/conversations',
      {},
      clientToken
    );
    expect(inboxBlocked.status).toBe(403);
    const reportsBlocked = await req('/api/v1/reports/daily', {}, clientToken);
    expect(reportsBlocked.status).toBe(403);

    // Módulos nativos de EntonGrowth + Rentabilidad + Settings accesibles (200 OK)
    const [ovRes, capiRes, profRes, autoRes] = await Promise.all([
      req('/api/v1/addons/growth/overview', {}, clientToken),
      req('/api/v1/addons/growth/capi', {}, clientToken),
      req('/api/v1/profitability/overview', {}, clientToken),
      req('/api/v1/settings/automation', {}, clientToken),
    ]);
    expect(ovRes.status).toBe(200);
    expect(capiRes.status).toBe(200);
    expect(profRes.status).toBe(200);
    expect(autoRes.status).toBe(200);

    const autoJson = (await autoRes.json()) as {
      tenant_slug: string;
      automation: { lead_webhook_secret: string };
    };
    const webhookSecret = autoJson.automation.lead_webhook_secret;
    expect(webhookSecret).toBeTruthy();

    // 5. Webhook de Pedidos de Tienda Externa (Shopify / WooCommerce / API) sin CRM
    const badSec = await req(
      `/api/v1/webhooks/growth-orders/${created.slug}`,
      {
        method: 'POST',
        headers: { 'X-Webhook-Secret': 'wrong-secret' },
        body: JSON.stringify({ order_id: 'ORD-1', total_amount: 100 }),
      }
    );
    expect(badSec.status).toBe(401);

    const orderPayload = {
      order_id: 'SHOP-9001',
      channel: 'META',
      total_amount: 240,
      currency: 'PEN',
      customer_email: 'compradora@correo.pe',
      customer_phone: '+51999888777',
      items: [
        {
          sku: 'PACK-3X100',
          product_name: 'Pack 3×100 Track Pants',
          quantity: 2,
          unit_price: 120,
          unit_cost: 45,
          shipping_cost: 12,
          commission_cost: 5,
        },
      ],
    };

    const orderRes = await req(
      `/api/v1/webhooks/growth-orders/${created.slug}`,
      {
        method: 'POST',
        headers: { 'X-Webhook-Secret': webhookSecret },
        body: JSON.stringify(orderPayload),
      }
    );
    expect(orderRes.status).toBe(201);
    const orderJson = (await orderRes.json()) as {
      ok: boolean;
      deduplicated: boolean;
      emq_score: number;
      items_recorded: number;
    };
    expect(orderJson.ok).toBe(true);
    expect(orderJson.deduplicated).toBe(false);
    expect(orderJson.emq_score).toBeGreaterThanOrEqual(8);
    expect(orderJson.items_recorded).toBe(1);

    // Deduplicación idempotente del mismo order_id
    const dupOrderRes = await req(
      `/api/v1/webhooks/growth-orders/${created.slug}`,
      {
        method: 'POST',
        headers: { 'X-Webhook-Secret': webhookSecret },
        body: JSON.stringify(orderPayload),
      }
    );
    expect(dupOrderRes.status).toBe(200);
    const dupOrderJson = (await dupOrderRes.json()) as { deduplicated: boolean };
    expect(dupOrderJson.deduplicated).toBe(true);

    // Verificar que Resumen y Metas refleja el pedido externo de inmediato
    const ovAfterRes = await req('/api/v1/addons/growth/overview', {}, clientToken);
    expect(ovAfterRes.status).toBe(200);
    const ovAfter = (await ovAfterRes.json()) as {
      summary: { total_revenue: number; total_units: number; capi_events_count: number };
      growth_onboarding: { completed: number; total: number };
    };
    expect(ovAfter.summary.total_revenue).toBe(240);
    expect(ovAfter.summary.total_units).toBe(2);
    expect(ovAfter.summary.capi_events_count).toBe(1);
    expect(ovAfter.growth_onboarding.total).toBe(4);
    expect(ovAfter.growth_onboarding.completed).toBeGreaterThanOrEqual(2);

    // 6. Upgrade en 1 clic a Enton Suite completo sin perder datos de EntonGrowth
    const upgradeRes = await req(
      `/api/v1/agency/tenants/${created.id}/addons`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          workspace_mode: 'suite',
          standalone_addon_id: null,
          enabled_modules: [
            'dashboard',
            'inbox',
            'pipeline',
            'contacts',
            'reports',
            'growth',
            'settings',
          ],
          extensions: [{ extension_id: 'ext_entongrowth', status: 'active' }],
        }),
      },
      agencyToken
    );
    expect(upgradeRes.status).toBe(200);

    // Ahora puede abrir Bandeja del CRM y sus ventas de EntonGrowth siguen intactas
    const inboxNow = await req('/api/v1/inbox/conversations', {}, clientToken);
    expect(inboxNow.status).toBe(200);
    const ovStillThere = await req('/api/v1/addons/growth/overview', {}, clientToken);
    const ovStillJson = (await ovStillResJson(ovStillThere));
    expect(ovStillJson.summary.total_revenue).toBe(240);
  });

  async function ovStillResJson(res: Response) {
    return (await res.json()) as { summary: { total_revenue: number } };
  }
});
