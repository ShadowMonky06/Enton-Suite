import { normalizePhoneDigits, signHmacSha256Hex } from './ids';
import { apiLogger } from './logger';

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
  recipientPhone: string | null;
  recipientEmail: string | null;
  externalThreadId: string | null;
  subject: string | null;
  body: string;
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

  // 1. WhatsApp Cloud API (Meta Graph v21.0)
  if (cfg.provider === 'WHATSAPP_CLOUD') {
    const phoneNumberId = cfg.external_id?.trim();
    const accessToken = parsedConfig.access_token?.trim();
    const toDigits = normalizePhoneDigits(
      params.recipientPhone || params.externalThreadId
    );

    if (!phoneNumberId || !accessToken || !toDigits) {
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage:
          'Falta Phone Number ID, Access Token o teléfono válido del contacto.',
        mode: 'live',
      };
    }

    try {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: toDigits,
            type: 'text',
            text: { preview_url: true, body: params.body },
          }),
        }
      );

      const json = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id: string }>;
        error?: { message?: string };
      };

      if (!res.ok) {
        return {
          deliveryStatus: 'failed',
          externalMessageId: null,
          errorMessage: json.error?.message || `WhatsApp HTTP ${res.status}`,
          mode: 'live',
        };
      }

      return {
        deliveryStatus: 'sent',
        externalMessageId: json.messages?.[0]?.id ?? null,
        errorMessage: null,
        mode: 'live',
      };
    } catch (err) {
      apiLogger.error('INBOX', 'WHATSAPP_DISPATCH_EXCEPTION', {
        message: err instanceof Error ? err.message : String(err),
      });
      return {
        deliveryStatus: 'failed',
        externalMessageId: null,
        errorMessage: 'Error de red al enviar por WhatsApp Cloud API.',
        mode: 'live',
      };
    }
  }

  // 2. Resend Email API (ideal para respuestas B2B / B2C por correo)
  if (cfg.provider === 'RESEND_EMAIL') {
    const apiKey = parsedConfig.api_key?.trim();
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

  // 3. Webhook saliente genérico (n8n / Make / Evolution API / Instagram / Webchat)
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

