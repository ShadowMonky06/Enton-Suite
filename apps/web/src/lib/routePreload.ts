type RouteLoader = () => Promise<unknown>;

const ROUTE_LOADERS: Array<[prefix: string, load: RouteLoader]> = [
  ['/agency/saas', () => import('../features/agency/AgencySaasPage')],
  ['/agency/tenants', () => import('../features/agency/AgencyTenantsPage')],
  ['/agency/requests', () => import('../features/agency/AgencyRequestsPage')],
  ['/agency/templates', () => import('../features/agency/AgencyTemplatesPage')],
  ['/agency/users', () => import('../features/agency/AgencyUsersPage')],
  ['/agency/activity', () => import('../features/agency/AgencyActivityPage')],
  ['/inbox', () => import('../features/inbox/InboxPage')],
  ['/pipeline', () => import('../features/pipeline/PipelinePage')],
  ['/deals', () => import('../features/pipeline/DealDetailPage')],
  ['/contacts', () => import('../features/contacts/ContactsListPage')],
  ['/companies', () => import('../features/companies/CompaniesListPage')],
  ['/reports', () => import('../features/reports/ReportsPage')],
  ['/tasks', () => import('../features/tasks/TasksPage')],
  ['/appointments', () => import('../features/appointments/AppointmentsPage')],
  ['/catalog', () => import('../features/catalog/CatalogPage')],
  [
    '/profitability',
    () => import('../features/profitability/ProfitabilityAddonPage'),
  ],
  ['/growth', () => import('../features/growth/GrowthAddonPage')],
  [
    '/extensions',
    () => import('../features/extensions/ExtensionsCatalogPage'),
  ],
  ['/settings', () => import('../features/settings/SettingsPage')],
  ['/', () => import('../features/dashboard/DashboardPage')],
];

const preloadedPrefixes = new Set<string>();
let corePreloadScheduled = false;

export function preloadRoute(path: string): void {
  const cleanPath = (path || '/').split('?')[0].split('#')[0];
  const match = ROUTE_LOADERS.find(([prefix]) =>
    prefix === '/' ? cleanPath === '/' : cleanPath.startsWith(prefix)
  );
  if (!match) return;
  const [prefix, load] = match;
  if (preloadedPrefixes.has(prefix)) return;
  preloadedPrefixes.add(prefix);
  void load().catch(() => {
    // Permitir reintentar si falla por red momentánea
    preloadedPrefixes.delete(prefix);
  });
}

export function preloadCoreWorkspaceRoutes(): void {
  if (corePreloadScheduled || typeof window === 'undefined') return;
  corePreloadScheduled = true;

  const run = () => {
    for (const path of ['/', '/inbox', '/pipeline', '/contacts', '/reports']) {
      preloadRoute(path);
    }
  };

  const win = window as Window & {
    requestIdleCallback?: (
      cb: () => void,
      opts?: { timeout: number }
    ) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(run, { timeout: 2500 });
  } else {
    globalThis.setTimeout(run, 1500);
  }
}
