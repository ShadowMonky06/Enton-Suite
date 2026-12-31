import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { TenantInboxHub } from './durable-objects/tenant-inbox-hub';
import { handleInboxWebSocketUpgrade } from './lib/inbox-sync';
import { apiLogger } from './lib/logger';
import { runDailyMediaRetentionCron } from './lib/media-storage';
import { runDailyMetaAdsCron } from './lib/meta-growth';
import { runDailyRepurchaseWorkflowsCron } from './lib/workflows-engine';
import { activitiesRoutes } from './modules/activities/activities.routes';
import { addonsRoutes } from './modules/addons/addons.routes';
import { agencyRoutes } from './modules/agency/agency.routes';
import { publicPlansRoutes } from './modules/agency/public-plans.routes';
import { appointmentsRoutes } from './modules/appointments/appointments.routes';
import { publicBookingRoutes } from './modules/appointments/public-booking.routes';
import { assistantRoutes } from './modules/assistant/assistant.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { broadcastsRoutes } from './modules/broadcasts/broadcasts.routes';
import { catalogRoutes } from './modules/catalog/catalog.routes';
import { commissionsRoutes } from './modules/commissions/commissions.routes';
import { companiesRoutes } from './modules/companies/companies.routes';
import { confirmationsRoutes } from './modules/confirmations/confirmations.routes';
import { publicConfirmRoutes } from './modules/confirmations/public-confirm.routes';
import { contactsRoutes } from './modules/contacts/contacts.routes';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes';
import { dealsRoutes } from './modules/deals/deals.routes';
import { extensionsRoutes } from './modules/extensions/extensions.routes';
import { inboxRoutes } from './modules/inbox/inbox.routes';
import { mediaRoutes } from './modules/media/media.routes';
import { notificationsRoutes } from './modules/notifications/notifications.routes';
import { pipelinesRoutes } from './modules/pipelines/pipelines.routes';
import { profitabilityRoutes } from './modules/profitability/profitability.routes';
import { reportsRoutes } from './modules/reports/reports.routes';
import { searchRoutes } from './modules/search/search.routes';
import { settingsRoutes } from './modules/settings/settings.routes';
import { tagsRoutes } from './modules/tags/tags.routes';
import { teamRoutes } from './modules/team/team.routes';
import { webhooksRoutes } from './modules/webhooks/webhooks.routes';
import { publicTrackingRoutes } from './modules/workflows/public-tracking.routes';
import { workflowsRoutes } from './modules/workflows/workflows.routes';
import { AppEnv } from './types/env';

const DEFAULT_ORIGINS = [
  'https://entonsuite.monniagency.com',
  'https://monniagency.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const LOCAL_DEV_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/;

export const app = new Hono<AppEnv>();

app.use('/api/*', async (c, next) => {
  const configured = c.env.CORS_ORIGINS
    ? c.env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_ORIGINS;
  const allowedSet = new Set(configured);
  const isDev = (c.env.APP_ENV ?? 'development') === 'development';

  const middleware = cors({
    origin: (origin) => {
      if (!origin) return '';
      if (allowedSet.has(origin)) return origin;
      if (isDev && LOCAL_DEV_ORIGIN_RE.test(origin)) return origin;
      return '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Id'],
    maxAge: 600,
  });
  return middleware(c, next);
});

app.onError((err, c) => {
  apiLogger.error('HTTP', 'UNHANDLED_EXCEPTION', {
    path: c.req.path,
    method: c.req.method,
    message: err.message,
  });
  return c.json({ error: 'Error interno del servidor.' }, 500);
});

app.get('/health', (c) => {
  return c.json({
    service: 'enton-suite-api',
    runtime: 'cloudflare-workers',
    version: 'v1',
    status: 'ok',
  });
});

app.route('/api/v1/auth', authRoutes);
app.route('/api/v1/agency', agencyRoutes);
app.route('/api/v1/team', teamRoutes);
app.route('/api/v1/companies', companiesRoutes);
app.route('/api/v1/contacts', contactsRoutes);
app.route('/api/v1/pipelines', pipelinesRoutes);
app.route('/api/v1/deals', dealsRoutes);
app.route('/api/v1/activities', activitiesRoutes);
app.route('/api/v1/tags', tagsRoutes);
app.route('/api/v1/search', searchRoutes);
app.route('/api/v1/dashboard', dashboardRoutes);
app.get('/api/v1/inbox/ws', handleInboxWebSocketUpgrade);
app.route('/api/v1/inbox', inboxRoutes);
app.route('/api/v1/notifications', notificationsRoutes);
app.route('/api/v1/media', mediaRoutes);
app.route('/api/v1/reports', reportsRoutes);
app.route('/api/v1/catalog', catalogRoutes);
app.route('/api/v1/profitability', profitabilityRoutes);
app.route('/api/v1/confirmations', confirmationsRoutes);
app.route('/api/v1/broadcasts', broadcastsRoutes);
app.route('/api/v1/commissions', commissionsRoutes);
app.route('/api/v1/appointments', appointmentsRoutes);
app.route('/api/v1/assistant', assistantRoutes);
app.route('/api/v1/addons', addonsRoutes);
app.route('/api/v1/extensions', extensionsRoutes);
app.route('/api/v1/public/booking', publicBookingRoutes);
app.route('/api/v1/public/plans', publicPlansRoutes);
app.route('/api/v1/public/track', publicTrackingRoutes);
app.route('/api/v1/public/confirm', publicConfirmRoutes);
app.route('/api/v1/workflows', workflowsRoutes);
app.route('/api/v1/settings', settingsRoutes);
app.route('/api/v1/webhooks', webhooksRoutes);

export { TenantInboxHub };

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      Promise.all([
        runDailyMetaAdsCron(env),
        runDailyRepurchaseWorkflowsCron(env),
        runDailyMediaRetentionCron(env),
      ])
    );
  },
} satisfies ExportedHandler<AppEnv['Bindings']>;
