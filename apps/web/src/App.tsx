import React, { Suspense, lazy } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
} from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrandSplashLoader } from './components/auth/BrandSplashLoader';
import { AgencyLayout } from './components/layout/AgencyLayout';
import { WorkspaceLayout } from './components/layout/WorkspaceLayout';
import { PanelSkeleton } from './components/ui/Skeleton';
import { AuthProvider, useAuth } from './context/AuthContext';
import { InboxRealtimeProvider } from './context/InboxRealtimeContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { LoginPage } from './features/auth/LoginPage';
import {
  firstEnabledRoute,
  getTenantEnabledModules,
  isGrowthStandaloneTenant,
} from './lib/modules';
import { queryClient } from './lib/queryClient';
import { CrmModuleId } from './types/api';

// Code-splitting por ruta/módulo: carga rápida en móvil y en Modo Standalone
const AgencyActivityPage = lazy(() =>
  import('./features/agency/AgencyActivityPage').then((m) => ({
    default: m.AgencyActivityPage,
  }))
);
const AgencyRequestsPage = lazy(() =>
  import('./features/agency/AgencyRequestsPage').then((m) => ({
    default: m.AgencyRequestsPage,
  }))
);
const AgencyTemplatesPage = lazy(() =>
  import('./features/agency/AgencyTemplatesPage').then((m) => ({
    default: m.AgencyTemplatesPage,
  }))
);
const AgencyTenantsPage = lazy(() =>
  import('./features/agency/AgencyTenantsPage').then((m) => ({
    default: m.AgencyTenantsPage,
  }))
);
const AgencyUsersPage = lazy(() =>
  import('./features/agency/AgencyUsersPage').then((m) => ({
    default: m.AgencyUsersPage,
  }))
);
const AgencySaasPage = lazy(() =>
  import('./features/agency/AgencySaasPage').then((m) => ({
    default: m.AgencySaasPage,
  }))
);
const ResetPasswordPage = lazy(() =>
  import('./features/auth/ResetPasswordPage').then((m) => ({
    default: m.ResetPasswordPage,
  }))
);
const AppointmentsPage = lazy(() =>
  import('./features/appointments/AppointmentsPage').then((m) => ({
    default: m.AppointmentsPage,
  }))
);
const PublicBookingPage = lazy(() =>
  import('./features/appointments/PublicBookingPage').then((m) => ({
    default: m.PublicBookingPage,
  }))
);
const PublicOrderTrackingPage = lazy(() =>
  import('./features/public/PublicOrderTrackingPage').then((m) => ({
    default: m.PublicOrderTrackingPage,
  }))
);
const PublicOrderConfirmPage = lazy(() =>
  import('./features/public/PublicOrderConfirmPage').then((m) => ({
    default: m.PublicOrderConfirmPage,
  }))
);
const PublicPlansPage = lazy(() =>
  import('./features/public/PublicPlansPage').then((m) => ({
    default: m.PublicPlansPage,
  }))
);
const PublicLegalPage = lazy(() =>
  import('./features/public/PublicLegalPage').then((m) => ({
    default: m.PublicLegalPage,
  }))
);
const CatalogPage = lazy(() =>
  import('./features/catalog/CatalogPage').then((m) => ({
    default: m.CatalogPage,
  }))
);
const CompaniesListPage = lazy(() =>
  import('./features/companies/CompaniesListPage').then((m) => ({
    default: m.CompaniesListPage,
  }))
);
const CompanyDetailPage = lazy(() =>
  import('./features/companies/CompanyDetailPage').then((m) => ({
    default: m.CompanyDetailPage,
  }))
);
const ContactDetailPage = lazy(() =>
  import('./features/contacts/ContactDetailPage').then((m) => ({
    default: m.ContactDetailPage,
  }))
);
const ContactsListPage = lazy(() =>
  import('./features/contacts/ContactsListPage').then((m) => ({
    default: m.ContactsListPage,
  }))
);
const DashboardPage = lazy(() =>
  import('./features/dashboard/DashboardPage').then((m) => ({
    default: m.DashboardPage,
  }))
);
const ExtensionsCatalogPage = lazy(() =>
  import('./features/extensions/ExtensionsCatalogPage').then((m) => ({
    default: m.ExtensionsCatalogPage,
  }))
);
const ProfitabilityAddonPage = lazy(() =>
  import('./features/profitability/ProfitabilityAddonPage').then((m) => ({
    default: m.ProfitabilityAddonPage,
  }))
);
const GrowthAddonPage = lazy(() =>
  import('./features/growth/GrowthAddonPage').then((m) => ({
    default: m.GrowthAddonPage,
  }))
);
const InboxPage = lazy(() =>
  import('./features/inbox/InboxPage').then((m) => ({
    default: m.InboxPage,
  }))
);
const DealDetailPage = lazy(() =>
  import('./features/pipeline/DealDetailPage').then((m) => ({
    default: m.DealDetailPage,
  }))
);
const PipelinePage = lazy(() =>
  import('./features/pipeline/PipelinePage').then((m) => ({
    default: m.PipelinePage,
  }))
);
const ReportsPage = lazy(() =>
  import('./features/reports/ReportsPage').then((m) => ({
    default: m.ReportsPage,
  }))
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  }))
);
const TasksPage = lazy(() =>
  import('./features/tasks/TasksPage').then((m) => ({
    default: m.TasksPage,
  }))
);

const PageFallback: React.FC = () => (
  <div className="py-4">
    <PanelSkeleton rows={5} />
  </div>
);

const RequireAgency: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'AGENCY_ADMIN') return <Navigate to="/" replace />;
  return <>{children}</>;
};

const RequireWorkspace: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user, activeTenantId, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'AGENCY_ADMIN' && !activeTenantId) {
    return <Navigate to="/agency/tenants" replace />;
  }
  return <>{children}</>;
};

const RequireModule: React.FC<{
  moduleId: CrmModuleId;
  children: React.ReactNode;
}> = ({ moduleId, children }) => {
  const { activeTenant } = useAuth();
  const enabled = getTenantEnabledModules(activeTenant);
  if (!enabled.has(moduleId)) {
    const fallback = firstEnabledRoute(enabled, activeTenant);
    if (fallback !== window.location.pathname) {
      return <Navigate to={fallback} replace />;
    }
    return (
      <div className="py-16 text-center text-sm text-slate-400">
        Esta vista no está habilitada para esta empresa.
      </div>
    );
  }
  return <>{children}</>;
};

const SettingsIndexRedirect: React.FC = () => {
  const { activeTenant } = useAuth();
  const target = isGrowthStandaloneTenant(activeTenant)
    ? '/settings/growth'
    : '/settings/pipeline';
  return <Navigate to={target} replace />;
};

const CatalogRedirectOrPage: React.FC = () => {
  const { activeTenant } = useAuth();
  const enabled = getTenantEnabledModules(activeTenant);
  if (enabled.has('profitability')) {
    return <Navigate to="/profitability/products" replace />;
  }
  return (
    <RequireModule moduleId="catalog">
      <CatalogPage />
    </RequireModule>
  );
};

const AppRoutes: React.FC = () => {
  const { splash } = useAuth();

  return (
    <>
      {splash && (
        <BrandSplashLoader
          brand={splash.brand}
          subtitle={splash.subtitle}
          fadingOut={splash.fadingOut}
        />
      )}

      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/book/:tenantSlug" element={<PublicBookingPage />} />
          <Route path="/track/:token" element={<PublicOrderTrackingPage />} />
          <Route path="/confirm/:token" element={<PublicOrderConfirmPage />} />
          <Route path="/planes" element={<PublicPlansPage />} />
          <Route
            path="/privacidad"
            element={<PublicLegalPage section="privacidad" />}
          />
          <Route
            path="/terminos"
            element={<PublicLegalPage section="terminos" />}
          />
          <Route
            path="/eliminar-datos"
            element={<PublicLegalPage section="eliminar-datos" />}
          />

          {/* Vista de Agencia (Multi-Tenant Super Admin) */}
          <Route
            path="/agency"
            element={
              <RequireAgency>
                <AgencyLayout />
              </RequireAgency>
            }
          >
            <Route index element={<Navigate to="/agency/saas" replace />} />
            <Route path="saas" element={<AgencySaasPage />} />
            <Route path="tenants" element={<AgencyTenantsPage />} />
            <Route path="requests" element={<AgencyRequestsPage />} />
            <Route path="templates" element={<AgencyTemplatesPage />} />
            <Route path="users" element={<AgencyUsersPage />} />
            <Route path="activity" element={<AgencyActivityPage />} />
          </Route>

          {/* Workspace del Cliente (aislado por tenant_id y módulos activos por Agencia) */}
          <Route
            path="/"
            element={
              <RequireWorkspace>
                <WorkspaceLayout />
              </RequireWorkspace>
            }
          >
            <Route
              index
              element={
                <RequireModule moduleId="dashboard">
                  <DashboardPage />
                </RequireModule>
              }
            />
            <Route
              path="inbox"
              element={
                <RequireModule moduleId="inbox">
                  <InboxPage />
                </RequireModule>
              }
            />
            <Route
              path="companies"
              element={
                <RequireModule moduleId="companies">
                  <CompaniesListPage />
                </RequireModule>
              }
            />
            <Route
              path="companies/:id"
              element={
                <RequireModule moduleId="companies">
                  <CompanyDetailPage />
                </RequireModule>
              }
            />
            <Route
              path="contacts"
              element={
                <RequireModule moduleId="contacts">
                  <ContactsListPage />
                </RequireModule>
              }
            />
            <Route
              path="contacts/:id"
              element={
                <RequireModule moduleId="contacts">
                  <ContactDetailPage />
                </RequireModule>
              }
            />
            <Route
              path="pipeline"
              element={
                <RequireModule moduleId="pipeline">
                  <PipelinePage />
                </RequireModule>
              }
            />
            <Route
              path="deals/:id"
              element={
                <RequireModule moduleId="pipeline">
                  <DealDetailPage />
                </RequireModule>
              }
            />
            <Route
              path="reports"
              element={
                <RequireModule moduleId="reports">
                  <ReportsPage />
                </RequireModule>
              }
            />
            <Route
              path="catalog"
              element={
                <CatalogRedirectOrPage />
              }
            />
            <Route
              path="appointments"
              element={
                <RequireModule moduleId="appointments">
                  <AppointmentsPage />
                </RequireModule>
              }
            />
            <Route
              path="profitability"
              element={
                <RequireModule moduleId="profitability">
                  <ProfitabilityAddonPage />
                </RequireModule>
              }
            />
            <Route
              path="profitability/:section"
              element={
                <RequireModule moduleId="profitability">
                  <ProfitabilityAddonPage />
                </RequireModule>
              }
            />
            <Route
              path="growth"
              element={<Navigate to="/growth/overview" replace />}
            />
            <Route
              path="growth/:section"
              element={
                <RequireModule moduleId="growth">
                  <GrowthAddonPage />
                </RequireModule>
              }
            />
            <Route path="extensions" element={<ExtensionsCatalogPage />} />
            <Route
              path="tasks"
              element={
                <RequireModule moduleId="tasks">
                  <TasksPage />
                </RequireModule>
              }
            />
            <Route
              path="settings"
              element={
                <RequireModule moduleId="settings">
                  <SettingsIndexRedirect />
                </RequireModule>
              }
            />
            <Route
              path="settings/:section"
              element={
                <RequireModule moduleId="settings">
                  <SettingsPage />
                </RequireModule>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
};

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <InboxRealtimeProvider>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
            </InboxRealtimeProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
};
