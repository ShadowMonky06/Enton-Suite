import { decryptSecret } from './crypto';
import { signHmacSha256Hex } from './ids';
import { sendMetaInstagramMessage } from './instagram-meta';
import { apiLogger } from './logger';
import {
  MetaAttachmentSendPayload,
  MetaTemplateSendPayload,
  sendMetaWhatsAppMessage,
  sendMetaWhatsAppReaction,
} from './whatsapp-meta';

export interface TenantChannelRow {
  id: string;
  tenant_id: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'INSTAGRAM' | 'WEBCHAT';
  provider:
    | 'WHATSAPP_CLOUD'
    | 'RESEND_EMAIL'
    | 'META_MESSAGING'
    | 'CUSTOM_WEBHOOK'
    | 'SANDBOX';
  status: 'connected' | 'sandbox' | 'disconnected';
  display_name: string;
  external_id: string | null;
  webhook_secret: string;
  verify_token: string;
  config_json: string;
}

export interface DispatchResult {
  deliveryStatus: 'sent' | 'failed';
  externalMessageId: string | null;
  errorMessage: string | null;
  mode: 'live' | 'sandbox';
}

export async function dispatchOutboundMessage(params: {
  channelConfig: TenantChannelRow | null;
  secretKeyMaterial: string | null;
  recipientPhone: string | null;
  recipientEmail: string | null;
  externalThreadId: string | null;
  subject: string | null;
  body: string;
  template?: MetaTemplateSendPayload;
  attachment?: MetaAttachmentSendPayload;
  replyToExternalMessageId?: string | null;
  conversationId: string;
  messageId: string;
}): Promise<DispatchResult> {
  const cfg = params.channelConfig;
  if (!cfg || cfg.provider === 'SANDBOX' || cfg.status !== 'connected') {
    return {
      deliveryStatus: 'sent',
      externalMessageId: `sandbox_${params.messageId}`,
      errorMessage: null,
      mode: 'sandbox',
    };
  }

  let parsedConfig: Record<string, string> = {};
  try {
    parsedConfig = JSON.parse(cfg.config_json || '{}') as Record<string, string>;
  } catch {
    parsedConfig = {};
  }

  // 1. WhatsApp Cloud API (Meta Graph v27.0 — texto, adjuntos, BSUID y plantillas aprobadas)
  if (cfg.provider === 'WHATSAPP_CLOUD') {
    const phoneNumberId = cfg.external_id?.trim() ?? '';
    let accessToken = '';
    try {
      accessToken =
        (await decryptSecret(parsedConfig.access_token, params.secretKeyMaterial)) ??
        '';
    } catch (err) {
      apiLogger.error('INBOX', 'WHATSAPP_TOKEN_DECRYPT_FAILED', {
        tenant_id: cfg.tenant_id,
        message: err instanceof Error ? err.message : String(err),
      });
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage:
          'No se pudo descifrar el Access Token de WhatsApp. Vuelve a guardarlo en Configuración → Canales.',
        mode: 'live',
      };
    }

    const result = await sendMetaWhatsAppMessage({
      phoneNumberId,
      accessToken,
      recipientPhone: params.recipientPhone || params.externalThreadId || '',
      body: params.body,
      template: params.template,
      attachment: params.attachment,
      replyToExternalMessageId: params.replyToExternalMessageId,
    });

    return {
      deliveryStatus: result.ok ? 'sent' : 'failed',
      externalMessageId: result.externalMessageId,
      errorMessage: result.errorMessage,
      mode: 'live',
    };
  }

  // 2. Resend Email API (ideal para respuestas B2B / B2C por correo)
  if (cfg.provider === 'RESEND_EMAIL') {
    let apiKey = '';
    try {
      apiKey =
        (await decryptSecret(parsedConfig.api_key, params.secretKeyMaterial)) ?? '';
    } catch {
      apiKey = '';
    }
    const fromEmail =
      parsedConfig.from_email?.trim() || cfg.external_id?.trim();
    const toEmail = params.recipientEmail?.trim();

    if (!apiKey || !fromEmail || !toEmail) {
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage:
          'Falta API Key de Resend, remitente (from_email) o correo del contacto.',
        mode: 'live',
      };
    }

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [toEmail],
          subject: params.subject || 'Seguimiento comercial',
          text: params.body,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!res.ok) {
        return {
          deliveryStatus: 'failed',
          externalMessageId: null,
          errorMessage: json.message || `Email HTTP ${res.status}`,
          mode: 'live',
        };
      }

      return {
        deliveryStatus: 'sent',
        externalMessageId: json.id ?? null,
        errorMessage: null,
        mode: 'live',
      };
    } catch {
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage: 'Error de red al despachar correo electrónico.',
        mode: 'live',
      };
    }
  }

  // 3. Instagram DM real (Meta Messaging API / Graph API)
  if (
    cfg.provider === 'META_MESSAGING' &&
    cfg.channel === 'INSTAGRAM' &&
    cfg.external_id?.trim() &&
    parsedConfig.access_token
  ) {
    let igToken = '';
    try {
      igToken =
        (await decryptSecret(
          parsedConfig.access_token,
          params.secretKeyMaterial
        )) ?? '';
    } catch {
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage:
          'No se pudo descifrar el Access Token de Instagram. Vuelve a guardarlo en Configuración → Canales.',
        mode: 'live',
      };
    }

    const igRes = await sendMetaInstagramMessage({
      accountId: cfg.external_id.trim(),
      accessToken: igToken,
      recipientIgsid: params.externalThreadId || '',
      body: params.body,
      attachment: params.attachment,
    });

    return {
      deliveryStatus: igRes.ok ? 'sent' : 'failed',
      externalMessageId: igRes.externalMessageId,
      errorMessage: igRes.errorMessage,
      mode: 'live',
    };
  }

  // 4. Webhook saliente genérico (n8n / Make / Evolution API / Webchat)
  if (cfg.provider === 'CUSTOM_WEBHOOK' || cfg.provider === 'META_MESSAGING') {
    const webhookUrl = parsedConfig.outbound_webhook_url?.trim();
    if (!webhookUrl) {
      return {
        deliveryStatus: 'sent',
        externalMessageId: `sandbox_${params.messageId}`,
        errorMessage: null,
        mode: 'sandbox',
      };
    }

    const payload = JSON.stringify({
      event: 'inbox.message.outbound',
      channel: cfg.channel,
      conversation_id: params.conversationId,
      message_id: params.messageId,
      to_phone: params.recipientPhone,
      to_email: params.recipientEmail,
      external_thread_id: params.externalThreadId,
      subject: params.subject,
      body: params.body,
      sent_at: new Date().toISOString(),
    });

    try {
      const signature = await signHmacSha256Hex(payload, cfg.webhook_secret);
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Enton-Signature': `sha256=${signature}`,
        },
        body: payload,
      });

      if (!res.ok) {
        return {
          deliveryStatus: 'failed',
          externalMessageId: null,
          errorMessage: `Webhook saliente respondió HTTP ${res.status}`,
          mode: 'live',
        };
      }

      return {
        deliveryStatus: 'sent',
        externalMessageId: `wh_${params.messageId}`,
        errorMessage: null,
        mode: 'live',
      };
    } catch {
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage: 'Error de red enviando al webhook saliente.',
        mode: 'live',
      };
    }
  }

  return {
    deliveryStatus: 'sent',
    externalMessageId: `sandbox_${params.messageId}`,
    errorMessage: null,
    mode: 'sandbox',
  };
}

export async function dispatchOutboundReaction(params: {
  channelConfig: TenantChannelRow | null;
  secretKeyMaterial: string | null;
  recipientPhone: string | null;
  externalThreadId: string | null;
  targetExternalMessageId: string | null;
  emoji: string;
}): Promise<{ ok: boolean; mode: 'live' | 'sandbox'; errorMessage: string | null }> {
  const cfg = params.channelConfig;
  if (
    !cfg ||
    cfg.provider !== 'WHATSAPP_CLOUD' ||
    cfg.status !== 'connected' ||
    !params.targetExternalMessageId ||
    params.targetExternalMessageId.startsWith('sandbox_')
  ) {
    return { ok: true, mode: 'sandbox', errorMessage: null };
  }

  let parsedConfig: Record<string, string> = {};
  try {
    parsedConfig = JSON.parse(cfg.config_json || '{}') as Record<string, string>;
  } catch {
    parsedConfig = {};
  }

  let accessToken = '';
  try {
    accessToken =
      (await decryptSecret(parsedConfig.access_token, params.secretKeyMaterial)) ??
      '';
  } catch {
    return {
      ok: false,
      mode: 'live',
      errorMessage: 'No se pudo descifrar el Access Token de WhatsApp.',
    };
  }

  const res = await sendMetaWhatsAppReaction({
    phoneNumberId: cfg.external_id?.trim() ?? '',
    accessToken,
    recipientPhone: params.recipientPhone || params.externalThreadId || '',
    targetExternalMessageId: params.targetExternalMessageId,
    emoji: params.emoji,
  });

  return {
    ok: res.ok,
    mode: 'live',
    errorMessage: res.errorMessage,
  };
}
