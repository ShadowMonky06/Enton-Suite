import { apiClient } from './apiClient';
import { queryClient } from './queryClient';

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
let hoverPrefetchTimer: number | null = null;

function cleanRoutePath(path: string): string {
  return (path || '/').split('?')[0].split('#')[0];
}

export function preloadRoute(path: string): void {
  const cleanPath = cleanRoutePath(path);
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

export function prefetchRouteData(path: string): void {
  const cleanPath = cleanRoutePath(path);
  const staleTime = 60_000;

  if (cleanPath === '/') {
    void queryClient.prefetchQuery({
      queryKey: ['dashboard-summary'],
      queryFn: apiClient.getDashboardSummary,
      staleTime,
    });
    return;
  }

  if (cleanPath.startsWith('/reports')) {
    const todayIso = new Date().toISOString().slice(0, 10);
    void queryClient.prefetchQuery({
      queryKey: ['report-daily', todayIso],
      queryFn: () => apiClient.getDailyReport(todayIso),
      staleTime,
    });
    return;
  }

  if (cleanPath.startsWith('/pipeline')) {
    void queryClient.prefetchQuery({
      queryKey: ['pipelines'],
      queryFn: apiClient.getPipelines,
      staleTime,
    });
    return;
  }

  if (cleanPath.startsWith('/tasks')) {
    void queryClient.prefetchQuery({
      queryKey: ['tasks', 'pending', 'all'],
      queryFn: () =>
        apiClient.getActivities({
          view: 'tasks',
          bucket: 'pending',
        }),
      staleTime,
    });
  }
}

export function scheduleRoutePreload(path: string): void {
  // 1) Código JS inmediato (cached por el navegador)
  preloadRoute(path);
  // 2) Datos tras hover intent de 120 ms (evita barridos accidentales)
  cancelRoutePreload();
  hoverPrefetchTimer = globalThis.setTimeout(() => {
    hoverPrefetchTimer = null;
    prefetchRouteData(path);
  }, 120) as unknown as number;
}

export function cancelRoutePreload(): void {
  if (hoverPrefetchTimer !== null) {
    globalThis.clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = null;
  }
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
