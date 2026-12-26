/**
 * Adaptador oficial de Instagram DM (Meta Messaging API / Graph API).
 * Soporta verificación de cuenta IG/Page, envío real de mensajes de texto e imágenes/adjuntos,
 * y parseo de webhooks `object: "instagram"` (mensajes entrantes, adjuntos, reacciones y eco).
 */

import { META_API_VERSION } from './meta-constants';
import { MetaAttachmentSendPayload } from './whatsapp-meta';

export interface InstagramVerifyResult {
  ok: boolean;
  accountId: string;
  name?: string;
  username?: string;
  error?: string;
}

export interface InstagramSendResult {
  ok: boolean;
  externalMessageId: string | null;
  errorMessage: string | null;
  errorCode?: number;
}

export interface ParsedInstagramInboundMessage {
  externalMessageId: string | null;
  senderIgsid: string;
  recipientId: string;
  timestampMs: number;
  body: string;
  attachmentUrl: string | null;
  attachmentType: string | null;
  isEcho: boolean;
  metadata: Record<string, unknown>;
}

/**
 * Verifica que el `accountId` (Instagram Business Account ID o Facebook Page ID)
 * y el `accessToken` respondan correctamente en Meta Graph API.
 */
export async function verifyMetaInstagramConnection(params: {
  accountId: string;
  accessToken: string;
}): Promise<InstagramVerifyResult> {
  const cleanId = params.accountId.trim();
  const cleanToken = params.accessToken.trim();
  if (!cleanId || !cleanToken) {
    return {
      ok: false,
      accountId: cleanId,
      error: 'Ingresa el ID de cuenta de Instagram / Página y el Access Token de Meta.',
    };
  }

  try {
    const url = `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(
      cleanId
    )}?fields=id,name,username`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
      },
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      username?: string;
      error?: { message?: string; code?: number };
    };

    if (!res.ok || json.error) {
      return {
        ok: false,
        accountId: cleanId,
        error:
          json.error?.message ||
          `Meta Graph API rechazó las credenciales de Instagram (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      accountId: json.id || cleanId,
      name: json.name,
      username: json.username,
    };
  } catch (err) {
    return {
      ok: false,
      accountId: cleanId,
      error:
        err instanceof Error
          ? err.message
          : 'Error de red conectando con Meta Graph API.',
    };
  }
}

/**
 * Envía un DM real de Instagram (texto y/o imagen/audio/video) vía Meta Messaging API.
 */
export async function sendMetaInstagramMessage(params: {
  accountId: string;
  accessToken: string;
  recipientIgsid: string;
  body?: string;
  attachment?: MetaAttachmentSendPayload;
}): Promise<InstagramSendResult> {
  const cleanAccount = params.accountId.trim();
  const cleanToken = params.accessToken.trim();
  const cleanRecipient = params.recipientIgsid.trim();

  if (!cleanAccount || !cleanToken || !cleanRecipient) {
    return {
      ok: false,
      externalMessageId: null,
      errorMessage:
        'Falta Instagram Account/Page ID, Access Token o IGSID del destinatario.',
    };
  }

  const endpoint = `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(
    cleanAccount
  )}/messages`;

  const requests: Array<Record<string, unknown>> = [];

  if (params.attachment?.url) {
    const ct = params.attachment.contentType.toLowerCase();
    const attType = ct.startsWith('image/')
      ? 'image'
      : ct.startsWith('audio/')
        ? 'audio'
        : ct.startsWith('video/')
          ? 'video'
          : 'file';
    requests.push({
      recipient: { id: cleanRecipient },
      messaging_type: 'RESPONSE',
      message: {
        attachment: {
          type: attType,
          payload: {
            url: params.attachment.url,
            is_reusable: true,
          },
        },
      },
    });
  }

  if (params.body?.trim()) {
    requests.push({
      recipient: { id: cleanRecipient },
      messaging_type: 'RESPONSE',
      message: {
        text: params.body.trim().slice(0, 1000),
      },
    });
  }

  if (requests.length === 0) {
    return {
      ok: false,
      externalMessageId: null,
      errorMessage: 'El mensaje de Instagram no contiene texto ni adjunto.',
    };
  }

  let lastMsgId: string | null = null;
  for (const payload of requests) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        message_id?: string;
        error?: { message?: string; code?: number };
      };
      if (!res.ok || json.error) {
        return {
          ok: false,
          externalMessageId: lastMsgId,
          errorCode: json.error?.code,
          errorMessage:
            json.error?.message ||
            `Instagram Messaging API HTTP ${res.status}`,
        };
      }
      if (json.message_id) lastMsgId = json.message_id;
    } catch (err) {
      return {
        ok: false,
        externalMessageId: lastMsgId,
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Error de red enviando Instagram DM.',
      };
    }
  }

  return {
    ok: true,
    externalMessageId: lastMsgId,
    errorMessage: null,
  };
}

/**
 * Consulta nombre y @username del perfil IG del lead entrante (best-effort).
 */
export async function fetchInstagramSenderProfile(params: {
  igsid: string;
  accessToken: string;
}): Promise<{ name?: string; username?: string } | null> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(
        params.igsid
      )}?fields=name,username`,
      {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      }
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as {
      name?: string;
      username?: string;
    };
    return {
      name: json.name?.trim() || undefined,
      username: json.username?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Extrae todos los mensajes entrantes del webhook oficial de Meta (`object: "instagram"` o `"page"`).
 */
export function parseMetaInstagramWebhookPayload(
  payload: unknown
): ParsedInstagramInboundMessage[] {
  const out: ParsedInstagramInboundMessage[] = [];
  if (!payload || typeof payload !== 'object') return out;
  const root = payload as {
    entry?: Array<{
      id?: string;
      messaging?: Array<{
        sender?: { id?: string };
        recipient?: { id?: string };
        timestamp?: number;
        message?: {
          mid?: string;
          text?: string;
          is_echo?: boolean;
          attachments?: Array<{
            type?: string;
            payload?: { url?: string; title?: string };
          }>;
        };
      }>;
    }>;
  };

  for (const entry of root.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      const msg = ev.message;
      if (!msg) continue;
      const senderId = ev.sender?.id?.trim() || '';
      const recipientId = ev.recipient?.id?.trim() || entry.id?.trim() || '';
      if (!senderId) continue;

      const firstAtt = msg.attachments?.[0];
      const attUrl = firstAtt?.payload?.url?.trim() || null;
      const attType = firstAtt?.type?.trim() || null;
      const text = msg.text?.trim() || '';

      const body =
        text ||
        (attType === 'image'
          ? '📷 Imagen de Instagram'
          : attType === 'audio'
            ? '🎤 Nota de voz de Instagram'
            : attType === 'video'
              ? '🎥 Video de Instagram'
              : attType === 'share' || attType === 'ig_reel'
                ? '🎬 Compartió una publicación / Reel'
                : '📎 Archivo adjunto de Instagram');

      out.push({
        externalMessageId: msg.mid?.trim() || null,
        senderIgsid: senderId,
        recipientId,
        timestampMs: Number(ev.timestamp ?? Date.now()),
        body,
        attachmentUrl: attUrl,
        attachmentType: attType,
        isEcho: Boolean(msg.is_echo),
        metadata: {
          ig_sender_id: senderId,
          ig_attachment_type: attType,
          ig_attachment_url: attUrl,
        },
      });
    }
  }

  return out;
}
