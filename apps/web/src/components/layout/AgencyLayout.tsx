import React, { Suspense, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  CreditCard,
  Inbox,
  KeyRound,
  Layers,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiClient } from '../../lib/apiClient';
import { preloadRoute } from '../../lib/routePreload';
import { EntonLogo } from '../common/EntonLogo';
import { ChangePasswordForm } from '../security/ChangePasswordForm';
import { Modal } from '../ui/Modal';
import { PanelSkeleton } from '../ui/Skeleton';

export const AgencyLayout: React.FC = () => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const isFetching = useIsFetching() > 0;

  const { data: tenantsData } = useQuery({
    queryKey: ['agency-tenants'],
    queryFn: apiClient.getAgencyTenants,
    staleTime: 30_000,
  });
  const { data: templatesData } = useQuery({
    queryKey: ['agency-templates'],
    queryFn: apiClient.getAgencyTemplates,
    staleTime: 30_000,
  });
  const { data: usersData } = useQuery({
    queryKey: ['agency-users'],
    queryFn: apiClient.getAgencyUsers,
    staleTime: 30_000,
  });
  const { data: requestsData } = useQuery({
    queryKey: ['agency-requests', 'all'],
    queryFn: () => apiClient.getAgencyRequests('all'),
    staleTime: 30_000,
  });
  const { data: saasData } = useQuery({
    queryKey: ['agency-saas-overview'],
    queryFn: apiClient.getAgencySaasOverview,
    staleTime: 30_000,
  });

  const tenantsCount = tenantsData?.tenants.length;
  const templatesCount = templatesData?.templates.length;
  const usersCount = usersData?.users.length;
  const pendingReqCount = requestsData?.pending_count ?? 0;
  const billingAlertsCount =
    (saasData?.summary.past_due_tenants ?? 0) +
    (saasData?.summary.expiring_soon_count ?? 0);

  const tabs = [
    {
      to: '/agency/saas',
      label:
        billingAlertsCount > 0
          ? `Control SaaS (${billingAlertsCount})`
          : 'Control SaaS',
      icon: CreditCard,
    },
    {
      to: '/agency/tenants',
      label: tenantsCount != null ? `Empresas (${tenantsCount})` : 'Empresas',
      icon: Building2,
    },
    {
      to: '/agency/requests',
      label: `Peticiones (${pendingReqCount})`,
      icon: Inbox,
    },
    {
      to: '/agency/templates',
      label:
        templatesCount != null ? `Plantillas (${templatesCount})` : 'Plantillas',
      icon: Layers,
    },
    {
      to: '/agency/users',
      label: usersCount != null ? `Usuarios (${usersCount})` : 'Usuarios',
      icon: Users,
    },
    {
      to: '/agency/activity',
      label: 'Actividad',
      icon: Activity,
    },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <a
        href="#agency-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-xs focus:font-semibold"
      >
        Saltar al contenido principal
      </a>

      {/* Barra superior compacta de 1 línea (paridad exacta con EntonGrowth Super Admin) */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
        {isFetching && (
          <div
            aria-hidden="true"
            className="absolute top-0 inset-x-0 h-[2.5px] bg-indigo-500/20 overflow-hidden"
          >
            <div className="h-full w-1/2 bg-gradient-to-r from-indigo-500 via-sky-400 to-indigo-500 animate-pulse" />
          </div>
        )}
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <EntonLogo
            size="sm"
            subtitle={`${user?.name ?? 'Agencia'} · Control global`}
            badge={
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                Agencia
              </span>
            }
          />

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSecurityModalOpen(true)}
              title="Seguridad y cambiar contraseña"
              aria-label="Seguridad y cambiar contraseña"
              className="h-9 inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-lg bg-slate-900 border border-slate-800 text-xs font-medium text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Seguridad</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="h-9 inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-lg bg-slate-900 border border-slate-800 text-xs font-medium text-slate-300 hover:text-rose-300 hover:border-rose-500/40 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Cerrar sesión</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark'
                  ? 'Cambiar a modo claro'
                  : 'Cambiar a modo oscuro'
              }
              title={
                theme === 'dark'
                  ? 'Cambiar a modo claro'
                  : 'Cambiar a modo oscuro'
              }
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/50 text-slate-300 transition-transform active:scale-90"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-indigo-500" />
              )}
            </button>
          </div>
        </div>
      </header>

      <main
        id="agency-main"
        tabIndex={-1}
        className="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-6 space-y-6 focus:outline-none"
      >
        {/* Cabecera ejecutiva + Tabs segmentados tipo cápsula (paridad EntonGrowth) */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight flex items-center gap-2">
              <ShieldCheck
                className="h-5 w-5 text-indigo-400 shrink-0"
                aria-hidden="true"
              />
              Dashboard de Agencia (Super Admin)
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Administra tus empresas clientes, plantillas editables, Add-Ons activos, branding y equipo comercial.
            </p>
          </div>

          <nav
            aria-label="Secciones de Agencia"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-800 overflow-x-auto no-scrollbar max-w-full"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <NavLink
                  key={tab.to}
                  to={tab.to}
                  onMouseEnter={() => preloadRoute(tab.to)}
                  onFocus={() => preloadRoute(tab.to)}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
                      isActive
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                    }`
                  }
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {tab.label}
                </NavLink>
              );
            })}
          </nav>
        </div>

        <Suspense
          fallback={
            <div className="space-y-4 py-2">
              <div className="flex items-center gap-2 text-xs text-indigo-400 font-medium">
                <span className="h-2 w-2 rounded-full bg-indigo-500 animate-ping" />
                Cargando módulo...
              </div>
              <PanelSkeleton rows={5} />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>

      <Modal
        open={securityModalOpen}
        onClose={() => setSecurityModalOpen(false)}
        title="Seguridad de tu cuenta"
        subtitle="Actualiza tu contraseña de Super Admin y revoca sesiones activas en otros dispositivos."
        size="md"
      >
        <ChangePasswordForm compact />
      </Modal>
    </div>
  );
};
