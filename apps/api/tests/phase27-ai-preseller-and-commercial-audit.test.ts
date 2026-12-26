import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

describe('Fase 27 (Prioridad 4): Pre-vendedor IA 24/7 + Auditoría Comercial IA (Plan Escala)', () => {
  let db: D1Database;
  let close: () => void;
  let agencyToken = '';
  let tenantId = '';
  let tenantSlug = '';
  let ownerToken = '';
  let memberToken = '';
  let inboundSecret = '';

  const env = () => ({
    DB: db,
    JWT_SECRET: TEST_JWT_SECRET,
    APP_ENV: 'development',
    CORS_ORIGINS: 'https://entonsuite.monniagency.com,http://localhost:5173',
  });

  async function req(
    path: string,
    init: RequestInit = {},
    token?: string,
    extraTenantId?: string
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (extraTenantId) headers.set('X-Tenant-Id', extraTenantId);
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

    // Empresa inicia en plan Pro (sin Suite IA Escala)
    const createTenantRes = await req(
      '/api/v1/agency/tenants',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Vela Moda Phase27',
          industry: 'Moda Ecommerce',
          currency: 'PEN',
          plan: 'Pro',
          business_model: 'B2C',
        }),
      },
      agencyToken
    );
    expect(createTenantRes.status).toBe(201);
    const createdTenant = (await createTenantRes.json()) as {
      id: string;
      slug: string;
    };
    tenantId = createdTenant.id;
    tenantSlug = createdTenant.slug;

    // Crear Owner + Asesor
    const ownerRes = await req(
      '/api/v1/team/members',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Dueña Vela',
          email: 'owner27@vela.test',
          password: 'Password2026!',
          role: 'CLIENT_OWNER',
          role_label: 'Fundadora',
        }),
      },
      agencyToken,
      tenantId
    );
    expect(ownerRes.status).toBe(201);

    const memberRes = await req(
      '/api/v1/team/members',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Asesor Leo',
          email: 'leo27@vela.test',
          password: 'Password2026!',
          role: 'CLIENT_MEMBER',
          role_label: 'Asesor',
        }),
      },
      agencyToken,
      tenantId
    );
    expect(memberRes.status).toBe(201);

    const loginAs = async (email: string) => {
      const r = await req('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password: 'Password2026!' }),
      });
      expect(r.status).toBe(200);
      return ((await r.json()) as { access_token: string }).access_token;
    };

    ownerToken = await loginAs('owner27@vela.test');
    memberToken = await loginAs('leo27@vela.test');

    // Leer webhook secret del canal WHATSAPP para pruebas entrantes
    const chRes = await req('/api/v1/settings/channels', {}, ownerToken);
    expect(chRes.status).toBe(200);
    const chJson = (await chRes.json()) as {
      channels: Array<{ channel: string; webhook_secret: string }>;
    };
    inboundSecret =
      chJson.channels.find((c) => c.channel === 'WHATSAPP')?.webhook_secret ||
      '';
    expect(inboundSecret).toBeTruthy();

    // Sembrar producto con variante (incluyendo costo interno secreto 1777) + oferta activa
    await db
      .prepare(
        `INSERT INTO products (id, tenant_id, name, category, product_kind, unit_price_cents, active)
         VALUES ('prd_p27', ?, 'Track Pant Urban', 'Ropa', 'physical', 4500, 1)`
      )
      .bind(tenantId)
      .run();
    await db
      .prepare(
        `INSERT INTO product_variants (id, tenant_id, product_id, sku, variant_label, unit_price_cents, unit_cost_cents, stock_qty, active)
         VALUES ('var_p27_m', ?, 'prd_p27', 'TP-NEG-M', 'Negro · M', 4500, 1777, 14, 1)`
      )
      .bind(tenantId)
      .run();
    await db
      .prepare(
        `INSERT INTO sales_offers (id, tenant_id, code, name, offer_type, sale_price_cents, required_qty, active)
         VALUES ('ofr_p27', ?, 'PACK-3X100', 'Pack Libre 3x100', 'free_pack', 10000, 3, 1)`
      )
      .bind(tenantId)
      .run();
  });

  afterAll(() => {
    close();
  });

  it('bloquea Suite IA en plan Pro (403 ESCALA_PLAN_REQUIRED) y permite desbloquear con override de Agencia', async () => {
    const getLocked = await req('/api/v1/settings/ai-preseller', {}, ownerToken);
    expect(getLocked.status).toBe(200);
    const lockedJson = (await getLocked.json()) as {
      access: { allowed: boolean; reason: string; plan: string };
    };
    expect(lockedJson.access.allowed).toBe(false);
    expect(lockedJson.access.reason).toBe('requires_escala_plan');

    const patchLocked = await req(
      '/api/v1/settings/ai-preseller',
      { method: 'PATCH', body: JSON.stringify({ enabled: true }) },
      ownerToken
    );
    expect(patchLocked.status).toBe(403);
    const patchErr = (await patchLocked.json()) as { code: string };
    expect(patchErr.code).toBe('ESCALA_PLAN_REQUIRED');

    const auditLocked = await req(
      '/api/v1/reports/ai-audit/run',
      { method: 'POST', body: JSON.stringify({ days: 30 }) },
      ownerToken
    );
    expect(auditLocked.status).toBe(403);

    // CLIENT_MEMBER nunca accede a Auditoría Comercial IA
    const memberAudit = await req('/api/v1/reports/ai-audit', {}, memberToken);
    expect(memberAudit.status).toBe(403);

    // Agencia activa override Suite IA Escala en empresa Pro
    const overrideRes = await req(
      `/api/v1/agency/tenants/${tenantId}/subscription`,
      {
        method: 'PATCH',
        body: JSON.stringify({ ai_suite_override: true }),
      },
      agencyToken
    );
    expect(overrideRes.status).toBe(200);

    const saasRes = await req('/api/v1/agency/saas/overview', {}, agencyToken);
    expect(saasRes.status).toBe(200);
    const saasJson = (await saasRes.json()) as {
      tenants: Array<{
        id: string;
        ai_suite_override: boolean;
        ai_suite_allowed: boolean;
      }>;
    };
    const row = saasJson.tenants.find((t) => t.id === tenantId);
    expect(row?.ai_suite_override).toBe(true);
    expect(row?.ai_suite_allowed).toBe(true);
  });

  it('responde con stock/ofertas reales sin exponer costos, se pausa automáticamente al entrar humano y deriva por palabra clave', async () => {
    // Activar Pre-vendedor IA en modo 24/7 hasta que entre un humano
    const enableRes = await req(
      '/api/v1/settings/ai-preseller',
      {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: true,
          mode: 'always_until_human',
          tone: 'friendly',
          max_turns: 3,
          include_stock: true,
          include_offers: true,
          handoff_keywords: 'asesor,reclamo,devolucion',
          channels: ['WHATSAPP', 'INSTAGRAM'],
        }),
      },
      ownerToken
    );
    expect(enableRes.status).toBe(200);

    // 1. Probar simulador con catálogo real y verificar cero fuga de costo interno (17.77 / 1777)
    const simRes = await req(
      '/api/v1/settings/ai-preseller/simulate',
      {
        method: 'POST',
        body: JSON.stringify({
          message: 'Hola! Tienen stock de Track Pant y cuál es el precio del Pack Libre 3x100?',
          contact_name: 'Sofía',
        }),
      },
      ownerToken
    );
    expect(simRes.status).toBe(200);
    const simJson = (await simRes.json()) as {
      reply: string;
      handoff_triggered: boolean;
    };
    expect(simJson.handoff_triggered).toBe(false);
    expect(simJson.reply).toContain('Pack Libre 3x100');
    expect(simJson.reply).not.toContain('17.77');
    expect(simJson.reply).not.toContain('1777');

    // 2. Mensaje entrante real -> Pre-vendedor IA responde automáticamente (Turno 1)
    const in1 = await req(`/api/v1/webhooks/inbound/${tenantSlug}`, {
      method: 'POST',
      headers: { 'X-Webhook-Secret': inboundSecret },
      body: JSON.stringify({
        channel: 'WHATSAPP',
        from_name: 'Camila Paredes',
        from_phone: '+51987654321',
        body: 'Hola, cuánto cuesta el Pack Libre 3x100 y tienen talla M?',
      }),
    });
    expect(in1.status).toBe(201);
    const { conversation_id: convId } = (await in1.json()) as {
      conversation_id: string;
    };

    const detail1 = (await (
      await req(`/api/v1/inbox/conversations/${convId}`, {}, ownerToken)
    ).json()) as {
      conversation: {
        ai_preseller_turns_used: number;
        ai_preseller_paused: number;
      };
      messages: Array<{ direction: string; metadata_json: string | null }>;
    };
    expect(detail1.conversation.ai_preseller_turns_used).toBe(1);
    expect(detail1.conversation.ai_preseller_paused).toBe(0);
    expect(
      detail1.messages.some(
        (m) =>
          m.direction === 'outbound' &&
          Boolean(m.metadata_json && m.metadata_json.includes('"ai_preseller":true'))
      )
    ).toBe(true);

    // 3. Asesor humano responde -> pausa automática del Pre-vendedor IA
    const humanReply = await req(
      `/api/v1/inbox/conversations/${convId}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({
          direction: 'outbound',
          body: 'Hola Camila! Te atiende Leo, ya separo tu talla M.',
        }),
      },
      memberToken
    );
    expect(humanReply.status).toBe(201);

    const detailAfterHuman = (await (
      await req(`/api/v1/inbox/conversations/${convId}`, {}, ownerToken)
    ).json()) as {
      conversation: {
        ai_preseller_paused: number;
        ai_preseller_handoff_reason: string | null;
        ai_preseller_turns_used: number;
      };
    };
    expect(detailAfterHuman.conversation.ai_preseller_paused).toBe(1);
    expect(detailAfterHuman.conversation.ai_preseller_handoff_reason).toBe(
      'human_replied'
    );

    // 4. Siguiente mensaje del cliente NO dispara la IA porque ya está pausada
    const in2 = await req(`/api/v1/webhooks/inbound/${tenantSlug}`, {
      method: 'POST',
      headers: { 'X-Webhook-Secret': inboundSecret },
      body: JSON.stringify({
        channel: 'WHATSAPP',
        from_name: 'Camila Paredes',
        from_phone: '+51987654321',
        body: 'Genial, también quisiera en color gris',
      }),
    });
    expect(in2.status).toBe(201);

    const detailAfterIn2 = (await (
      await req(`/api/v1/inbox/conversations/${convId}`, {}, ownerToken)
    ).json()) as {
      conversation: { ai_preseller_turns_used: number };
    };
    expect(detailAfterIn2.conversation.ai_preseller_turns_used).toBe(1);

    // 5. Reactivar IA manualmente y enviar palabra clave de derivación ("reclamo")
    const resumeRes = await req(
      `/api/v1/inbox/conversations/${convId}/ai-preseller`,
      {
        method: 'PATCH',
        body: JSON.stringify({ paused: false }),
      },
      ownerToken
    );
    expect(resumeRes.status).toBe(200);

    await req(`/api/v1/webhooks/inbound/${tenantSlug}`, {
      method: 'POST',
      headers: { 'X-Webhook-Secret': inboundSecret },
      body: JSON.stringify({
        channel: 'WHATSAPP',
        from_name: 'Camila Paredes',
        from_phone: '+51987654321',
        body: 'Tengo un reclamo con mi envío anterior',
      }),
    });

    const detailAfterKw = (await (
      await req(`/api/v1/inbox/conversations/${convId}`, {}, ownerToken)
    ).json()) as {
      conversation: {
        ai_preseller_paused: number;
        ai_preseller_handoff_reason: string | null;
      };
    };
    expect(detailAfterKw.conversation.ai_preseller_paused).toBe(1);
    expect(detailAfterKw.conversation.ai_preseller_handoff_reason).toBe(
      'keyword_handoff'
    );
  });

  it('ejecuta Auditoría Comercial IA de chats sin cierre, detecta fugas y persiste historial', async () => {
    // Crear chat adicional con objeción de precio sin cierre
    await req(`/api/v1/webhooks/inbound/${tenantSlug}`, {
      method: 'POST',
      headers: { 'X-Webhook-Secret': inboundSecret },
      body: JSON.stringify({
        channel: 'WHATSAPP',
        from_name: 'Diego Rojas',
        from_phone: '+51911223344',
        body: 'Está muy caro el precio, tienen algún descuento adicional?',
      }),
    });

    const runRes = await req(
      '/api/v1/reports/ai-audit/run',
      {
        method: 'POST',
        body: JSON.stringify({ days: 30 }),
      },
      ownerToken
    );
    expect(runRes.status).toBe(201);
    const runJson = (await runRes.json()) as {
      ok: boolean;
      audit: {
        id: string;
        analyzed_conversations: number;
        overall_score: number;
        summary_text: string;
        top_objections: Array<{ objection: string }>;
        rep_coaching: Array<{ rep_name: string }>;
        findings: Array<{
          conversation_id: string;
          diagnosis: string;
          recommended_reply: string;
        }>;
      };
    };
    expect(runJson.ok).toBe(true);
    expect(runJson.audit.analyzed_conversations).toBeGreaterThanOrEqual(2);
    expect(runJson.audit.overall_score).toBeGreaterThanOrEqual(0);
    expect(runJson.audit.overall_score).toBeLessThanOrEqual(100);
    expect(runJson.audit.findings.length).toBeGreaterThanOrEqual(2);
    expect(runJson.audit.findings[0].recommended_reply.length).toBeGreaterThan(10);

    // Historial persistido se consulta sin gastar cuota IA
    const listRes = await req('/api/v1/reports/ai-audit?days=30', {}, ownerToken);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      access: { allowed: boolean };
      audits: Array<{ id: string }>;
    };
    expect(listJson.access.allowed).toBe(true);
    expect(listJson.audits.some((a) => a.id === runJson.audit.id)).toBe(true);
  });
});
