/**
 * Despachador reutilizable de conversión Meta CAPI Purchase + Webhook personalizado.
 * Puede ejecutarse al cerrar Ganado (`capi_purchase_trigger = 'on_won'`) o únicamente
 * al confirmar la entrega real (`capi_purchase_trigger = 'on_delivered'`).
 */

import { decryptSecret, resolveSecretKeyMaterial } from './crypto';
import {
  createId,
  normalizePhoneDigits,
  sha256Hex,
  signHmacSha256Hex,
} from './ids';
import { apiLogger } from './logger';
import {
  dispatchMetaCapiEvent,
  GrowthMetaIntegrationRow,
} from './meta-growth';
import { ApiBindings } from '../types/env';

export async function dispatchDealPurchaseCapi(params: {
  env: ApiBindings;
  tenantId: string;
  dealId: string;
  capiAddonActive: boolean;
  eventTimeIso?: string | null;
  valueOverrideCents?: number | null;
  saleIdToMark?: string | null;
}): Promise<{ dispatched: boolean; metaOk?: boolean }> {
  const {
    env,
    tenantId,
    dealId,
    capiAddonActive,
    eventTimeIso,
    valueOverrideCents,
    saleIdToMark,
  } = params;

  try {
    const settings = await env.DB.prepare(
      `SELECT conversion_webhook_url, conversion_webhook_secret,
              growth_api_url, growth_tenant_id, growth_interop_secret
       FROM tenant_settings WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<{
        conversion_webhook_url: string | null;
        conversion_webhook_secret: string | null;
        growth_api_url: string | null;
        growth_tenant_id: string | null;
        growth_interop_secret: string | null;
      }>();

    if (!settings?.conversion_webhook_url && !capiAddonActive) {
      return { dispatched: false };
    }

    const dealInfo = await env.DB.prepare(
      `SELECT d.id, d.title, d.amount_cents, d.currency, d.source,
              ct.email, ct.phone, ct.utm_campaign, ct.external_lead_id,
              ct.ctwa_clid, ct.ctwa_ad_id, ct.ctwa_headline, ct.ctwa_source_url, ct.ctwa_captured_at,
              cmp.website AS company_website
       FROM deals d
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN companies cmp ON cmp.id = d.company_id AND cmp.tenant_id = d.tenant_id
       WHERE d.id = ? AND d.tenant_id = ?`
    )
      .bind(dealId, tenantId)
      .first<{
        id: string;
        title: string;
        amount_cents: number;
        currency: string;
        source: string;
        email: string | null;
        phone: string | null;
        utm_campaign: string | null;
        external_lead_id: string | null;
        ctwa_clid: string | null;
        ctwa_ad_id: string | null;
        ctwa_headline: string | null;
        ctwa_source_url: string | null;
        ctwa_captured_at: string | null;
        company_website: string | null;
      }>();

    if (!dealInfo) return { dispatched: false };

    const effectiveAmountCents =
      valueOverrideCents != null ? valueOverrideCents : dealInfo.amount_cents;
    const emailHash = dealInfo.email
      ? await sha256Hex(dealInfo.email.trim().toLowerCase())
      : null;
    const phoneDigits = normalizePhoneDigits(dealInfo.phone);
    const phoneHash = phoneDigits ? await sha256Hex(phoneDigits) : null;

    const ctwaClid = dealInfo.ctwa_clid?.trim() || null;
    const ctwaAdId = dealInfo.ctwa_ad_id?.trim() || null;
    const isCtwaWhatsapp = Boolean(ctwaClid);
    const actionSource: 'business_messaging' | 'chat' | 'website' = isCtwaWhatsapp
      ? 'business_messaging'
      : dealInfo.source === 'WEB'
        ? 'website'
        : 'chat';
    const messagingChannel = isCtwaWhatsapp ? 'whatsapp' : null;
    const eventSourceUrl =
      actionSource === 'website'
        ? dealInfo.ctwa_source_url?.trim() ||
          dealInfo.company_website?.trim() ||
          null
        : null;

    const mappedChannel =
      isCtwaWhatsapp || dealInfo.source === 'META'
        ? 'META'
        : dealInfo.source === 'GOOGLE' || dealInfo.source === 'TIKTOK'
          ? dealInfo.source
          : 'WEB';

    const payloadObj = {
      event_id: `crm_deal_${dealInfo.id}`,
      event_name: 'Purchase' as const,
      channel: mappedChannel as 'META' | 'GOOGLE' | 'TIKTOK' | 'WEB',
      source: 'CAPI_ONLY' as const,
      action_source: actionSource,
      messaging_channel: messagingChannel,
      emq_score: isCtwaWhatsapp
        ? 9.0
        : emailHash && phoneHash
          ? 8.5
          : emailHash || phoneHash
            ? 7.8
            : 7.0,
      value: Math.round((effectiveAmountCents / 100) * 100) / 100,
      currency: dealInfo.currency || 'PEN',
      event_time: eventTimeIso ?? new Date().toISOString(),
      tenant_id: tenantId,
      raw_payload: {
        deal_id: dealInfo.id,
        deal_title: dealInfo.title,
        crm_source: dealInfo.source,
        utm_campaign: dealInfo.utm_campaign,
        external_lead_id: dealInfo.external_lead_id,
        ctwa_ad_id: ctwaAdId,
        ctwa_headline: dealInfo.ctwa_headline,
        event_source_url: eventSourceUrl,
        email_hash: emailHash,
        phone_hash: phoneHash,
      },
    };

    let metaOk: boolean | undefined;

    if (capiAddonActive) {
      const capiRowId = createId('gce');
      await env.DB.prepare(
        `INSERT OR IGNORE INTO growth_capi_events (
           id, tenant_id, event_id, event_name, channel, source,
           deduplicated, emq_score, value, event_time, deal_id, raw_payload_json,
           meta_delivery_status, action_source, messaging_channel, ctwa_clid, ctwa_ad_id
         ) VALUES (?, ?, ?, 'Purchase', ?, 'CAPI_ONLY', 1, ?, ?, ?, ?, ?, 'local_only', ?, ?, ?, ?)`
      )
        .bind(
          capiRowId,
          tenantId,
          payloadObj.event_id,
          payloadObj.channel,
          payloadObj.emq_score,
          payloadObj.value,
          payloadObj.event_time,
          dealInfo.id,
          JSON.stringify(payloadObj.raw_payload),
          actionSource,
          messagingChannel,
          ctwaClid,
          ctwaAdId
        )
        .run();

      apiLogger.info('GROWTH', 'NATIVE_CAPI_PURCHASE_RECORDED', {
        tenant_id: tenantId,
        deal_id: dealId,
        value: payloadObj.value,
        action_source: actionSource,
        has_ctwa_clid: isCtwaWhatsapp,
      });

      const [metaCfg, waChannelRow] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM growth_meta_integrations WHERE tenant_id = ?`
        )
          .bind(tenantId)
          .first<GrowthMetaIntegrationRow>(),
        env.DB.prepare(
          `SELECT config_json FROM tenant_channels WHERE tenant_id = ? AND channel = 'WHATSAPP'`
        )
          .bind(tenantId)
          .first<{ config_json: string }>(),
      ]);

      let wabaId: string | null = null;
      if (waChannelRow?.config_json) {
        try {
          const parsedWa = JSON.parse(waChannelRow.config_json) as {
            waba_id?: string;
          };
          wabaId = parsedWa.waba_id?.trim() || null;
        } catch {
          wabaId = null;
        }
      }

      if (
        metaCfg &&
        metaCfg.capi_enabled === 1 &&
        metaCfg.pixel_id &&
        metaCfg.capi_access_token_enc
      ) {
        const keyMaterial = resolveSecretKeyMaterial(env);
        const capiToken = await decryptSecret(
          metaCfg.capi_access_token_enc,
          keyMaterial
        ).catch(() => null);

        if (capiToken) {
          const extIdHash = dealInfo.external_lead_id
            ? await sha256Hex(dealInfo.external_lead_id.trim())
            : await sha256Hex(dealInfo.id);
          const metaRes = await dispatchMetaCapiEvent({
            pixelId: metaCfg.pixel_id,
            accessToken: capiToken,
            testEventCode: metaCfg.capi_test_event_code,
            eventName: 'Purchase',
            eventId: payloadObj.event_id,
            eventTimeIso: payloadObj.event_time,
            value: payloadObj.value,
            currency: payloadObj.currency,
            actionSource,
            eventSourceUrl,
            ctwaClid,
            whatsappBusinessAccountId: wabaId,
            emailHash,
            phoneHash,
            externalIdHash: extIdHash,
            orderId: dealInfo.id,
            contentName: dealInfo.title,
            utmCampaign: dealInfo.utm_campaign,
          });
          metaOk = metaRes.ok;

          await env.DB.batch([
            env.DB.prepare(
              `UPDATE growth_capi_events
               SET meta_delivery_status = ?,
                   meta_fbtrace_id = ?,
                   meta_error = ?,
                   dispatched_at = datetime('now')
               WHERE tenant_id = ? AND event_id = ?`
            ).bind(
              metaRes.ok ? 'sent' : 'failed',
              metaRes.fbtrace_id ?? null,
              metaRes.error ?? null,
              tenantId,
              payloadObj.event_id
            ),
            env.DB.prepare(
              `UPDATE growth_meta_integrations
               SET last_capi_sent_at = CASE WHEN ? = 1 THEN datetime('now') ELSE last_capi_sent_at END,
                   last_capi_error = ?,
                   updated_at = datetime('now')
               WHERE tenant_id = ?`
            ).bind(metaRes.ok ? 1 : 0, metaRes.error ?? null, tenantId),
          ]);

          apiLogger.info('GROWTH', 'META_CAPI_LIVE_DISPATCHED', {
            tenant_id: tenantId,
            deal_id: dealId,
            action_source: metaRes.action_source ?? actionSource,
            ok: metaRes.ok,
            fbtrace_id: metaRes.fbtrace_id ?? null,
          });
        }
      }
    }

    if (settings?.conversion_webhook_url) {
      const payload = JSON.stringify(payloadObj);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (settings.conversion_webhook_secret) {
        const sig = await signHmacSha256Hex(
          payload,
          settings.conversion_webhook_secret
        );
        headers['X-Enton-Signature'] = `sha256=${sig}`;
      }

      const res = await fetch(settings.conversion_webhook_url, {
        method: 'POST',
        headers,
        body: payload,
      });

      apiLogger.info('BRIDGE', 'CONVERSION_WEBHOOK_DISPATCHED', {
        tenant_id: tenantId,
        deal_id: dealId,
        status: res.status,
      });
    }

    if (saleIdToMark) {
      await env.DB.prepare(
        `UPDATE deal_offer_sales SET capi_dispatched = 1 WHERE id = ? AND tenant_id = ?`
      )
        .bind(saleIdToMark, tenantId)
        .run();
    } else {
      await env.DB.prepare(
        `UPDATE deal_offer_sales SET capi_dispatched = 1 WHERE deal_id = ? AND tenant_id = ?`
      )
        .bind(dealId, tenantId)
        .run();
    }

    return { dispatched: true, metaOk };
  } catch (err) {
    apiLogger.warn('BRIDGE', 'CONVERSION_WEBHOOK_FAILED', {
      tenant_id: tenantId,
      deal_id: dealId,
      message: err instanceof Error ? err.message : String(err),
    });
    return { dispatched: false };
  }
}
