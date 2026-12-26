/**
 * Integración oficial Meta Conversions API (CAPI Business Messaging + CRM) +
 * Meta Marketing API (Ads Insights) — Graph API v27.0 — 100% nativa en
 * Cloudflare Workers + D1 con tokens cifrados AES-256-GCM.
 */

import { decryptSecret, resolveSecretKeyMaterial } from './crypto';
import { createId } from './ids';
import { apiLogger } from './logger';
import { META_GRAPH_BASE } from './meta-constants';
import { syncProfitabilityRecommendations } from './profitability-insights';

export const META_GROWTH_GRAPH_BASE = META_GRAPH_BASE;

export interface GrowthMetaIntegrationRow {
  tenant_id: string;
  pixel_id: string | null;
  capi_access_token_enc: string | null;
  capi_test_event_code: string | null;
  capi_enabled: number;
  ad_account_id: string | null;
  ads_access_token_enc: string | null;
  ads_account_name: string | null;
  ads_currency: string | null;
  ads_fx_rate_to_tenant?: number | null;
  last_ads_sync_preset?: string | null;
  ads_sync_enabled: number;
  last_capi_sent_at: string | null;
  last_capi_error: string | null;
  last_ads_sync_at: string | null;
  last_ads_sync_status: string | null;
  last_ads_sync_summary: string | null;
}

export type MetaCapiActionSource = 'business_messaging' | 'chat' | 'website';

export interface MetaCapiDispatchResult {
  ok: boolean;
  action_source?: MetaCapiActionSource;
  messaging_channel?: 'whatsapp' | null;
  events_received?: number;
  fbtrace_id?: string | null;
  error?: string | null;
}

export interface MetaAdsSyncResult {
  ok: boolean;
  synced_ads: number;
  total_spend: number;
  total_purchases: number;
  total_revenue: number;
  recommendations_generated: number;
  error?: string;
}

export function normalizeAdAccountId(raw: string): string {
  const cleaned = raw.trim().replace(/^act_/i, '');
  return cleaned ? `act_${cleaned}` : '';
}

function parseIsoToUnixSeconds(iso?: string | null): number {
  if (!iso) return Math.floor(Date.now() / 1000);
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000);
}

/**
 * Verifica Pixel / Dataset ID + Access Token contra Meta Graph API.
 */
export async function verifyMetaPixelConnection(params: {
  pixelId: string;
  accessToken: string;
}): Promise<{ ok: boolean; pixel_id?: string; pixel_name?: string; error?: string }> {
  const pixelId = params.pixelId.trim();
  const token = params.accessToken.trim();
  if (!pixelId || !token) {
    return {
      ok: false,
      error: 'Ingresa el Pixel / Dataset ID y el Access Token de Meta CAPI.',
    };
  }

  try {
    const res = await fetch(
      `${META_GROWTH_GRAPH_BASE}/${encodeURIComponent(pixelId)}?fields=id,name`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        error:
          json.error?.message ||
          `Meta rechazó el Pixel o Token (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      pixel_id: json.id ?? pixelId,
      pixel_name: json.name,
    };
  } catch {
    return {
      ok: false,
      error: 'No se pudo conectar con graph.facebook.com para verificar el Pixel.',
    };
  }
}

/**
 * Envía un evento real a Meta Conversions API (`POST /{pixel_id}/events`).
 * - Cuando existe `ctwaClid` (lead de anuncio Click-to-WhatsApp), envía con
 *   `action_source: "business_messaging"` y `messaging_channel: "whatsapp"`
 *   pasando `ctwa_clid` y `whatsapp_business_account_id` SIN hashear, para que
 *   Meta atribuya la venta al anuncio exacto y optimice el costo por compra.
 * - Si viene de web (`actionSource: "website"`), envía `action_source: "website"`
 *   con `event_source_url` y `client_user_agent`.
 * - Para ventas por chat sin anuncio (WhatsApp/IG orgánico o seguimiento manual),
 *   envía `action_source: "chat"` con teléfono/email hasheados en SHA-256.
 */
export async function dispatchMetaCapiEvent(params: {
  pixelId: string;
  accessToken: string;
  testEventCode?: string | null;
  eventName: 'Purchase' | 'InitiateCheckout' | 'AddToCart' | 'ViewContent';
  eventId: string;
  eventTimeIso?: string | null;
  value: number;
  currency: string;
  actionSource?: MetaCapiActionSource;
  eventSourceUrl?: string | null;
  clientUserAgent?: string | null;
  ctwaClid?: string | null;
  whatsappBusinessAccountId?: string | null;
  emailHash?: string | null;
  phoneHash?: string | null;
  externalIdHash?: string | null;
  orderId?: string | null;
  contentName?: string | null;
  utmCampaign?: string | null;
}): Promise<MetaCapiDispatchResult> {
  const pixelId = params.pixelId.trim();
  const token = params.accessToken.trim();
  if (!pixelId || !token) {
    return {
      ok: false,
      error: 'Falta Pixel ID o Access Token de Meta CAPI.',
    };
  }

  const rawCtwaClid = params.ctwaClid?.trim() || null;
  const rawWabaId = params.whatsappBusinessAccountId?.trim() || null;
  const isBusinessMessaging = Boolean(rawCtwaClid);
  const actionSource: MetaCapiActionSource = isBusinessMessaging
    ? 'business_messaging'
    : params.actionSource === 'website'
      ? 'website'
      : 'chat';
  const messagingChannel: 'whatsapp' | null = isBusinessMessaging
    ? 'whatsapp'
    : null;

  const userData: Record<string, unknown> = {};
  if (rawCtwaClid) {
    // Regla oficial Meta Business Messaging: ctwa_clid y WABA ID van en texto plano (SIN SHA-256)
    userData.ctwa_clid = rawCtwaClid;
    if (rawWabaId) {
      userData.whatsapp_business_account_id = rawWabaId;
    }
  }
  if (params.emailHash) userData.em = [params.emailHash];
  if (params.phoneHash) userData.ph = [params.phoneHash];
  if (params.externalIdHash) userData.external_id = [params.externalIdHash];
  if (actionSource === 'website') {
    userData.client_user_agent =
      params.clientUserAgent?.trim() || 'EntonSuite-CAPI/1.0';
  }

  const customData: Record<string, unknown> = {
    currency: (params.currency || 'PEN').toUpperCase(),
    value: Math.round((Number(params.value) || 0) * 100) / 100,
  };
  if (params.orderId) customData.order_id = params.orderId;
  if (params.contentName) customData.content_name = params.contentName;
  if (params.utmCampaign) customData.utm_campaign = params.utmCampaign;

  const eventObj: Record<string, unknown> = {
    event_name: params.eventName,
    event_time: parseIsoToUnixSeconds(params.eventTimeIso),
    event_id: params.eventId,
    action_source: actionSource,
    user_data: userData,
    custom_data: customData,
  };
  if (messagingChannel) {
    eventObj.messaging_channel = messagingChannel;
  }
  if (actionSource === 'website') {
    eventObj.event_source_url =
      params.eventSourceUrl?.trim() || 'https://entonsuite.monniagency.com';
  }

  const bodyObj: Record<string, unknown> = {
    data: [eventObj],
  };

  if (params.testEventCode?.trim()) {
    bodyObj.test_event_code = params.testEventCode.trim();
  }

  try {
    const res = await fetch(
      `${META_GROWTH_GRAPH_BASE}/${encodeURIComponent(pixelId)}/events`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyObj),
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      events_received?: number;
      fbtrace_id?: string;
      error?: { message?: string; error_user_msg?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        action_source: actionSource,
        messaging_channel: messagingChannel,
        fbtrace_id: json.fbtrace_id ?? null,
        error:
          json.error?.error_user_msg ||
          json.error?.message ||
          `Meta CAPI HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      action_source: actionSource,
      messaging_channel: messagingChannel,
      events_received: Number(json.events_received ?? 1),
      fbtrace_id: json.fbtrace_id ?? null,
      error: null,
    };
  } catch {
    return {
      ok: false,
      action_source: actionSource,
      messaging_channel: messagingChannel,
      error: 'Error de red enviando evento a Meta Conversions API.',
    };
  }
}

/**
 * Verifica una cuenta publicitaria (`act_...`) en Meta Marketing API.
 */
export async function verifyMetaAdAccount(params: {
  adAccountId: string;
  accessToken: string;
}): Promise<{
  ok: boolean;
  ad_account_id?: string;
  account_name?: string;
  currency?: string;
  error?: string;
}> {
  const actId = normalizeAdAccountId(params.adAccountId);
  const token = params.accessToken.trim();
  if (!actId || !token) {
    return {
      ok: false,
      error: 'Ingresa el Ad Account ID (ej. act_123456) y un Access Token válido.',
    };
  }

  try {
    const res = await fetch(
      `${META_GROWTH_GRAPH_BASE}/${encodeURIComponent(
        actId
      )}?fields=id,name,currency,account_status`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      currency?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        error:
          json.error?.message ||
          `Meta Marketing API rechazó la cuenta publicitaria (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      ad_account_id: json.id ?? actId,
      account_name: json.name ?? actId,
      currency: json.currency ?? 'USD',
    };
  } catch {
    return {
      ok: false,
      error: 'Error de red verificando cuenta publicitaria en Meta.',
    };
  }
}

interface MetaInsightAction {
  action_type?: string;
  value?: string | number;
}

interface MetaAdInsightRow {
  ad_id?: string;
  ad_name?: string;
  campaign_name?: string;
  spend?: string | number;
  impressions?: string | number;
  clicks?: string | number;
  actions?: MetaInsightAction[];
  action_values?: MetaInsightAction[];
  video_play_actions?: MetaInsightAction[];
}

const PURCHASE_ACTION_PRIORITY = [
  'omni_purchase',
  'purchase',
  'offsite_conversion.fb_pixel_purchase',
  'onsite_conversion.purchase',
];

function extractPriorityActionValue(list?: MetaInsightAction[]): number {
  if (!Array.isArray(list) || list.length === 0) return 0;
  for (const key of PURCHASE_ACTION_PRIORITY) {
    const found = list.find((a) => a.action_type === key);
    if (found && Number.isFinite(Number(found.value))) {
      return Number(found.value);
    }
  }
  return 0;
}

function extractVideoPlayCount(list?: MetaInsightAction[]): number {
  if (!Array.isArray(list) || list.length === 0) return 0;
  const preferred = list.find((a) => a.action_type === 'video_view');
  if (preferred && Number.isFinite(Number(preferred.value))) {
    return Number(preferred.value);
  }
  const first = list.find((a) => Number.isFinite(Number(a.value)));
  return first ? Number(first.value) : 0;
}

function classifyAdInitialTag(params: {
  spend: number;
  impressions: number;
  clicks: number;
  purchases: number;
  revenue: number;
}): 'winner' | 'fatigue' | 'pause' | 'scale' | 'testing' {
  const roas = params.spend > 0 ? params.revenue / params.spend : 0;
  const ctr = params.impressions > 0 ? (params.clicks / params.impressions) * 100 : 0;
  if (params.purchases >= 3 && roas >= 3.5) return 'scale';
  if (params.purchases >= 2 && roas >= 2.2) return 'winner';
  if (params.spend >= 80 && params.purchases === 0) return 'pause';
  if (params.spend >= 50 && ctr > 0 && ctr < 0.8) return 'fatigue';
  return 'testing';
}

/**
 * Sincroniza anuncios y gasto real desde Meta Marketing API hacia `growth_ad_creatives`
 * y genera recomendaciones automáticas P3/P4 basadas en rendimiento real.
 */
export async function syncTenantMetaAds(params: {
  db: D1Database;
  tenantId: string;
  keyMaterial: string | null;
  datePreset?: 'last_7d' | 'last_30d' | 'this_month';
}): Promise<MetaAdsSyncResult> {
  const { db, tenantId, keyMaterial } = params;
  const datePreset = params.datePreset ?? 'last_30d';

  const cfg = await db
    .prepare(`SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`)
    .bind(tenantId)
    .first<GrowthMetaIntegrationRow>();

  if (!cfg?.ad_account_id) {
    return {
      ok: false,
      synced_ads: 0,
      total_spend: 0,
      total_purchases: 0,
      total_revenue: 0,
      recommendations_generated: 0,
      error: 'Configura tu Ad Account ID de Meta Ads antes de sincronizar.',
    };
  }

  const encryptedToken = cfg.ads_access_token_enc || cfg.capi_access_token_enc;
  const token = await decryptSecret(encryptedToken, keyMaterial).catch(() => null);
  if (!token) {
    return {
      ok: false,
      synced_ads: 0,
      total_spend: 0,
      total_purchases: 0,
      total_revenue: 0,
      recommendations_generated: 0,
      error: 'No hay Access Token válido configurado para Meta Ads.',
    };
  }

  const actId = normalizeAdAccountId(cfg.ad_account_id);
  const url = `${META_GROWTH_GRAPH_BASE}/${encodeURIComponent(
    actId
  )}/insights?level=ad&date_preset=${encodeURIComponent(
    datePreset
  )}&fields=ad_id,ad_name,campaign_name,spend,impressions,clicks,actions,action_values,video_play_actions&limit=100`;

  let rows: MetaAdInsightRow[] = [];
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await res.json().catch(() => ({}))) as {
      data?: MetaAdInsightRow[];
      error?: { message?: string };
    };
    if (!res.ok) {
      const errMsg =
        json.error?.message || `Meta Insights HTTP ${res.status}`;
      await db
        .prepare(
          `UPDATE growth_meta_integrations
           SET last_ads_sync_at = datetime('now'),
               last_ads_sync_status = 'error',
               last_ads_sync_summary = ?,
               updated_at = datetime('now')
           WHERE tenant_id = ?`
        )
        .bind(errMsg.slice(0, 300), tenantId)
        .run();
      return {
        ok: false,
        synced_ads: 0,
        total_spend: 0,
        total_purchases: 0,
        total_revenue: 0,
        recommendations_generated: 0,
        error: errMsg,
      };
    }
    rows = json.data ?? [];
  } catch {
    return {
      ok: false,
      synced_ads: 0,
      total_spend: 0,
      total_purchases: 0,
      total_revenue: 0,
      recommendations_generated: 0,
      error: 'Error de red consultando Meta Marketing API.',
    };
  }

  let totalSpend = 0;
  let totalPurchases = 0;
  let totalRevenue = 0;
  let syncedAds = 0;
  let recsGenerated = 0;

  const existingRes = await db
    .prepare(
      `SELECT id, external_ad_id, tag, notes FROM growth_ad_creatives
       WHERE tenant_id = ? AND external_ad_id IS NOT NULL`
    )
    .bind(tenantId)
    .all<{ id: string; external_ad_id: string; tag: string; notes: string }>();

  const existingMap = new Map(
    existingRes.results.map((r) => [r.external_ad_id, r])
  );

  const stmts: D1PreparedStatement[] = [];
  const seenExtIds = new Set<string>();
  const pauseCandidates: Array<{ adName: string; spend: number }> = [];
  const scaleCandidates: Array<{ adName: string; roas: number; purchases: number }> = [];

  for (const r of rows) {
    const extId = r.ad_id?.trim();
    if (!extId) continue;
    seenExtIds.add(extId);

    const adName = r.ad_name?.trim() || `Anuncio ${extId}`;
    const campaignName = r.campaign_name?.trim() || 'Campaña Meta';
    const spend = Math.round((Number(r.spend) || 0) * 100) / 100;
    const impressions = Math.max(0, Math.round(Number(r.impressions) || 0));
    const clicks = Math.max(0, Math.round(Number(r.clicks) || 0));
    const purchases = Math.max(
      0,
      Math.round(extractPriorityActionValue(r.actions))
    );
    const revenue =
      Math.round(extractPriorityActionValue(r.action_values) * 100) / 100;
    const videoPlays = extractVideoPlayCount(r.video_play_actions);
    const hookRatePct =
      impressions > 0 && videoPlays > 0
        ? Math.min(100, Math.round((videoPlays / impressions) * 1000) / 10)
        : 0;
    const format = videoPlays > 0 ? 'Video Meta Ads' : 'Imagen / Carrusel';

    totalSpend += spend;
    totalPurchases += purchases;
    totalRevenue += revenue;
    syncedAds++;

    const autoTag = classifyAdInitialTag({
      spend,
      impressions,
      clicks,
      purchases,
      revenue,
    });
    const roas = spend > 0 ? Math.round((revenue / spend) * 100) / 100 : 0;

    if (autoTag === 'pause') {
      pauseCandidates.push({ adName, spend });
    } else if (autoTag === 'scale') {
      scaleCandidates.push({ adName, roas, purchases });
    }

    const prev = existingMap.get(extId);
    if (prev) {
      // Preserva las notas y etiquetas manuales previas del equipo de medios
      stmts.push(
        db
          .prepare(
            `UPDATE growth_ad_creatives
             SET ad_name = ?, campaign_name = ?, creative_format = ?,
                 spend = ?, impressions = ?, clicks = ?, hook_rate_pct = ?,
                 purchases = ?, attributed_revenue = ?, updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ?`
          )
          .bind(
            adName,
            campaignName,
            format,
            spend,
            impressions,
            clicks,
            hookRatePct,
            purchases,
            revenue,
            prev.id,
            tenantId
          )
      );
    } else {
      stmts.push(
        db
          .prepare(
            `INSERT INTO growth_ad_creatives (
               id, tenant_id, external_ad_id, ad_name, campaign_name, channel,
               creative_format, angle, tag, spend, impressions, clicks,
               hook_rate_pct, purchases, attributed_revenue, notes
             ) VALUES (?, ?, ?, ?, ?, 'META', ?, 'Meta Ads Sync', ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            createId('gad'),
            tenantId,
            extId,
            adName,
            campaignName,
            format,
            autoTag,
            spend,
            impressions,
            clicks,
            hookRatePct,
            purchases,
            revenue,
            `Sincronizado automáticamente desde Meta Ads (${datePreset}).`
          )
      );
    }
  }

  // Generar hasta 2 recomendaciones accionables basadas en anuncios reales (si no existen pendientes iguales)
  if (pauseCandidates.length > 0) {
    const worst = pauseCandidates.sort((a, b) => b.spend - a.spend)[0];
    const existsRec = await db
      .prepare(
        `SELECT id FROM growth_recommendations
         WHERE tenant_id = ? AND rule_code = 'META_ADS_ZERO_PURCHASE_SPEND' AND status = 'pending' LIMIT 1`
      )
      .bind(tenantId)
      .first();
    if (!existsRec) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO growth_recommendations (
               id, tenant_id, rule_code, priority_tier, tier_label, severity,
               title, summary, recommended_action, channel, entity_ref, status
             ) VALUES (?, ?, 'META_ADS_ZERO_PURCHASE_SPEND', 3, 'Ganancia y Anuncios', 'high', ?, ?, ?, 'META', ?, 'pending')`
          )
          .bind(
            createId('grec'),
            tenantId,
            `Pausar anuncio sin compras: ${worst.adName}`,
            `Este anuncio consumió ${worst.spend.toFixed(2)} ${cfg.ads_currency || 'USD'} en ${datePreset} con 0 compras atribuidas en Meta Ads.`,
            'Pausa este creativo o redirige su presupuesto hacia tus anuncios ganadores.',
            worst.adName
          )
      );
      recsGenerated++;
    }
  }

  if (scaleCandidates.length > 0) {
    const best = scaleCandidates.sort((a, b) => b.roas - a.roas)[0];
    const existsRec = await db
      .prepare(
        `SELECT id FROM growth_recommendations
         WHERE tenant_id = ? AND rule_code = 'META_ADS_SCALE_WINNER' AND status = 'pending' LIMIT 1`
      )
      .bind(tenantId)
      .first();
    if (!existsRec) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO growth_recommendations (
               id, tenant_id, rule_code, priority_tier, tier_label, severity,
               title, summary, recommended_action, channel, entity_ref, status
             ) VALUES (?, ?, 'META_ADS_SCALE_WINNER', 4, 'Crecimiento y Escala', 'opportunity', ?, ?, ?, 'META', ?, 'pending')`
          )
          .bind(
            createId('grec'),
            tenantId,
            `Escalar creativo ganador: ${best.adName} (${best.roas}x ROAS)`,
            `Acumula ${best.purchases} compras con ROAS ${best.roas}x en ${datePreset}.`,
            'Incrementa el presupuesto un 20% cada 48 h vigilando que el CPA se mantenga debajo de tu tope.',
            best.adName
          )
      );
      recsGenerated++;
    }
  }

  // Limpiar gasto/métricas de anuncios Meta previos que ya no tuvieron actividad en el periodo sincronizado
  for (const [extId, prev] of existingMap.entries()) {
    if (!seenExtIds.has(extId)) {
      stmts.push(
        db
          .prepare(
            `UPDATE growth_ad_creatives
             SET spend = 0, impressions = 0, clicks = 0, purchases = 0,
                 attributed_revenue = 0, updated_at = datetime('now')
             WHERE id = ? AND tenant_id = ? AND channel = 'META'`
          )
          .bind(prev.id, tenantId)
      );
    }
  }

  totalSpend = Math.round(totalSpend * 100) / 100;
  totalRevenue = Math.round(totalRevenue * 100) / 100;
  const summaryText = `${syncedAds} anuncios · Gasto ${totalSpend.toFixed(2)} · ${totalPurchases} compras (${datePreset})`;

  stmts.push(
    db
      .prepare(
        `UPDATE growth_meta_integrations
         SET last_ads_sync_at = datetime('now'),
             last_ads_sync_status = 'ok',
             last_ads_sync_summary = ?,
             last_ads_sync_preset = ?,
             updated_at = datetime('now')
         WHERE tenant_id = ?`
      )
      .bind(summaryText, datePreset, tenantId)
  );

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  // Cruzar inmediatamente con ventas reales de Rentabilidad (IGV, COGS, devoluciones, stock) para generar alertas P1–P4
  const profitInsights = await syncProfitabilityRecommendations(
    db,
    tenantId
  ).catch(() => null);
  if (profitInsights) {
    recsGenerated += profitInsights.generated_count;
  }

  apiLogger.info('GROWTH', 'META_ADS_SYNCED', {
    tenant_id: tenantId,
    synced_ads: syncedAds,
    total_spend: totalSpend,
    total_purchases: totalPurchases,
    recommendations_generated: recsGenerated,
  });

  return {
    ok: true,
    synced_ads: syncedAds,
    total_spend: totalSpend,
    total_purchases: totalPurchases,
    total_revenue: totalRevenue,
    recommendations_generated: recsGenerated,
  };
}

/**
 * Cron diario en Cloudflare Workers (`0 7 * * *`): sincroniza automáticamente
 * Meta Ads para todas las empresas con `ads_sync_enabled = 1` y EntonGrowth activo.
 */
export async function runDailyMetaAdsCron(env: {
  DB: D1Database;
  JWT_SECRET?: string;
  ENCRYPTION_KEY?: string;
}): Promise<{ processed: number; succeeded: number; failed: number }> {
  const keyMaterial = resolveSecretKeyMaterial(env);
  const { results } = await env.DB.prepare(
    `SELECT gmi.tenant_id
     FROM growth_meta_integrations gmi
     JOIN tenants t ON t.id = gmi.tenant_id AND t.status != 'suspended'
     LEFT JOIN tenant_extensions te ON te.tenant_id = gmi.tenant_id AND te.extension_id = 'ext_entongrowth'
     WHERE gmi.ads_sync_enabled = 1
       AND gmi.ad_account_id IS NOT NULL
       AND (te.status IN ('active', 'trial') OR instr(t.enabled_modules, '"growth"') > 0)`
  ).all<{ tenant_id: string }>();

  let succeeded = 0;
  let failed = 0;
  for (const row of results) {
    const res = await syncTenantMetaAds({
      db: env.DB,
      tenantId: row.tenant_id,
      keyMaterial,
      datePreset: 'last_30d',
    });
    if (res.ok) succeeded++;
    else failed++;
  }

  apiLogger.info('GROWTH', 'DAILY_META_ADS_CRON_DONE', {
    processed: results.length,
    succeeded,
    failed,
  });

  return { processed: results.length, succeeded, failed };
}
