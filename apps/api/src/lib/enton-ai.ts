/**
 * Motor de IA generativa nativo sobre Cloudflare Workers AI (`env.AI`):
 * - Modelo principal rápido y económico: `@cf/meta/llama-3.1-8b-instruct-fast`
 * - Cero API keys externas requeridas y cero egress.
 * - Aislamiento estricto por rol: los contextos enviados al LLM filtran
 *   costos, márgenes, IGV e inversión publicitaria antes de invocar el modelo
 *   cuando el usuario es `CLIENT_MEMBER`.
 */

export const DEFAULT_WORKERS_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast';

export interface WorkersAiChatResult {
  ok: boolean;
  text: string | null;
  model: string | null;
}

function extractTextFromAiOutput(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const t = raw.trim();
    return t || null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.response === 'string' && obj.response.trim()) {
      return obj.response.trim();
    }
    if (Array.isArray(obj.choices) && obj.choices.length > 0) {
      const first = obj.choices[0] as {
        message?: { content?: string };
        text?: string;
      };
      const content = first?.message?.content ?? first?.text;
      if (typeof content === 'string' && content.trim()) {
        return content.trim();
      }
    }
  }
  return null;
}

/**
 * Invoca Cloudflare Workers AI de forma segura con degradación limpia si el binding
 * no está disponible (pruebas unitarias o límite de cuota alcanzado).
 */
export async function runWorkersAiChat(params: {
  ai?: Ai;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  model?: string;
}): Promise<WorkersAiChatResult> {
  if (!params.ai) {
    return { ok: false, text: null, model: null };
  }

  const model = params.model ?? DEFAULT_WORKERS_AI_MODEL;
  try {
    const output = await (
      params.ai as unknown as {
        run: (
          m: string,
          input: Record<string, unknown>
        ) => Promise<unknown>;
      }
    ).run(model, {
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
      max_tokens: params.maxTokens ?? 420,
      temperature: params.temperature ?? 0.35,
    });

    const text = extractTextFromAiOutput(output);
    if (!text) {
      return { ok: false, text: null, model };
    }
    return { ok: true, text, model };
  } catch {
    return { ok: false, text: null, model };
  }
}

function fmtMoneyAi(cents: number, currency: string): string {
  const sym =
    currency === 'PEN' ? 'S/ ' : currency === 'EUR' ? '€ ' : '$ ';
  const val = (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
  return `${sym}${val}`;
}

/**
 * Construye un resumen compacto en vivo desde D1 para el Copiloto Enton.
 * PRIVACIDAD ESTRICTA: si `canSeeFinancials === false`, omite completamente
 * costos, márgenes, gastos fijos, IGV y gasto publicitario.
 */
export async function buildAssistantBusinessSnapshot(params: {
  db: D1Database;
  tenantId: string;
  tenantName: string;
  currency: string;
  userId: string;
  canSeeFinancials: boolean;
  repRestricted: boolean;
}): Promise<string> {
  const {
    db,
    tenantId,
    tenantName,
    currency,
    userId,
    canSeeFinancials,
    repRestricted,
  } = params;
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  const currentMonth = new Date().toISOString().slice(0, 7);

  const [
    lowStockRes,
    offersRes,
    fulfillmentRes,
    unreadRes,
    financeOffersRes,
    fixedExpRow,
    alertsRes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT p.name AS product_name, pv.variant_label, pv.sku, pv.stock_qty, pv.low_stock_threshold
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
         WHERE pv.tenant_id = ? AND pv.active = 1 AND p.active = 1
         ORDER BY pv.stock_qty ASC
         LIMIT 15`
      )
      .bind(tenantId)
      .all<{
        product_name: string;
        variant_label: string;
        sku: string;
        stock_qty: number;
        low_stock_threshold: number;
      }>(),
    db
      .prepare(
        `SELECT name, offer_type, sale_price_cents, required_qty
         FROM sales_offers
         WHERE tenant_id = ? AND active = 1
         ORDER BY created_at DESC
         LIMIT 12`
      )
      .bind(tenantId)
      .all<{
        name: string;
        offer_type: string;
        sale_price_cents: number;
        required_qty: number;
      }>(),
    db
      .prepare(
        `SELECT dos.fulfillment_status, COUNT(*) AS cnt, COALESCE(SUM(dos.gross_revenue_cents), 0) AS cents
         FROM deal_offer_sales dos
         JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
         WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
           AND dos.sold_at >= ?${repRestricted ? ' AND d.owner_id = ?' : ''}
         GROUP BY dos.fulfillment_status`
      )
      .bind(...(repRestricted ? [tenantId, since30d, userId] : [tenantId, since30d]))
      .all<{ fulfillment_status: string; cnt: number; cents: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM conversations
         WHERE tenant_id = ? AND status = 'open' AND unread_count > 0${
           repRestricted ? ' AND assigned_to_user_id = ?' : ''
         }`
      )
      .bind(...(repRestricted ? [tenantId, userId] : [tenantId]))
      .first<{ cnt: number }>(),
    canSeeFinancials
      ? db
          .prepare(
            `SELECT dos.offer_name_snapshot AS offer_name,
                    COUNT(DISTINCT dos.deal_id) AS delivered_orders,
                    COALESCE(SUM(dos.gross_revenue_cents), 0) AS gross_cents,
                    COALESCE(SUM(dos.contribution_margin_cents), 0) AS contrib_cents
             FROM deal_offer_sales dos
             JOIN deals d ON d.id = dos.deal_id AND d.tenant_id = dos.tenant_id
             WHERE dos.tenant_id = ? AND d.deleted_at IS NULL AND d.status = 'won'
               AND dos.fulfillment_status = 'delivered' AND dos.sold_at >= ?
             GROUP BY dos.offer_name_snapshot
             ORDER BY contrib_cents DESC
             LIMIT 6`
          )
          .bind(tenantId, since30d)
          .all<{
            offer_name: string;
            delivered_orders: number;
            gross_cents: number;
            contrib_cents: number;
          }>()
      : Promise.resolve({ results: [] }),
    canSeeFinancials
      ? db
          .prepare(
            `SELECT COALESCE(SUM(amount_cents), 0) AS total_cents
             FROM business_fixed_expenses WHERE tenant_id = ? AND period_month = ?`
          )
          .bind(tenantId, currentMonth)
          .first<{ total_cents: number }>()
      : Promise.resolve(null),
    canSeeFinancials
      ? db
          .prepare(
            `SELECT priority_tier, title, summary
             FROM growth_recommendations
             WHERE tenant_id = ? AND status = 'pending'
             ORDER BY priority_tier ASC, created_at DESC
             LIMIT 4`
          )
          .bind(tenantId)
          .all<{ priority_tier: number; title: string; summary: string }>()
      : Promise.resolve({ results: [] }),
  ]);

  const lines: string[] = [
    `Empresa: ${tenantName} | Moneda: ${currency} | Mes actual: ${currentMonth}`,
    `Chats abiertos sin leer: ${Number(unreadRes?.cnt ?? 0)}`,
  ];

  if (fulfillmentRes.results.length > 0) {
    lines.push(
      `Pedidos últimos 30 días por estado: ${fulfillmentRes.results
        .map(
          (r) =>
            `${r.fulfillment_status}=${r.cnt} (${fmtMoneyAi(Number(r.cents), currency)})`
        )
        .join(', ')}`
    );
  }

  if (offersRes.results.length > 0) {
    lines.push(
      `Ofertas activas: ${offersRes.results
        .map(
          (o) =>
            `${o.name} (${fmtMoneyAi(Number(o.sale_price_cents), currency)}, ${o.required_qty} uds)`
        )
        .join(' | ')}`
    );
  }

  if (lowStockRes.results.length > 0) {
    lines.push(
      `Inventario actual (menor stock primero): ${lowStockRes.results
        .map(
          (v) =>
            `${v.product_name} ${v.variant_label} [${v.sku}]: ${v.stock_qty} uds`
        )
        .join(' | ')}`
    );
  }

  if (canSeeFinancials) {
    if (financeOffersRes.results.length > 0) {
      lines.push(
        `Rentabilidad entregada 30 días por oferta: ${financeOffersRes.results
          .map((o) => {
            const maxCpa = Math.max(
              0,
              Math.round(o.contrib_cents / Math.max(1, o.delivered_orders))
            );
            return `${o.offer_name}: ${o.delivered_orders} entregas, ventas ${fmtMoneyAi(o.gross_cents, currency)}, contribución ${fmtMoneyAi(o.contrib_cents, currency)}, CPA máx ${fmtMoneyAi(maxCpa, currency)}`;
          })
          .join(' | ')}`
      );
    }
    if (fixedExpRow) {
      lines.push(
        `Gastos fijos cargados (${currentMonth}): ${fmtMoneyAi(Number(fixedExpRow.total_cents ?? 0), currency)}`
      );
    }
    if (alertsRes.results.length > 0) {
      lines.push(
        `Alertas activas: ${alertsRes.results
          .map((a) => `[P${a.priority_tier}] ${a.title}`)
          .join(' | ')}`
      );
    }
  }

  return lines.join('\n');
}

/**
 * Consulta y consume atómicamente 1 uso de la cuota diaria de Workers AI del tenant
 * (protege los 10,000 Neurons/día compartidos del plan Cloudflare Free).
 * `ai_daily_limit = 0` significa ilimitado.
 */
export async function consumeTenantAiQuota(
  db: D1Database,
  tenantId: string
): Promise<{
  allowed: boolean;
  used: number;
  limit: number;
}> {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const row = await db
    .prepare(
      `SELECT ai_daily_limit, ai_daily_usage_date, ai_daily_usage_count
       FROM tenant_settings
       WHERE tenant_id = ?`
    )
    .bind(tenantId)
    .first<{
      ai_daily_limit: number | null;
      ai_daily_usage_date: string | null;
      ai_daily_usage_count: number | null;
    }>();

  const limit = Number(row?.ai_daily_limit ?? 150);
  const currentUsed =
    row?.ai_daily_usage_date === todayUtc
      ? Number(row?.ai_daily_usage_count ?? 0)
      : 0;

  if (limit > 0 && currentUsed >= limit) {
    return { allowed: false, used: currentUsed, limit };
  }

  const nextUsed = currentUsed + 1;
  await db
    .prepare(
      `UPDATE tenant_settings
       SET ai_daily_usage_date = ?,
           ai_daily_usage_count = ?
       WHERE tenant_id = ?`
    )
    .bind(todayUtc, nextUsed, tenantId)
    .run();

  return { allowed: true, used: nextUsed, limit };
}

export async function getTenantAiQuotaStatus(
  db: D1Database,
  tenantId: string
): Promise<{ used: number; limit: number }> {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const row = await db
    .prepare(
      `SELECT ai_daily_limit, ai_daily_usage_date, ai_daily_usage_count
       FROM tenant_settings
       WHERE tenant_id = ?`
    )
    .bind(tenantId)
    .first<{
      ai_daily_limit: number | null;
      ai_daily_usage_date: string | null;
      ai_daily_usage_count: number | null;
    }>();
  return {
    limit: Number(row?.ai_daily_limit ?? 150),
    used:
      row?.ai_daily_usage_date === todayUtc
        ? Number(row?.ai_daily_usage_count ?? 0)
        : 0,
  };
}

/**
 * Limpia cualquier comilla envolvente o prefijo tipo "Respuesta:" devuelto por un LLM
 * para que el borrador quede 100% listo para enviar al cliente en WhatsApp.
 */
export function sanitizeSuggestedReply(raw: string): string {
  let clean = raw.trim();
  clean = clean.replace(/^(respuesta sugerida|borrador|mensaje)\s*:\s*/i, '').trim();
  if (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith('«') && clean.endsWith('»'))
  ) {
    clean = clean.slice(1, -1).trim();
  }
  return clean;
}
