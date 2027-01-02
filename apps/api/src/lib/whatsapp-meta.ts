/**
 * Cliente oficial Meta WhatsApp Cloud API (Graph API v27.0)
 * - Verificación de firma de webhook X-Hub-Signature-256 (HMAC-SHA256 tiempo constante)
 * - Verificación en vivo de Phone Number ID + Access Token (nombre verificado, calidad)
 * - Suscripción de la App al WABA (POST /{waba_id}/subscribed_apps)
 * - Registro del número en Cloud API con PIN de 6 dígitos (POST /{phone_number_id}/register)
 * - Sincronización de plantillas aprobadas del WABA
 * - Despacho de mensajes de texto, adjuntos y plantillas aprobadas
 * - Captura de atribución Click-to-WhatsApp (`referral.ctwa_clid`, `source_id`)
 * - Cálculo exacto de ventana de atención al cliente de 24 horas de Meta
 */

import {
  normalizePhoneDigits,
  signHmacSha256Hex,
  timingSafeEqualStrings,
} from './ids';
import { META_API_VERSION, META_GRAPH_BASE } from './meta-constants';

export const META_GRAPH_VERSION = META_API_VERSION;
export { META_GRAPH_BASE };
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Detecta si un identificador de usuario de WhatsApp es un BSUID (Meta 2026+,
 * ej. "PE.13491208655302741918" o "US.ENT.11815799212886844830") en lugar de
 * un número E.164 tradicional.
 */
export function isMetaBsuid(raw?: string | null): boolean {
  if (!raw) return false;
  return /^[A-Za-z]{2}\.[A-Za-z0-9_.-]{4,128}$/.test(raw.trim());
}

/**
 * Normaliza un @usuario de WhatsApp (sin arroba inicial ni espacios).
 */
export function normalizeWhatsAppUsername(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^@+/, '').replace(/\s+/g, '');
  if (cleaned.length < 2 || cleaned.length > 64) return null;
  return cleaned;
}

/**
 * Normaliza un número telefónico a formato E.164 con prefijo `+` y código de país.
 * Devuelve `null` si el valor es vacío, demasiado corto o corresponde a un BSUID de Meta.
 */
export function normalizeE164Phone(
  raw?: string | null,
  defaultCountryCallingCode?: string | null
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || isMetaBsuid(trimmed)) return null;

  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/[^\d]/g, '');
  if (digits.startsWith('00') && digits.length >= 9) {
    digits = digits.slice(2);
  }
  if (digits.length < 7 || digits.length > 15) return null;

  if (hasPlus) {
    return `+${digits}`;
  }

  // Si es un celular local de 9 dígitos (ej. Perú 9XXXXXXXX) y conocemos el país del tenant
  if (
    defaultCountryCallingCode === '51' &&
    digits.length === 9 &&
    digits.startsWith('9')
  ) {
    return `+51${digits}`;
  }

  // Si ya trae código de país internacional estándar (10–15 dígitos), anteponer '+'
  if (digits.length >= 10) {
    return `+${digits}`;
  }

  if (defaultCountryCallingCode && digits.length >= 7 && digits.length <= 9) {
    return `+${defaultCountryCallingCode}${digits}`;
  }

  // Sin '+' ni código de país conocido: no inventar prefijo '+' sobre un número local corto
  return digits;
}

export function defaultCallingCodeForCurrency(currency?: string | null): string | null {
  switch ((currency || '').toUpperCase()) {
    case 'PEN':
      return '51';
    case 'MXN':
      return '52';
    case 'COP':
      return '57';
    case 'CLP':
      return '56';
    case 'ARS':
      return '54';
    case 'BOB':
      return '591';
    case 'PYG':
      return '595';
    case 'UYU':
      return '598';
    case 'BRL':
      return '55';
    case 'CRC':
      return '506';
    case 'GTQ':
      return '502';
    case 'EUR':
      return '34';
    default:
      return null;
  }
}

export interface WhatsAppWindowState {
  is_open: boolean;
  expires_at: string | null;
  remaining_minutes: number;
  requires_template: boolean;
  last_inbound_at: string | null;
}

export interface MetaPhoneVerificationResult {
  ok: boolean;
  phone_number_id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  code_verification_status?: string;
  error?: string;
  error_code?: number;
}

export interface MetaWhatsAppTemplateButton {
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
  text: string;
  url?: string;
  phone_number?: string;
}

export interface MetaWhatsAppTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  body_text: string;
  variable_count: number;
  header_text?: string | null;
  footer_text?: string | null;
  buttons?: MetaWhatsAppTemplateButton[];
  rejected_reason?: string | null;
  body_examples?: string[];
  header_example?: string | null;
  variable_map?: {
    header: string | null;
    body: string[];
  } | null;
}

export interface MetaTemplateSendPayload {
  name: string;
  language: string;
  params?: string[];
}

export interface MetaAttachmentSendPayload {
  url: string;
  contentType: string;
  filename: string;
  bytes?: Uint8Array;
}

export interface MetaSendResult {
  ok: boolean;
  externalMessageId: string | null;
  errorMessage: string | null;
  errorCode?: number;
}

/**
 * Parsea fechas SQLite (`YYYY-MM-DD HH:MM:SS`) o ISO-8601 a epoch ms UTC.
 */
export function parseUtcTimestamp(raw?: string | null): number | null {
  if (!raw || !raw.trim()) return null;
  const normalized = raw.includes('T')
    ? raw.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(raw)
      ? raw
      : `${raw}Z`
    : `${raw.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Calcula el estado exacto de la ventana oficial de 24 horas de Meta WhatsApp.
 * Cuando `last_inbound_at` supera las 24 h (o el lead nunca escribió primero),
 * Meta exige enviar una Plantilla Aprobada (`requires_template: true`).
 */
export function computeWhatsAppWindow(
  lastInboundAt: string | null | undefined,
  isLiveConnected: boolean,
  nowMs = Date.now()
): WhatsAppWindowState {
  const inboundMs = parseUtcTimestamp(lastInboundAt);
  if (!inboundMs) {
    return {
      is_open: false,
      expires_at: null,
      remaining_minutes: 0,
      requires_template: isLiveConnected,
      last_inbound_at: null,
    };
  }

  const expiresMs = inboundMs + WHATSAPP_WINDOW_MS;
  const remainingMs = expiresMs - nowMs;
  const isOpen = remainingMs > 0;

  return {
    is_open: isOpen,
    expires_at: new Date(expiresMs).toISOString(),
    remaining_minutes: isOpen ? Math.ceil(remainingMs / 60_000) : 0,
    requires_template: isLiveConnected && !isOpen,
    last_inbound_at: lastInboundAt ?? null,
  };
}

/**
 * Verifica el header oficial `X-Hub-Signature-256: sha256=<hex>` de Meta Webhooks
 * contra el cuerpo crudo (raw text) usando HMAC-SHA256 en tiempo constante.
 */
export async function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string
): Promise<boolean> {
  if (!signatureHeader || !appSecret.trim()) return false;
  const match = signatureHeader.trim().match(/^sha256=([0-9a-fA-F]{64})$/);
  if (!match) return false;
  const providedHex = match[1].toLowerCase();
  const expectedHex = await signHmacSha256Hex(rawBody, appSecret.trim());
  return timingSafeEqualStrings(providedHex, expectedHex);
}

/**
 * Consulta Meta Graph API para validar Phone Number ID + Access Token.
 */
export async function verifyMetaWhatsAppConnection(params: {
  phoneNumberId: string;
  accessToken: string;
}): Promise<MetaPhoneVerificationResult> {
  const phoneId = params.phoneNumberId.trim();
  const token = params.accessToken.trim();
  if (!phoneId || !token) {
    return {
      ok: false,
      error: 'Debes ingresar el Phone Number ID y el Access Token de Meta.',
    };
  }

  try {
    const url = `${META_GRAPH_BASE}/${encodeURIComponent(
      phoneId
    )}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      code_verification_status?: string;
      error?: { message?: string; code?: number };
    };

    if (!res.ok) {
      return {
        ok: false,
        error:
          json.error?.message ||
          `Meta Graph API rechazó las credenciales (HTTP ${res.status}).`,
        error_code: json.error?.code,
      };
    }

    return {
      ok: true,
      phone_number_id: json.id ?? phoneId,
      display_phone_number: json.display_phone_number,
      verified_name: json.verified_name,
      quality_rating: json.quality_rating,
      code_verification_status: json.code_verification_status,
    };
  } catch {
    return {
      ok: false,
      error: 'No se pudo conectar con graph.facebook.com. Revisa conectividad.',
    };
  }
}

/**
 * Consulta si la App ya está suscrita al WABA (`GET /{waba_id}/subscribed_apps`).
 */
export async function checkMetaWabaSubscription(params: {
  wabaId: string;
  accessToken: string;
}): Promise<{ ok: boolean; subscribed: boolean; apps_count: number; error?: string }> {
  const wabaId = params.wabaId.trim();
  const token = params.accessToken.trim();
  if (!wabaId || !token) {
    return {
      ok: false,
      subscribed: false,
      apps_count: 0,
      error: 'Falta WABA ID o Access Token para verificar suscripción.',
    };
  }
  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(wabaId)}/subscribed_apps`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      data?: Array<Record<string, unknown>>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        subscribed: false,
        apps_count: 0,
        error: json.error?.message || `Error consultando subscribed_apps (HTTP ${res.status}).`,
      };
    }
    const count = Array.isArray(json.data) ? json.data.length : 0;
    return { ok: true, subscribed: count > 0, apps_count: count };
  } catch {
    return {
      ok: false,
      subscribed: false,
      apps_count: 0,
      error: 'Error de red consultando suscripción de la app al WABA.',
    };
  }
}

/**
 * Suscribe la App al WABA (`POST /{waba_id}/subscribed_apps`).
 * Paso obligatorio en Meta para que los webhooks de mensajes entrantes lleguen al CRM.
 */
export async function subscribeMetaWabaApp(params: {
  wabaId: string;
  accessToken: string;
}): Promise<{ ok: boolean; error?: string; error_code?: number }> {
  const wabaId = params.wabaId.trim();
  const token = params.accessToken.trim();
  if (!wabaId || !token) {
    return {
      ok: false,
      error: 'Ingresa tu WABA ID y Access Token permanente para suscribir la app.',
    };
  }
  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(wabaId)}/subscribed_apps`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string; code?: number };
    };
    if (!res.ok || json.success === false) {
      return {
        ok: false,
        error:
          json.error?.message ||
          `Meta rechazó la suscripción al WABA (HTTP ${res.status}).`,
        error_code: json.error?.code,
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Error de red suscribiendo la App al WABA en Meta.',
    };
  }
}

/**
 * Registra el número en WhatsApp Cloud API con su PIN de 6 dígitos (`POST /{phone_number_id}/register`).
 * El PIN nunca se almacena ni registra en logs.
 */
export async function registerMetaPhoneNumber(params: {
  phoneNumberId: string;
  accessToken: string;
  pin: string;
}): Promise<{ ok: boolean; error?: string; error_code?: number }> {
  const phoneId = params.phoneNumberId.trim();
  const token = params.accessToken.trim();
  const pin = params.pin.trim();
  if (!phoneId || !token) {
    return {
      ok: false,
      error: 'Configura Phone Number ID y Access Token antes de registrar el número.',
    };
  }
  if (!/^\d{6}$/.test(pin)) {
    return {
      ok: false,
      error: 'El PIN de verificación en dos pasos debe tener exactamente 6 dígitos numéricos.',
    };
  }
  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(phoneId)}/register`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          pin,
        }),
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string; code?: number; error_user_msg?: string };
    };
    if (!res.ok || json.success === false) {
      const code = json.error?.code;
      const friendly =
        code === 133005
          ? 'El PIN de 6 dígitos no coincide con el PIN de verificación en dos pasos ya configurado en Meta (código 133005).'
          : code === 133016
            ? 'Demasiados intentos recientes de registro en Meta (código 133016). Espera unos minutos e intenta otra vez.'
            : json.error?.error_user_msg ||
              json.error?.message ||
              `Meta rechazó el registro del número (HTTP ${res.status}).`;
      return { ok: false, error: friendly, error_code: code };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Error de red registrando el número en Meta Cloud API.',
    };
  }
}

/**
 * Obtiene las plantillas del WABA desde Meta Graph API.
 * Por defecto devuelve solo plantillas aprobadas (status=APPROVED) para envío
 * inmediato en Inbox/Workflows; con `includeAllStatuses: true` devuelve todos
 * los estados (APPROVED, PENDING, REJECTED, PAUSED, etc.) para gestión y edición.
 */
export async function fetchMetaWhatsAppTemplates(params: {
  wabaId: string;
  accessToken: string;
  includeAllStatuses?: boolean;
}): Promise<{ ok: boolean; templates: MetaWhatsAppTemplate[]; error?: string }> {
  const wabaId = params.wabaId.trim();
  const token = params.accessToken.trim();
  if (!wabaId || !token) {
    return {
      ok: false,
      templates: [],
      error:
        'Configura tu WABA ID (WhatsApp Business Account ID) y Access Token para sincronizar plantillas.',
    };
  }

  try {
    const url = `${META_GRAPH_BASE}/${encodeURIComponent(
      wabaId
    )}/message_templates?fields=id,name,status,language,category,components,rejected_reason&limit=100`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await res.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        name?: string;
        status?: string;
        language?: string;
        category?: string;
        rejected_reason?: string;
        components?: Array<{
          type?: string;
          format?: string;
          text?: string;
          example?: {
            body_text?: string[][];
            header_text?: string[];
          };
          buttons?: Array<{
            type?: string;
            text?: string;
            url?: string;
            phone_number?: string;
          }>;
        }>;
      }>;
      error?: { message?: string; error_user_msg?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        templates: [],
        error:
          json.error?.error_user_msg ||
          json.error?.message ||
          `Error consultando plantillas en Meta (HTTP ${res.status}).`,
      };
    }

    const includeAll = Boolean(params.includeAllStatuses);
    const templates: MetaWhatsAppTemplate[] = (json.data ?? [])
      .filter(
        (t) =>
          t.name &&
          (includeAll || (t.status ?? '').toUpperCase() === 'APPROVED')
      )
      .map((t) => {
        const bodyComp = (t.components ?? []).find(
          (c) => (c.type ?? '').toUpperCase() === 'BODY'
        );
        const headerComp = (t.components ?? []).find(
          (c) => (c.type ?? '').toUpperCase() === 'HEADER'
        );
        const footerComp = (t.components ?? []).find(
          (c) => (c.type ?? '').toUpperCase() === 'FOOTER'
        );
        const buttonsComp = (t.components ?? []).find(
          (c) => (c.type ?? '').toUpperCase() === 'BUTTONS'
        );
        const bodyText = bodyComp?.text ?? '';
        const matches = bodyText.match(/\{\{\d+\}\}/g) ?? [];
        const uniqueVars = new Set(matches);

        const buttons: MetaWhatsAppTemplateButton[] = (
          buttonsComp?.buttons ?? []
        )
          .filter(
            (b) =>
              b.text &&
              (b.type === 'QUICK_REPLY' ||
                b.type === 'URL' ||
                b.type === 'PHONE_NUMBER')
          )
          .map((b) => ({
            type: b.type as MetaWhatsAppTemplateButton['type'],
            text: String(b.text),
            ...(b.url ? { url: b.url } : {}),
            ...(b.phone_number ? { phone_number: b.phone_number } : {}),
          }));

        return {
          id: t.id ?? `${t.name}_${t.language ?? 'es'}`,
          name: String(t.name),
          language: t.language ?? 'es',
          status: (t.status ?? 'APPROVED').toUpperCase(),
          category: (t.category ?? 'UTILITY').toUpperCase(),
          body_text: bodyText,
          variable_count: uniqueVars.size,
          header_text: headerComp?.text ?? null,
          footer_text: footerComp?.text ?? null,
          buttons,
          rejected_reason:
            t.rejected_reason && t.rejected_reason !== 'NONE'
              ? t.rejected_reason
              : null,
          body_examples: bodyComp?.example?.body_text?.[0] ?? [],
          header_example: headerComp?.example?.header_text?.[0] ?? null,
        };
      });

    return { ok: true, templates };
  } catch {
    return {
      ok: false,
      templates: [],
      error: 'Error de red consultando plantillas en Meta Graph API.',
    };
  }
}

export interface MetaTemplateComponentInput {
  headerText?: string | null;
  headerExample?: string | null;
  bodyText: string;
  bodyExamples?: string[];
  footerText?: string | null;
  buttons?: MetaWhatsAppTemplateButton[];
}

function buildMetaTemplateComponents(
  input: MetaTemplateComponentInput
): Array<Record<string, unknown>> {
  const components: Array<Record<string, unknown>> = [];

  const headerTrimmed = (input.headerText ?? '').trim();
  if (headerTrimmed) {
    const headerComp: Record<string, unknown> = {
      type: 'HEADER',
      format: 'TEXT',
      text: headerTrimmed,
    };
    if (/\{\{\d+\}\}/.test(headerTrimmed)) {
      headerComp.example = {
        header_text: [(input.headerExample ?? '').trim() || 'Ejemplo'],
      };
    }
    components.push(headerComp);
  }

  const bodyTrimmed = input.bodyText.trim();
  const bodyComp: Record<string, unknown> = {
    type: 'BODY',
    text: bodyTrimmed,
  };
  const bodyMatches = bodyTrimmed.match(/\{\{(\d+)\}\}/g) ?? [];
  const varIndices = Array.from(
    new Set(
      bodyMatches
        .map((m) => Number(m.replace(/[^\d]/g, '')))
        .filter((n) => Number.isFinite(n) && n >= 1)
    )
  ).sort((a, b) => a - b);

  if (varIndices.length > 0) {
    const provided = input.bodyExamples ?? [];
    const sampleRow = varIndices.map((idx, pos) => {
      const candidate = (provided[pos] ?? provided[idx - 1] ?? '').trim();
      return candidate || `Ejemplo ${idx}`;
    });
    bodyComp.example = {
      body_text: [sampleRow],
    };
  }
  components.push(bodyComp);

  const footerTrimmed = (input.footerText ?? '').trim();
  if (footerTrimmed) {
    components.push({
      type: 'FOOTER',
      text: footerTrimmed,
    });
  }

  const cleanButtons = (input.buttons ?? [])
    .filter((b) => b.text.trim().length > 0)
    .slice(0, 3)
    .map((b) => {
      if (b.type === 'URL') {
        return {
          type: 'URL',
          text: b.text.trim(),
          url: (b.url ?? '').trim(),
        };
      }
      if (b.type === 'PHONE_NUMBER') {
        return {
          type: 'PHONE_NUMBER',
          text: b.text.trim(),
          phone_number: (b.phone_number ?? '').trim(),
        };
      }
      return {
        type: 'QUICK_REPLY',
        text: b.text.trim(),
      };
    });

  if (cleanButtons.length > 0) {
    components.push({
      type: 'BUTTONS',
      buttons: cleanButtons,
    });
  }

  return components;
}

/**
 * Crea una plantilla de WhatsApp en el WABA (`POST /{waba_id}/message_templates`).
 * Meta la somete a revisión automática (estado inicial suele ser PENDING o APPROVED).
 */
export async function createMetaWhatsAppTemplate(params: {
  wabaId: string;
  accessToken: string;
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  headerText?: string | null;
  headerExample?: string | null;
  bodyText: string;
  bodyExamples?: string[];
  footerText?: string | null;
  buttons?: MetaWhatsAppTemplateButton[];
}): Promise<{
  ok: boolean;
  id?: string;
  status?: string;
  category?: string;
  error?: string;
  error_code?: number;
}> {
  const wabaId = params.wabaId.trim();
  const token = params.accessToken.trim();
  if (!wabaId || !token) {
    return {
      ok: false,
      error:
        'Configura tu WABA ID y Access Token antes de crear plantillas en Meta.',
    };
  }

  const components = buildMetaTemplateComponents({
    headerText: params.headerText,
    headerExample: params.headerExample,
    bodyText: params.bodyText,
    bodyExamples: params.bodyExamples,
    footerText: params.footerText,
    buttons: params.buttons,
  });

  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(wabaId)}/message_templates`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: params.name.trim().toLowerCase(),
          language: params.language.trim(),
          category: params.category,
          components,
        }),
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      category?: string;
      error?: { message?: string; error_user_msg?: string; code?: number };
    };

    if (!res.ok) {
      return {
        ok: false,
        error:
          json.error?.error_user_msg ||
          json.error?.message ||
          `Meta rechazó la creación de la plantilla (HTTP ${res.status}).`,
        error_code: json.error?.code,
      };
    }

    return {
      ok: true,
      id: json.id,
      status: (json.status ?? 'PENDING').toUpperCase(),
      category: (json.category ?? params.category).toUpperCase(),
    };
  } catch {
    return {
      ok: false,
      error: 'Error de red creando la plantilla en Meta Graph API.',
    };
  }
}

/**
 * Edita los componentes (y opcionalmente categoría) de una plantilla existente en Meta
 * (`POST /{template_id}`). En Meta el nombre y el idioma son inmutables.
 */
export async function updateMetaWhatsAppTemplate(params: {
  templateId: string;
  accessToken: string;
  category?: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  headerText?: string | null;
  headerExample?: string | null;
  bodyText: string;
  bodyExamples?: string[];
  footerText?: string | null;
  buttons?: MetaWhatsAppTemplateButton[];
}): Promise<{
  ok: boolean;
  error?: string;
  error_code?: number;
}> {
  const templateId = params.templateId.trim();
  const token = params.accessToken.trim();
  if (!templateId || !token) {
    return {
      ok: false,
      error: 'Falta el ID de la plantilla o el Access Token de Meta.',
    };
  }

  const components = buildMetaTemplateComponents({
    headerText: params.headerText,
    headerExample: params.headerExample,
    bodyText: params.bodyText,
    bodyExamples: params.bodyExamples,
    footerText: params.footerText,
    buttons: params.buttons,
  });

  const payload: Record<string, unknown> = { components };
  if (params.category) {
    payload.category = params.category;
  }

  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(templateId)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string; error_user_msg?: string; code?: number };
    };

    if (!res.ok || json.success === false) {
      return {
        ok: false,
        error:
          json.error?.error_user_msg ||
          json.error?.message ||
          `Meta rechazó la edición de la plantilla (HTTP ${res.status}).`,
        error_code: json.error?.code,
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Error de red editando la plantilla en Meta Graph API.',
    };
  }
}

/**
 * Elimina una plantilla del WABA en Meta (`DELETE /{waba_id}/message_templates`).
 */
export async function deleteMetaWhatsAppTemplate(params: {
  wabaId: string;
  accessToken: string;
  name: string;
  hsmId?: string | null;
}): Promise<{
  ok: boolean;
  error?: string;
  error_code?: number;
}> {
  const wabaId = params.wabaId.trim();
  const token = params.accessToken.trim();
  const name = params.name.trim();
  if (!wabaId || !token || !name) {
    return {
      ok: false,
      error: 'Faltan credenciales de WABA o el nombre de la plantilla a eliminar.',
    };
  }

  const qs = new URLSearchParams({ name });
  if (params.hsmId?.trim()) {
    qs.set('hsm_id', params.hsmId.trim());
  }

  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(
        wabaId
      )}/message_templates?${qs.toString()}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string; error_user_msg?: string; code?: number };
    };

    if (!res.ok || json.success === false) {
      return {
        ok: false,
        error:
          json.error?.error_user_msg ||
          json.error?.message ||
          `Meta rechazó eliminar la plantilla (HTTP ${res.status}).`,
        error_code: json.error?.code,
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Error de red eliminando la plantilla en Meta Graph API.',
    };
  }
}

/**
 * Sube un archivo binario directamente al endpoint oficial Media de Meta
 * (`POST /{phone_number_id}/media`) evitando errores 131053 por descarga vía link.
 */
export async function uploadMetaWhatsAppMedia(params: {
  phoneNumberId: string;
  accessToken: string;
  bytes: Uint8Array;
  contentType: string;
  filename: string;
}): Promise<{
  ok: boolean;
  mediaId: string | null;
  errorMessage: string | null;
  errorCode?: number;
}> {
  const mime = params.contentType.split(';')[0].trim().toLowerCase();
  const effectiveMime = mime === 'audio/ogg' ? 'audio/ogg' : mime;
  try {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', effectiveMime);
    const blob = new Blob([new Uint8Array(params.bytes)], {
      type: effectiveMime,
    });
    form.append('file', blob, params.filename || 'nota-voz.ogg');

    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(params.phoneNumberId.trim())}/media`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken.trim()}`,
        },
        body: form,
      }
    );

    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      error?: {
        message?: string;
        code?: number;
        error_user_msg?: string;
        error_data?: { details?: string };
      };
    };

    if (!res.ok || !json.id) {
      const details = json.error?.error_data?.details;
      const baseMsg =
        json.error?.error_user_msg ||
        json.error?.message ||
        `Meta Media Upload HTTP ${res.status}`;
      return {
        ok: false,
        mediaId: null,
        errorMessage: details ? `${baseMsg} (${details})` : baseMsg,
        errorCode: json.error?.code,
      };
    }

    return {
      ok: true,
      mediaId: String(json.id),
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      mediaId: null,
      errorMessage: 'Error de red al subir el audio a Meta WhatsApp.',
    };
  }
}

/**
 * Envía un mensaje de texto, adjunto (incl. notas de voz OGG/Opus con voice:true),
 * respuesta citada (`context.message_id`) o plantilla aprobada vía Meta WhatsApp Cloud API.
 */
export async function sendMetaWhatsAppMessage(params: {
  phoneNumberId: string;
  accessToken: string;
  recipientPhone: string;
  body?: string;
  template?: MetaTemplateSendPayload;
  attachment?: MetaAttachmentSendPayload;
  replyToExternalMessageId?: string | null;
}): Promise<MetaSendResult> {
  const rawRecipient = params.recipientPhone?.trim() || '';
  const recipientIsBsuid = isMetaBsuid(rawRecipient);
  const targetValue = recipientIsBsuid
    ? rawRecipient
    : normalizePhoneDigits(rawRecipient);
  if (!params.phoneNumberId.trim() || !params.accessToken.trim() || !targetValue) {
    return {
      ok: false,
      externalMessageId: null,
      errorMessage:
        'Falta Phone Number ID, Access Token o teléfono válido del contacto.',
    };
  }

  // Meta WhatsApp Cloud API (2026+): BSUID (ej. "PE.1544...") usa `recipient`, número E.164 usa `to`
  const targetField = recipientIsBsuid
    ? { recipient: targetValue }
    : { to: targetValue };
  const replyContext =
    params.replyToExternalMessageId &&
    params.replyToExternalMessageId.trim() &&
    !params.replyToExternalMessageId.startsWith('sandbox_')
      ? { context: { message_id: params.replyToExternalMessageId.trim() } }
      : {};

  let payload: Record<string, unknown>;
  if (params.template) {
    const cleanParams = (params.template.params ?? []).map((v) =>
      String(v).trim()
    );
    const components =
      cleanParams.length > 0
        ? [
            {
              type: 'body',
              parameters: cleanParams.map((text) => ({
                type: 'text',
                text: text || '-',
              })),
            },
          ]
        : undefined;

    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...targetField,
      ...replyContext,
      type: 'template',
      template: {
        name: params.template.name.trim(),
        language: { code: params.template.language.trim() || 'es' },
        ...(components ? { components } : {}),
      },
    };
  } else if (params.attachment) {
    const ct = params.attachment.contentType.toLowerCase();
    const caption = params.body?.trim() || undefined;
    if (ct.startsWith('image/')) {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...targetField,
        ...replyContext,
        type: 'image',
        image: {
          link: params.attachment.url,
          ...(caption ? { caption } : {}),
        },
      };
    } else if (ct.startsWith('video/')) {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...targetField,
        ...replyContext,
        type: 'video',
        video: {
          link: params.attachment.url,
          ...(caption ? { caption } : {}),
        },
      };
    } else if (ct.startsWith('audio/')) {
      if (ct.includes('webm')) {
        return {
          ok: false,
          externalMessageId: null,
          errorMessage:
            'Meta WhatsApp no acepta audio WebM sin convertir. Usa nota de voz (OGG/Opus), M4A o MP3.',
        };
      }
      const isOggOpus = ct.includes('ogg');
      let audioObj: Record<string, unknown>;
      if (params.attachment.bytes && params.attachment.bytes.byteLength > 0) {
        const up = await uploadMetaWhatsAppMedia({
          phoneNumberId: params.phoneNumberId,
          accessToken: params.accessToken,
          bytes: params.attachment.bytes,
          contentType: params.attachment.contentType,
          filename: params.attachment.filename,
        });
        if (!up.ok || !up.mediaId) {
          return {
            ok: false,
            externalMessageId: null,
            errorMessage:
              up.errorMessage ||
              'Meta rechazó la subida del archivo de audio.',
            errorCode: up.errorCode,
          };
        }
        audioObj = isOggOpus
          ? { id: up.mediaId, voice: true }
          : { id: up.mediaId };
      } else {
        audioObj = isOggOpus
          ? { link: params.attachment.url, voice: true }
          : { link: params.attachment.url };
      }
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...targetField,
        ...replyContext,
        type: 'audio',
        audio: audioObj,
      };
    } else {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...targetField,
        ...replyContext,
        type: 'document',
        document: {
          link: params.attachment.url,
          filename: params.attachment.filename,
          ...(caption ? { caption } : {}),
        },
      };
    }
  } else {
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...targetField,
      ...replyContext,
      type: 'text',
      text: { preview_url: true, body: params.body ?? '' },
    };
  }

  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(params.phoneNumberId.trim())}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: {
        message?: string;
        code?: number;
        error_user_msg?: string;
        error_data?: { details?: string };
      };
    };

    if (!res.ok) {
      const code = json.error?.code;
      const details = json.error?.error_data?.details;
      const baseMsg =
        code === 131047
          ? 'La ventana de 24 h de Meta expiró (código 131047). Envía una plantilla aprobada para reactivar el chat.'
          : json.error?.error_user_msg ||
            json.error?.message ||
            `WhatsApp Cloud API HTTP ${res.status}`;
      const friendly =
        details && code !== 131047 ? `${baseMsg} (${details})` : baseMsg;
      return {
        ok: false,
        externalMessageId: null,
        errorMessage: friendly,
        errorCode: code,
      };
    }

    return {
      ok: true,
      externalMessageId: json.messages?.[0]?.id ?? null,
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      externalMessageId: null,
      errorMessage: 'Error de red al enviar por Meta WhatsApp Cloud API.',
    };
  }
}

/**
 * Envía (o quita si `emoji` es cadena vacía) una reacción con emoji sobre un mensaje
 * existente de Meta WhatsApp Cloud API.
 */
export async function sendMetaWhatsAppReaction(params: {
  phoneNumberId: string;
  accessToken: string;
  recipientPhone: string;
  targetExternalMessageId: string;
  emoji: string;
}): Promise<MetaSendResult> {
  const rawRecipient = params.recipientPhone?.trim() || '';
  const recipientIsBsuid = isMetaBsuid(rawRecipient);
  const targetValue = recipientIsBsuid
    ? rawRecipient
    : normalizePhoneDigits(rawRecipient);
  const targetMsgId = params.targetExternalMessageId.trim();

  if (
    !params.phoneNumberId.trim() ||
    !params.accessToken.trim() ||
    !targetValue ||
    !targetMsgId ||
    targetMsgId.startsWith('sandbox_')
  ) {
    return {
      ok: false,
      externalMessageId: null,
      errorMessage: 'No se pudo enviar la reacción (falta ID de mensaje Meta o destinatario).',
    };
  }

  const targetField = recipientIsBsuid
    ? { recipient: targetValue }
    : { to: targetValue };

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...targetField,
    type: 'reaction',
    reaction: {
      message_id: targetMsgId,
      emoji: params.emoji,
    },
  };

  try {
    const res = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(params.phoneNumberId.trim())}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string; code?: number; error_user_msg?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        externalMessageId: null,
        errorMessage:
          json.error?.error_user_msg ||
          json.error?.message ||
          `WhatsApp Cloud API HTTP ${res.status}`,
        errorCode: json.error?.code,
      };
    }
    return {
      ok: true,
      externalMessageId: json.messages?.[0]?.id ?? null,
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      externalMessageId: null,
      errorMessage: 'Error de red enviando reacción a Meta WhatsApp.',
    };
  }
}

/**
 * Envía acuse de lectura (doble check azul en el teléfono del lead) de forma no bloqueante.
 */
export async function markMetaWhatsAppMessageRead(params: {
  phoneNumberId: string;
  accessToken: string;
  messageId: string;
}): Promise<void> {
  if (!params.phoneNumberId.trim() || !params.accessToken.trim() || !params.messageId.trim()) {
    return;
  }
  try {
    await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(params.phoneNumberId.trim())}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: params.messageId.trim(),
        }),
      }
    );
  } catch {
    // Best-effort: nunca bloquear apertura de conversación por un fallo de red hacia Meta
  }
}

/**
 * Descarga un archivo multimedia entrante (sticker, imagen, video, audio, documento)
 * desde Meta WhatsApp Cloud API (paso 1: obtener URL temporal; paso 2: descargar bytes).
 */
export async function downloadMetaWhatsAppMedia(params: {
  mediaId: string;
  accessToken: string;
  maxBytes?: number;
}): Promise<{ ok: boolean; bytes?: Uint8Array; contentType?: string }> {
  const mediaId = params.mediaId.trim();
  const token = params.accessToken.trim();
  const maxBytes = params.maxBytes ?? 10 * 1024 * 1024;
  if (!mediaId || !token) return { ok: false };

  try {
    const metaRes = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(mediaId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!metaRes.ok) return { ok: false };
    const metaJson = (await metaRes.json().catch(() => ({}))) as {
      url?: string;
      mime_type?: string;
      file_size?: number;
    };
    if (!metaJson.url) return { ok: false };
    if (metaJson.file_size && metaJson.file_size > maxBytes) {
      return { ok: false };
    }

    const binRes = await fetch(metaJson.url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!binRes.ok) return { ok: false };

    const ab = await binRes.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > maxBytes) {
      return { ok: false };
    }
    const rawMime =
      metaJson.mime_type ||
      binRes.headers.get('content-type') ||
      'application/octet-stream';
    const contentType = rawMime.split(';')[0].trim().toLowerCase();

    return { ok: true, bytes: new Uint8Array(ab), contentType };
  } catch {
    return { ok: false };
  }
}

export interface MetaInboundReferral {
  source_url?: string;
  source_type?: string;
  source_id?: string;
  headline?: string;
  body?: string;
  ctwa_clid?: string;
  media_type?: string;
}

export interface MetaRawInboundMessage {
  id?: string;
  from?: string;
  from_user_id?: string;
  from_parent_user_id?: string;
  from_username?: string;
  type?: string;
  timestamp?: string;
  context?: { id?: string; from?: string };
  referral?: MetaInboundReferral;
  system?: {
    type?: string;
    body?: string;
    user_id?: string;
    previous_user_id?: string;
    wa_id?: string;
  };
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  image?: { id?: string; caption?: string; mime_type?: string };
  video?: { id?: string; caption?: string; mime_type?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
  document?: { id?: string; caption?: string; filename?: string; mime_type?: string };
  sticker?: { id?: string; mime_type?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  reaction?: { message_id?: string; emoji?: string };
  contacts?: Array<{ name?: { formatted_name?: string } }>;
}

/**
 * Extrae texto legible y metadatos estructurados de cualquier tipo de mensaje
 * soportado por Meta WhatsApp Cloud API (text, interactive, image, document, audio, location, etc.).
 */
export function parseMetaInboundMessage(msg: MetaRawInboundMessage): {
  body: string;
  metadata: Record<string, unknown>;
} | null {
  const type = (msg.type || 'text').toLowerCase();
  const baseMeta: Record<string, unknown> = {
    provider: 'WHATSAPP_CLOUD',
    wa_type: type,
    ...(msg.context?.id
      ? { reply_to_external_message_id: msg.context.id }
      : {}),
    ...(msg.referral
      ? {
          referral: {
            ctwa_clid: msg.referral.ctwa_clid ?? null,
            source_id: msg.referral.source_id ?? null,
            source_type: msg.referral.source_type ?? null,
            headline: msg.referral.headline ?? null,
            source_url: msg.referral.source_url ?? null,
          },
        }
      : {}),
  };

  if (type === 'text' && msg.text?.body?.trim()) {
    return { body: msg.text.body.trim(), metadata: baseMeta };
  }
  if (type === 'button' && msg.button?.text?.trim()) {
    return {
      body: msg.button.text.trim(),
      metadata: { ...baseMeta, payload: msg.button.payload ?? null },
    };
  }
  if (type === 'interactive') {
    const replyTitle =
      msg.interactive?.button_reply?.title?.trim() ||
      msg.interactive?.list_reply?.title?.trim();
    const replyDesc = msg.interactive?.list_reply?.description?.trim();
    if (replyTitle) {
      return {
        body: replyDesc ? `${replyTitle} — ${replyDesc}` : replyTitle,
        metadata: {
          ...baseMeta,
          interactive_type: msg.interactive?.type ?? null,
          reply_id:
            msg.interactive?.button_reply?.id ??
            msg.interactive?.list_reply?.id ??
            null,
        },
      };
    }
  }
  if (type === 'image') {
    const cap = msg.image?.caption?.trim();
    return {
      body: cap ? `[Imagen] ${cap}` : '[Imagen recibida]',
      metadata: {
        ...baseMeta,
        media_id: msg.image?.id ?? null,
        mime_type: msg.image?.mime_type ?? null,
      },
    };
  }
  if (type === 'video') {
    const cap = msg.video?.caption?.trim();
    return {
      body: cap ? `[Video] ${cap}` : '[Video recibido]',
      metadata: {
        ...baseMeta,
        media_id: msg.video?.id ?? null,
        mime_type: msg.video?.mime_type ?? null,
      },
    };
  }
  if (type === 'audio') {
    return {
      body: msg.audio?.voice ? '[Nota de voz]' : '[Audio recibido]',
      metadata: {
        ...baseMeta,
        media_id: msg.audio?.id ?? null,
        mime_type: msg.audio?.mime_type ?? null,
      },
    };
  }
  if (type === 'document') {
    const fname = msg.document?.filename?.trim();
    const cap = msg.document?.caption?.trim();
    const label = fname ? `[Documento: ${fname}]` : '[Documento recibido]';
    return {
      body: cap ? `${label} ${cap}` : label,
      metadata: {
        ...baseMeta,
        media_id: msg.document?.id ?? null,
        filename: fname ?? null,
        mime_type: msg.document?.mime_type ?? null,
      },
    };
  }
  if (type === 'sticker') {
    return {
      body: '[Sticker]',
      metadata: {
        ...baseMeta,
        media_id: msg.sticker?.id ?? null,
        mime_type: msg.sticker?.mime_type ?? 'image/webp',
      },
    };
  }
  if (type === 'location' && msg.location) {
    const place =
      msg.location.name || msg.location.address || `${msg.location.latitude}, ${msg.location.longitude}`;
    return {
      body: `[Ubicación] ${place}`,
      metadata: {
        ...baseMeta,
        latitude: msg.location.latitude ?? null,
        longitude: msg.location.longitude ?? null,
      },
    };
  }
  if (type === 'reaction') {
    const emoji = msg.reaction?.emoji?.trim();
    if (!emoji) return null;
    return {
      body: `[Reacción ${emoji}]`,
      metadata: {
        ...baseMeta,
        reacted_message_id: msg.reaction?.message_id ?? null,
      },
    };
  }
  if (type === 'contacts') {
    const names = (msg.contacts ?? [])
      .map((c) => c.name?.formatted_name)
      .filter(Boolean)
      .join(', ');
    return {
      body: names ? `[Contacto compartido: ${names}]` : '[Contacto compartido]',
      metadata: baseMeta,
    };
  }

  return {
    body: `[Mensaje ${type}]`,
    metadata: baseMeta,
  };
}

/**
 * Intercambia el código temporal OAuth (`code`) devuelto por Meta Embedded Signup v3
 * por un token de acceso de negocio del cliente (Tech Provider).
 */
export async function exchangeMetaEmbeddedSignupCode(params: {
  appId: string;
  appSecret: string;
  code: string;
}): Promise<{ ok: boolean; access_token?: string; error?: string; error_code?: number }> {
  const appId = params.appId.trim();
  const appSecret = params.appSecret.trim();
  const code = params.code.trim();
  if (!appId || !appSecret || !code) {
    return {
      ok: false,
      error: 'Faltan META_APP_ID, META_APP_SECRET o código OAuth de Meta.',
    };
  }

  const url = `${META_GRAPH_BASE}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`;
  try {
    const res = await fetch(url, { method: 'GET' });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string; code?: number };
    };
    if (!res.ok || !data.access_token) {
      return {
        ok: false,
        error: data.error?.message || `Meta rechazó el canje OAuth (HTTP ${res.status}).`,
        error_code: data.error?.code,
      };
    }
    return {
      ok: true,
      access_token: data.access_token,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error de red al canjear código OAuth de Meta.',
    };
  }
}
