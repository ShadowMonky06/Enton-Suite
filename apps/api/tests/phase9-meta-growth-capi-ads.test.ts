import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { sha256Hex } from '../src/lib/ids';
import { runDailyMetaAdsCron } from '../src/lib/meta-growth';
import { createTestD1, TEST_JWT_SECRET } from './helpers/d1-memory';

async function loginAs(db: D1Database, email: string): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'EntonDemo2026!' }),
    }),
    { DB: db, JWT_SECRET: TEST_JWT_SECRET }
  );
  if (res.status !== 200) {
    throw new Error(`Login falló para ${email}: ${res.status}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

describe('Fase 9: EntonGrowth Meta Conversions API (CAPI) + Meta Ads Insights + Cron Diario', () => {
  let closeDb: (() => void) | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    closeDb?.();
    closeDb = null;
  });

  it('cifra el token Meta CAPI con AES-256-GCM, dispara Purchase al ganar un Deal, soporta test-capi y retry tras fallo', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    let failNextCapi = false;
    const sentCapiPayloads: Array<{
      url: string;
      auth: string | null;
      body: Record<string, unknown>;
    }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (url.includes('graph.facebook.com/v27.0/998877665544332?fields=id,name')) {
        return new Response(
          JSON.stringify({
            id: '998877665544332',
            name: 'Lumia Skincare Pixel Oficial',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('graph.facebook.com/v27.0/998877665544332/events')) {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body || '{}')) as Record<
          string,
          unknown
        >;
        sentCapiPayloads.push({
          url,
          auth: headers.get('Authorization'),
          body,
        });

        if (failNextCapi) {
          return new Response(
            JSON.stringify({
              fbtrace_id: 'ErrTrace999',
              error: {
                message: 'Invalid OAuth access token (simulated)',
                error_user_msg: 'Token expirado simulado',
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({
            events_received: 1,
            fbtrace_id: `FbTrace_${sentCapiPayloads.length}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    });

    // 1. Verificar y activar Meta CAPI
    const verifyRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config/verify-capi', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          pixel_id: '998877665544332',
          access_token: 'EAA_META_CAPI_LIVE_TOKEN_SECRET',
          test_event_code: 'TEST55110',
        }),
      }),
      env
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      ok: boolean;
      pixel_id: string;
      pixel_name: string;
    };
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.pixel_name).toBe('Lumia Skincare Pixel Oficial');

    // En D1 el token debe estar cifrado con enc:v1: y nunca en texto plano
    const dbRow = await db
      .prepare(
        `SELECT capi_access_token_enc FROM growth_meta_integrations WHERE tenant_id = 'ten_lumia_b2c'`
      )
      .first<{ capi_access_token_enc: string }>();
    expect(dbRow?.capi_access_token_enc.startsWith('enc:v1:')).toBe(true);
    expect(dbRow?.capi_access_token_enc).not.toContain('EAA_META_CAPI_LIVE_TOKEN_SECRET');

    // GET /meta-config nunca expone secretos en respuesta
    const cfgRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(cfgRes.status).toBe(200);
    const cfgRaw = await cfgRes.text();
    expect(cfgRaw).not.toContain('EAA_META_CAPI_LIVE_TOKEN_SECRET');
    const cfgJson = JSON.parse(cfgRaw) as {
      config: {
        pixel_id: string;
        has_capi_token: boolean;
        capi_enabled: boolean;
        secrets_encrypted: boolean;
        capi_test_event_code: string;
      };
    };
    expect(cfgJson.config.pixel_id).toBe('998877665544332');
    expect(cfgJson.config.has_capi_token).toBe(true);
    expect(cfgJson.config.capi_enabled).toBe(true);
    expect(cfgJson.config.secrets_encrypted).toBe(true);
    expect(cfgJson.config.capi_test_event_code).toBe('TEST55110');

    // 2. Obtener etapas del pipeline de Lumia y crear contacto + negocio para ganarlo
    const pipRes = await app.fetch(
      new Request('http://localhost/api/v1/pipelines', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    const pipJson = (await pipRes.json()) as {
      pipelines: Array<{
        id: string;
        stages: Array<{ id: string; stage_type: string }>;
      }>;
    };
    const pipeline = pipJson.pipelines[0];
    const openStage = pipeline.stages.find((s) => s.stage_type === 'open')!;
    const wonStage = pipeline.stages.find((s) => s.stage_type === 'won')!;

    const contactRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          first_name: 'Sofía',
          last_name: 'Vargas',
          email: 'Sofia.Vargas@Ejemplo.pe',
          phone: '+51 988-111-222',
          source: 'META',
          utm_campaign: 'meta_glow_q4',
        }),
      }),
      env
    );
    expect(contactRes.status).toBe(201);
    const { contact } = (await contactRes.json()) as { contact: { id: string } };

    const dealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pack Glow Vitamina C',
          pipeline_id: pipeline.id,
          stage_id: openStage.id,
          primary_contact_id: contact.id,
          amount_cents: 24900,
          currency: 'PEN',
          source: 'META',
        }),
      }),
      env
    );
    expect(dealRes.status).toBe(201);
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    // Mover negocio a Ganado -> dispara Purchase real a Meta CAPI
    const moveRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: wonStage.id, position: 0 }),
      }),
      env
    );
    expect(moveRes.status).toBe(200);
    expect(sentCapiPayloads.length).toBe(1);

    const dispatched = sentCapiPayloads[0];
    expect(dispatched.auth).toBe('Bearer EAA_META_CAPI_LIVE_TOKEN_SECRET');
    expect(dispatched.body.test_event_code).toBe('TEST55110');
    const evList = dispatched.body.data as Array<{
      event_name: string;
      event_id: string;
      action_source: string;
      user_data: { em?: string[]; ph?: string[]; external_id?: string[] };
      custom_data: { value: number; currency: string; order_id: string };
    }>;
    expect(evList[0].event_name).toBe('Purchase');
    expect(evList[0].action_source).toBe('chat');
    expect(evList[0].event_id).toBe(`crm_deal_${deal.id}`);
    expect(evList[0].custom_data.value).toBe(249);
    expect(evList[0].custom_data.currency).toBe('PEN');
    expect(evList[0].user_data.em?.[0]).toBe(
      await sha256Hex('sofia.vargas@ejemplo.pe')
    );
    expect(evList[0].user_data.ph?.[0]).toBe(await sha256Hex('51988111222'));

    // Validar que GET /growth/capi refleja el envío exitoso y fbtrace_id
    const capiRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/capi', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(capiRes.status).toBe(200);
    const capiJson = (await capiRes.json()) as {
      meta_capi: { connected: boolean; pixel_id: string };
      summary: { sent_to_meta_count: number; failed_meta_count: number };
      recent_events: Array<{
        id: string;
        event_id: string;
        meta_delivery_status: string;
        meta_fbtrace_id: string | null;
      }>;
    };
    expect(capiJson.meta_capi.connected).toBe(true);
    expect(capiJson.summary.sent_to_meta_count).toBeGreaterThanOrEqual(1);
    const wonEv = capiJson.recent_events.find(
      (e) => e.event_id === `crm_deal_${deal.id}`
    );
    expect(wonEv?.meta_delivery_status).toBe('sent');
    expect(wonEv?.meta_fbtrace_id).toBe('FbTrace_1');

    // 3. Probar evento de prueba directo (`POST /test-capi`)
    const testCapiRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config/test-capi', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ value: 150 }),
      }),
      env
    );
    expect(testCapiRes.status).toBe(200);
    const testCapiJson = (await testCapiRes.json()) as {
      ok: boolean;
      fbtrace_id: string;
    };
    expect(testCapiJson.ok).toBe(true);
    expect(testCapiJson.fbtrace_id).toBe('FbTrace_2');

    // 3B. Si no hay Test Event Code (ni guardado ni enviado), test-capi debe bloquearse (400) para no ensuciar el píxel real
    await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ capi_test_event_code: '' }),
      }),
      env
    );
    const blockedTestCapi = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config/test-capi', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ value: 150 }),
      }),
      env
    );
    expect(blockedTestCapi.status).toBe(400);

    // Restaurar test code para el resto de la prueba
    await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ capi_test_event_code: 'TEST55110' }),
      }),
      env
    );

    // 4. Simular error de Meta al ganar un segundo negocio y recuperar con POST /capi/:id/retry
    failNextCapi = true;
    const deal2Res = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Kit Hidratación Retry',
          pipeline_id: pipeline.id,
          stage_id: openStage.id,
          primary_contact_id: contact.id,
          amount_cents: 18000,
          currency: 'PEN',
          source: 'META',
        }),
      }),
      env
    );
    const { deal: deal2 } = (await deal2Res.json()) as { deal: { id: string } };

    await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal2.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: wonStage.id, position: 0 }),
      }),
      env
    );

    const failedRow = await db
      .prepare(
        `SELECT id, meta_delivery_status, meta_error FROM growth_capi_events
         WHERE tenant_id = 'ten_lumia_b2c' AND event_id = ?`
      )
      .bind(`crm_deal_${deal2.id}`)
      .first<{ id: string; meta_delivery_status: string; meta_error: string }>();
    expect(failedRow?.meta_delivery_status).toBe('failed');
    expect(failedRow?.meta_error).toContain('Token expirado simulado');

    // Ahora Meta responde OK y reintentamos
    failNextCapi = false;
    const retryRes = await app.fetch(
      new Request(`http://localhost/api/v1/addons/growth/capi/${failedRow!.id}/retry`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(retryRes.status).toBe(200);
    const retryJson = (await retryRes.json()) as { ok: boolean; fbtrace_id: string };
    expect(retryJson.ok).toBe(true);
    expect(retryJson.fbtrace_id).toBe('FbTrace_4');

    const recoveredRow = await db
      .prepare(
        `SELECT meta_delivery_status, meta_error, meta_fbtrace_id FROM growth_capi_events WHERE id = ?`
      )
      .bind(failedRow!.id)
      .first<{
        meta_delivery_status: string;
        meta_error: string | null;
        meta_fbtrace_id: string | null;
      }>();
    expect(recoveredRow?.meta_delivery_status).toBe('sent');
    expect(recoveredRow?.meta_error).toBeNull();
    expect(recoveredRow?.meta_fbtrace_id).toBe('FbTrace_4');
  });

  it('verifica cuenta Meta Ads, sincroniza anuncios con upsert idempotente preservando tags manuales, genera alertas P3/P4 y corre en Cron diario', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    let syncRound = 1;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (
        url.includes('graph.facebook.com/v27.0/act_7700112233?fields=id,name,currency')
      ) {
        return new Response(
          JSON.stringify({
            id: 'act_7700112233',
            name: 'Lumia Performance Ads',
            currency: 'USD',
            account_status: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('graph.facebook.com/v27.0/act_7700112233/insights')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                ad_id: 'ad_meta_win_1',
                ad_name: 'UGC Serum Vitamina C · Hook 1',
                campaign_name: 'Conversions · Perú Q4',
                spend: syncRound === 1 ? '100.00' : '150.00',
                impressions: '10000',
                clicks: '350',
                actions: [{ action_type: 'omni_purchase', value: syncRound === 1 ? '5' : '8' }],
                action_values: [
                  { action_type: 'omni_purchase', value: syncRound === 1 ? '650.00' : '960.00' },
                ],
                video_play_actions: [{ action_type: 'video_view', value: '3200' }],
              },
              {
                ad_id: 'ad_meta_burn_2',
                ad_name: 'Carrusel Oferta Sin Ventas',
                campaign_name: 'Conversions · Perú Q4',
                spend: '125.50',
                impressions: '8000',
                clicks: '60',
                actions: [],
                action_values: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    });

    // 1. Verificar Ad Account sin prefijo act_ -> normaliza a act_7700112233
    const verifyAdsRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config/verify-ads', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ad_account_id: '7700112233',
          access_token: 'EAA_ADS_READ_TOKEN_SECRET',
        }),
      }),
      env
    );
    expect(verifyAdsRes.status).toBe(200);
    const verifyAdsJson = (await verifyAdsRes.json()) as {
      ok: boolean;
      ad_account_id: string;
      account_name: string;
      currency: string;
    };
    expect(verifyAdsJson.ok).toBe(true);
    expect(verifyAdsJson.ad_account_id).toBe('act_7700112233');
    expect(verifyAdsJson.account_name).toBe('Lumia Performance Ads');

    // 2. Sincronización manual de anuncios
    const syncRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config/sync-ads', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ date_preset: 'last_30d' }),
      }),
      env
    );
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      synced_ads: number;
      total_spend: number;
      total_purchases: number;
      total_revenue: number;
      recommendations_generated: number;
    };
    expect(syncJson.ok).toBe(true);
    expect(syncJson.synced_ads).toBe(2);
    expect(syncJson.total_spend).toBe(225.5);
    expect(syncJson.total_purchases).toBe(5);
    expect(syncJson.total_revenue).toBe(650);
    expect(syncJson.recommendations_generated).toBe(2);

    // Verificar creativos creados + métricas calculadas (Hook Rate 32%, ROAS 6.5x, CTR)
    const creativesRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/creatives?channel=META', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    const creativesJson = (await creativesRes.json()) as {
      creatives: Array<{
        id: string;
        external_ad_id: string | null;
        tag: string;
        spend: number;
        roas: number;
        hook_rate_pct: number;
        creative_format: string;
        notes: string;
      }>;
    };
    const winnerAd = creativesJson.creatives.find(
      (c) => c.external_ad_id === 'ad_meta_win_1'
    )!;
    const burnAd = creativesJson.creatives.find(
      (c) => c.external_ad_id === 'ad_meta_burn_2'
    )!;
    expect(winnerAd).toBeDefined();
    expect(winnerAd.tag).toBe('scale');
    expect(winnerAd.roas).toBe(6.5);
    expect(winnerAd.hook_rate_pct).toBe(32);
    expect(winnerAd.creative_format).toBe('Video Meta Ads');
    expect(burnAd.tag).toBe('pause');

    // 3. Usuario edita manualmente etiqueta y notas del creativo ganador
    const patchAdRes = await app.fetch(
      new Request(`http://localhost/api/v1/addons/growth/creatives/${winnerAd.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tag: 'winner',
          notes: 'Mantener activo en campaña evergreen',
        }),
      }),
      env
    );
    expect(patchAdRes.status).toBe(200);

    // 4. Cron diario vuelve a sincronizar con gasto y ventas actualizados
    syncRound = 2;
    const cronRes = await runDailyMetaAdsCron(env);
    expect(cronRes.processed).toBe(1);
    expect(cronRes.succeeded).toBe(1);
    expect(cronRes.failed).toBe(0);

    // Verificar idempotencia: sigue existiendo 1 sola fila para ad_meta_win_1, con gasto actualizado y tag/notas preservados
    const countWin = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM growth_ad_creatives
         WHERE tenant_id = 'ten_lumia_b2c' AND external_ad_id = 'ad_meta_win_1'`
      )
      .first<{ cnt: number }>();
    expect(countWin?.cnt).toBe(1);

    const updatedWin = await db
      .prepare(
        `SELECT spend, purchases, attributed_revenue, tag, notes FROM growth_ad_creatives
         WHERE tenant_id = 'ten_lumia_b2c' AND external_ad_id = 'ad_meta_win_1'`
      )
      .first<{
        spend: number;
        purchases: number;
        attributed_revenue: number;
        tag: string;
        notes: string;
      }>();
    expect(updatedWin?.spend).toBe(150);
    expect(updatedWin?.purchases).toBe(8);
    expect(updatedWin?.attributed_revenue).toBe(960);
    expect(updatedWin?.tag).toBe('winner');
    expect(updatedWin?.notes).toBe('Mantener activo en campaña evergreen');

    // Las recomendaciones P3/P4 no deben duplicarse tras re-sincronizar
    const recCounts = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM growth_recommendations
         WHERE tenant_id = 'ten_lumia_b2c'
           AND rule_code IN ('META_ADS_ZERO_PURCHASE_SPEND', 'META_ADS_SCALE_WINNER')`
      )
      .first<{ cnt: number }>();
    expect(recCounts?.cnt).toBe(2);
  });

  it('captura ctwa_clid y source_id en el primer mensaje de WhatsApp y envía Purchase como business_messaging (canal whatsapp) en PEN atribuido al anuncio', async () => {
    const { db, close } = createTestD1(true);
    closeDb = close;
    const env = { DB: db, JWT_SECRET: TEST_JWT_SECRET };
    const token = await loginAs(db, 'daniela@lumiaskincare.com');

    // Configurar WABA ID en el canal de WhatsApp del tenant
    await app.fetch(
      new Request('http://localhost/api/v1/settings/channels/WHATSAPP', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          config: { waba_id: '109482710055210' },
        }),
      }),
      env
    );

    // Insertar un creativo sincronizado con external_ad_id = 'ad_ctwa_verano_01' para validar el cruce con la venta
    await db
      .prepare(
        `INSERT INTO growth_ad_creatives (
           id, tenant_id, external_ad_id, ad_name, campaign_name, channel,
           creative_format, angle, tag, spend, impressions, clicks, hook_rate_pct,
           purchases, attributed_revenue, notes
         ) VALUES ('gad_ctwa_1', 'ten_lumia_b2c', 'ad_ctwa_verano_01', 'Reel Serum Verano · S/ 149', 'CTWA Ventas Lima', 'META', 'Video Meta Ads', 'Meta Ads Sync', 'scale', 180, 12000, 400, 35, 6, 894, '')`
      )
      .run();

    const capiBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (url.includes('graph.facebook.com/v27.0/554433221100998?fields=id,name')) {
        return new Response(
          JSON.stringify({ id: '554433221100998', name: 'Dataset WhatsApp Lumia' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('graph.facebook.com/v27.0/554433221100998/events')) {
        capiBodies.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({ events_received: 1, fbtrace_id: 'CtwaTrace_01' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    });

    // 1. Activar Meta CAPI
    const verifyRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/meta-config/verify-capi', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          pixel_id: '554433221100998',
          access_token: 'EAA_CTWA_TOKEN_SECRET',
        }),
      }),
      env
    );
    expect(verifyRes.status).toBe(200);

    // 2. Llega primer mensaje por WhatsApp desde anuncio Click-to-WhatsApp con referral.ctwa_clid + source_id
    const ctwaClidRaw = 'ARAkLkA8_CTWA_RAW_UNHASHED_CLICK_ID_9911';
    const webhookRes = await app.fetch(
      new Request('http://localhost/api/v1/webhooks/whatsapp/lumia-skincare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    contacts: [{ profile: { name: 'Lucía Paredes' }, wa_id: '51944556677' }],
                    messages: [
                      {
                        id: 'wamid.ctwa.first.001',
                        from: '51944556677',
                        type: 'text',
                        text: { body: 'Hola! Vi el anuncio del Serum de Verano S/ 149' },
                        referral: {
                          source_url: 'https://fb.me/ad_verano',
                          source_type: 'ad',
                          source_id: 'ad_ctwa_verano_01',
                          headline: 'Serum Verano · Envío gratis Lima',
                          body: 'Escríbenos por WhatsApp',
                          ctwa_clid: ctwaClidRaw,
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }),
      env
    );
    expect(webhookRes.status).toBe(200);

    // Confirmar que el contacto guardó ctwa_clid SIN hashear, ctwa_ad_id y source = 'META'
    const contactRow = await db
      .prepare(
        `SELECT id, source, ctwa_clid, ctwa_ad_id, ctwa_headline FROM contacts
         WHERE tenant_id = 'ten_lumia_b2c' AND phone = '+51944556677'`
      )
      .first<{
        id: string;
        source: string;
        ctwa_clid: string;
        ctwa_ad_id: string;
        ctwa_headline: string;
      }>();
    expect(contactRow?.source).toBe('META');
    expect(contactRow?.ctwa_clid).toBe(ctwaClidRaw);
    expect(contactRow?.ctwa_ad_id).toBe('ad_ctwa_verano_01');
    expect(contactRow?.ctwa_headline).toBe('Serum Verano · Envío gratis Lima');

    // 3. Crear negocio en PEN y moverlo a Ganado
    const pipRes = await app.fetch(
      new Request('http://localhost/api/v1/pipelines', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    const pipJson = (await pipRes.json()) as {
      pipelines: Array<{
        id: string;
        stages: Array<{ id: string; stage_type: string }>;
      }>;
    };
    const openStage = pipJson.pipelines[0].stages.find((s) => s.stage_type === 'open')!;
    const wonStage = pipJson.pipelines[0].stages.find((s) => s.stage_type === 'won')!;

    const dealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Serum Verano CTWA',
          pipeline_id: pipJson.pipelines[0].id,
          stage_id: openStage.id,
          primary_contact_id: contactRow!.id,
          amount_cents: 14900,
          currency: 'PEN',
          source: 'META',
        }),
      }),
      env
    );
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    const moveRes = await app.fetch(
      new Request(`http://localhost/api/v1/deals/${deal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: wonStage.id, position: 0 }),
      }),
      env
    );
    expect(moveRes.status).toBe(200);
    expect(capiBodies.length).toBe(1);

    // Validar payload exacto Business Messaging WhatsApp enviado a Meta v27.0
    const ev = (capiBodies[0].data as Array<Record<string, unknown>>)[0];
    expect(ev.event_name).toBe('Purchase');
    expect(ev.action_source).toBe('business_messaging');
    expect(ev.messaging_channel).toBe('whatsapp');
    const userData = ev.user_data as Record<string, unknown>;
    expect(userData.ctwa_clid).toBe(ctwaClidRaw);
    expect(userData.whatsapp_business_account_id).toBe('109482710055210');
    const customData = ev.custom_data as Record<string, unknown>;
    expect(customData.currency).toBe('PEN');
    expect(customData.value).toBe(149);

    // 4. Confirmar que GET /growth/capi cruza la venta con el nombre exacto del anuncio
    const capiRes = await app.fetch(
      new Request('http://localhost/api/v1/addons/growth/capi', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    const capiJson = (await capiRes.json()) as {
      meta_capi: { meta_api_version: string };
      summary: { ctwa_attributed_count: number; ctwa_purchase_value: number };
      recent_events: Array<{
        event_id: string;
        action_source: string;
        messaging_channel: string | null;
        ctwa_ad_id: string | null;
        ctwa_ad_name: string | null;
        ctwa_campaign_name: string | null;
      }>;
    };
    expect(capiJson.meta_capi.meta_api_version).toBe('v27.0');
    expect(capiJson.summary.ctwa_attributed_count).toBe(1);
    expect(capiJson.summary.ctwa_purchase_value).toBe(149);
    const matched = capiJson.recent_events.find(
      (e) => e.event_id === `crm_deal_${deal.id}`
    );
    expect(matched?.action_source).toBe('business_messaging');
    expect(matched?.messaging_channel).toBe('whatsapp');
    expect(matched?.ctwa_ad_id).toBe('ad_ctwa_verano_01');
    expect(matched?.ctwa_ad_name).toBe('Reel Serum Verano · S/ 149');
    expect(matched?.ctwa_campaign_name).toBe('CTWA Ventas Lima');

    // 5. Negocio originado en WEB (sin ctwa_clid) debe despachar action_source: 'website' con event_source_url y client_user_agent
    const webContactRes = await app.fetch(
      new Request('http://localhost/api/v1/contacts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          first_name: 'Carlos',
          last_name: 'Mendoza',
          email: 'carlos.web@ejemplo.pe',
          phone: '+51 955667788',
          source: 'WEB',
        }),
      }),
      env
    );
    const { contact: webContact } = (await webContactRes.json()) as {
      contact: { id: string };
    };
    const webDealRes = await app.fetch(
      new Request('http://localhost/api/v1/deals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Compra Web Directa',
          pipeline_id: pipJson.pipelines[0].id,
          stage_id: openStage.id,
          primary_contact_id: webContact.id,
          amount_cents: 19900,
          currency: 'PEN',
          source: 'WEB',
        }),
      }),
      env
    );
    const { deal: webDeal } = (await webDealRes.json()) as { deal: { id: string } };
    await app.fetch(
      new Request(`http://localhost/api/v1/deals/${webDeal.id}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ stage_id: wonStage.id, position: 0 }),
      }),
      env
    );
    expect(capiBodies.length).toBe(2);
    const webEv = (capiBodies[1].data as Array<Record<string, unknown>>)[0];
    expect(webEv.action_source).toBe('website');
    expect(typeof webEv.event_source_url).toBe('string');
    const webUserData = webEv.user_data as Record<string, unknown>;
    expect(typeof webUserData.client_user_agent).toBe('string');
  });
});
