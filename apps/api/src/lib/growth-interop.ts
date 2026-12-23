import { ApiBindings } from '../types/env';

export interface GrowthConnectionConfig {
  growthApiUrl: string | null;
  growthTenantId: string | null;
  growthInteropSecret: string | null;
}

export async function signGrowthInteropRequest(
  secret: string,
  timestamp: string,
  method: string,
  path: string,
  growthTenantId: string,
  rawBody: string
): Promise<string> {
  const canonical = `${timestamp}.${method.toUpperCase()}.${path}.${growthTenantId}.${rawBody}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(canonical)
  );
  const hex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256=${hex}`;
}

export function isGrowthConfigured(cfg: GrowthConnectionConfig | null): boolean {
  return Boolean(
    cfg &&
      cfg.growthTenantId?.trim() &&
      cfg.growthInteropSecret?.trim() &&
      cfg.growthInteropSecret.trim().length >= 16 &&
      cfg.growthApiUrl?.trim()
  );
}

export async function callGrowthInterop<T = Record<string, unknown>>(
  env: ApiBindings,
  cfg: GrowthConnectionConfig,
  method: 'GET' | 'POST' | 'PATCH',
  subpathWithQuery: string,
  bodyObj?: unknown
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  const tenantId = cfg.growthTenantId?.trim();
  const secret = cfg.growthInteropSecret?.trim();
  const baseUrl = cfg.growthApiUrl?.trim().replace(/\/$/, '');

  if (!tenantId || !secret || (!env.GROWTH_API && !baseUrl)) {
    return {
      ok: false,
      status: 503,
      error: 'Enlace con EntonGrowth incompleto (URL, Tenant ID o Interop Secret).',
    };
  }

  const fullPathWithQuery = `/api/interop/crm${subpathWithQuery}`;
  const pathOnly = fullPathWithQuery.split('?')[0];
  const rawBody =
    method === 'GET' || bodyObj === undefined ? '' : JSON.stringify(bodyObj);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signGrowthInteropRequest(
    secret,
    timestamp,
    method,
    pathOnly,
    tenantId,
    rawBody
  );

  const headers: Record<string, string> = {
    'X-Enton-Timestamp': timestamp,
    'X-Enton-Signature': signature,
    'X-Growth-Tenant-Id': tenantId,
  };
  if (rawBody) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const targetUrl = env.GROWTH_API
      ? `https://enton-growth.internal${fullPathWithQuery}`
      : `${baseUrl}${fullPathWithQuery}`;
    const init: RequestInit = {
      method,
      headers,
      body: rawBody || undefined,
    };

    const res = env.GROWTH_API
      ? await env.GROWTH_API.fetch(targetUrl, init)
      : await fetch(targetUrl, init);

    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: String(parsed.error || `Error EntonGrowth (${res.status})`),
      };
    }
    return { ok: true, status: res.status, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error:
        err instanceof Error
          ? `No se pudo conectar con EntonGrowth: ${err.message}`
          : 'Error de conexión con EntonGrowth.',
    };
  }
}
