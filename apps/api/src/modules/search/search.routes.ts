import { Hono } from 'hono';
import {
  requireAuth,
  requireTenantContext,
} from '../../middleware/auth.middleware';
import { AppEnv } from '../../types/env';

/**
 * Convierte la búsqueda del usuario en una consulta segura de prefijo FTS5.
 * Ej: "pacifico retail" -> '"pacifico"* "retail"*'
 */
function buildFtsPrefixQuery(raw: string): string | null {
  const tokens = raw
    .trim()
    .replace(/["'*():^]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .slice(0, 6);

  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"*`).join(' ');
}

export const searchRoutes = new Hono<AppEnv>();

searchRoutes.use('*', requireAuth, requireTenantContext);

/**
 * Búsqueda global instantánea (Ctrl+K) usando tablas virtuales FTS5,
 * estrictamente aislada por tenant_id.
 */
searchRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId');
  const user = c.get('user');
  const repRestricted = c.get('repRestricted');
  const enabledModules = c.get('tenantEnabledModules') ?? [];
  const rawQ = c.req.query('q')?.trim() || '';
  if (rawQ.length < 2) {
    return c.json({ companies: [], contacts: [], deals: [] });
  }

  const ftsQuery = buildFtsPrefixQuery(rawQ);
  if (!ftsQuery) {
    return c.json({ companies: [], contacts: [], deals: [] });
  }

  const showCompanies =
    user.role === 'AGENCY_ADMIN' || enabledModules.includes('companies');

  const contactsSql = repRestricted
    ? `SELECT ct.id, ct.first_name, ct.last_name, ct.email, ct.phone, ct.whatsapp_username, ct.whatsapp_bsuid, ct.interest, ct.job_title, ct.company_id, cp.name AS company_name
       FROM contacts_fts f
       JOIN contacts ct ON ct.id = f.entity_id AND ct.tenant_id = f.tenant_id
       LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id
       WHERE f.tenant_id = ? AND contacts_fts MATCH ? AND ct.deleted_at IS NULL AND ct.owner_id = ?
       ORDER BY rank
       LIMIT 8`
    : `SELECT ct.id, ct.first_name, ct.last_name, ct.email, ct.phone, ct.whatsapp_username, ct.whatsapp_bsuid, ct.interest, ct.job_title, ct.company_id, cp.name AS company_name
       FROM contacts_fts f
       JOIN contacts ct ON ct.id = f.entity_id AND ct.tenant_id = f.tenant_id
       LEFT JOIN companies cp ON cp.id = ct.company_id AND cp.tenant_id = ct.tenant_id
       WHERE f.tenant_id = ? AND contacts_fts MATCH ? AND ct.deleted_at IS NULL
       ORDER BY rank
       LIMIT 8`;

  const dealsSql = repRestricted
    ? `SELECT d.id, d.title, d.amount_cents, d.currency, d.status, cp.name AS company_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name,
              ps.name AS stage_name, ps.color AS stage_color
       FROM deals_fts f
       JOIN deals d ON d.id = f.entity_id AND d.tenant_id = f.tenant_id
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE f.tenant_id = ? AND deals_fts MATCH ? AND d.deleted_at IS NULL AND d.owner_id = ?
       ORDER BY rank
       LIMIT 8`
    : `SELECT d.id, d.title, d.amount_cents, d.currency, d.status, cp.name AS company_name,
              TRIM(COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) AS primary_contact_name,
              ps.name AS stage_name, ps.color AS stage_color
       FROM deals_fts f
       JOIN deals d ON d.id = f.entity_id AND d.tenant_id = f.tenant_id
       JOIN pipeline_stages ps ON ps.id = d.stage_id AND ps.tenant_id = d.tenant_id
       LEFT JOIN companies cp ON cp.id = d.company_id AND cp.tenant_id = d.tenant_id
       LEFT JOIN contacts ct ON ct.id = d.primary_contact_id AND ct.tenant_id = d.tenant_id
       WHERE f.tenant_id = ? AND deals_fts MATCH ? AND d.deleted_at IS NULL
       ORDER BY rank
       LIMIT 8`;

  const [companiesRes, contactsRes, dealsRes] = await Promise.all([
    showCompanies
      ? c.env.DB.prepare(
          `SELECT c.id, c.name, c.domain, c.industry, c.account_status
           FROM companies_fts f
           JOIN companies c ON c.id = f.entity_id AND c.tenant_id = f.tenant_id
           WHERE f.tenant_id = ? AND companies_fts MATCH ? AND c.deleted_at IS NULL
           ORDER BY rank
           LIMIT 8`
        )
          .bind(tenantId, ftsQuery)
          .all()
      : Promise.resolve({ results: [] }),
    (repRestricted
      ? c.env.DB.prepare(contactsSql).bind(tenantId, ftsQuery, user.userId)
      : c.env.DB.prepare(contactsSql).bind(tenantId, ftsQuery)
    ).all(),
    (repRestricted
      ? c.env.DB.prepare(dealsSql).bind(tenantId, ftsQuery, user.userId)
      : c.env.DB.prepare(dealsSql).bind(tenantId, ftsQuery)
    ).all(),
  ]);

  return c.json({
    companies: companiesRes.results,
    contacts: contactsRes.results,
    deals: dealsRes.results,
  });
});
