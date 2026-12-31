import { Hono } from 'hono';
import {
  DEFAULT_META_SPEND_TIERS,
  loadPlanCatalog,
} from '../../lib/saas-plans';
import { AppEnv } from '../../types/env';

export const publicPlansRoutes = new Hono<AppEnv>();

/**
 * Endpoint público de catálogo de planes (sin autenticación, con CORS abierto).
 * Alimenta tanto la ruta interna /planes como cualquier landing externa de Enton.
 */
publicPlansRoutes.get('/', async (c) => {
  const catalog = await loadPlanCatalog(c.env.DB);
  const webPlans = catalog.filter((p) => p.show_on_web);

  const extraUserPriceCents =
    webPlans[0]?.extra_user_price_cents ??
    catalog[0]?.extra_user_price_cents ??
    3900;
  const currency = webPlans[0]?.currency ?? 'PEN';
  const taxNote = webPlans[0]?.tax_note ?? 'Sin IGV';

  c.header('Access-Control-Allow-Origin', '*');
  c.header('Cache-Control', 'public, max-age=60');

  return c.json({
    plans: webPlans,
    extras: {
      currency,
      tax_note: taxNote,
      extra_user_price_cents: extraUserPriceCents,
      meta_spend_tiers: DEFAULT_META_SPEND_TIERS,
    },
  });
});
