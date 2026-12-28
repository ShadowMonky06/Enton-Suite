import React, { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Bell,
  Building2,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronRight,
  ChevronsUpDown,
  DollarSign,
  GitBranch,
  Inbox,
  Kanban,
  KeyRound,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  MessageCircle,
  MessageSquare,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Pin,
  PinOff,
  Puzzle,
  Search,
  Settings,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  TrendingUp,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useInboxRealtime } from '../../context/InboxRealtimeContext';
import { useTheme } from '../../context/ThemeContext';
import { apiClient } from '../../lib/apiClient';
import {
  getTenantEnabledModules,
  isGrowthStandaloneTenant,
} from '../../lib/modules';
import {
  cancelRoutePreload,
  preloadCoreWorkspaceRoutes,
  preloadRoute,
  scheduleRoutePreload,
} from '../../lib/routePreload';
import { CrmModuleId, Tenant } from '../../types/api';
import { TenantModulesModal } from '../../features/agency/TenantModulesModal';
import {
  DEFAULT_ENTON_CRM_BRAND,
  tenantToActiveBrand,
} from '../auth/DynamicBrandBackdrop';
import { EntonAssistantDrawer } from '../assistant/EntonAssistantDrawer';
import { EntonBrandMark } from '../common/EntonLogo';
import { ChangePasswordForm } from '../security/ChangePasswordForm';
import { Modal } from '../ui/Modal';
import { PanelSkeleton } from '../ui/Skeleton';
import { GlobalSearchModal } from './GlobalSearchModal';
import { NotificationsBell } from './NotificationsBell';

export const NAV_ITEMS: Array<{
  id: CrmModuleId;
  to: string;
  label: string;
  mobileLabel: string;
  subtitle: string;
  shortcut?: string;
  group: 'core' | 'addon' | 'extension';
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'dashboard',
    to: '/',
    label: 'Resumen',
    mobileLabel: 'Resumen',
    subtitle: 'Metas y estado del día',
    shortcut: 'D',
    group: 'core',
    icon: LayoutDashboard,
  },
  {
    id: 'inbox',
    to: '/inbox',
    label: 'Bandeja',
    mobileLabel: 'Bandeja',
    subtitle: 'WhatsApp, IG y web',
    shortcut: 'I',
    group: 'core',
    icon: Inbox,
  },
  {
    id: 'pipeline',
    to: '/pipeline',
    label: 'Embudo de Ventas',
    mobileLabel: 'Embudo',
    subtitle: 'Oportunidades y cierres',
    shortcut: 'P',
    group: 'core',
    icon: Kanban,
  },
  {
    id: 'contacts',
    to: '/contacts',
    label: 'Contactos',
    mobileLabel: 'Contactos',
    subtitle: 'Leads y clientes',
    shortcut: 'C',
    group: 'core',
    icon: Users,
  },
  {
    id: 'reports',
    to: '/reports',
    label: 'Reportes',
    mobileLabel: 'Reportes',
    subtitle: 'Diario y operacional',
    shortcut: 'R',
    group: 'core',
    icon: BarChart3,
  },
  {
    id: 'tasks',
    to: '/tasks',
    label: 'Tareas',
    mobileLabel: 'Tareas',
    subtitle: 'Seguimiento comercial',
    shortcut: 'T',
    group: 'core',
    icon: CheckSquare,
  },
  {
    id: 'profitability',
    to: '/profitability',
    label: 'Rentabilidad',
    mobileLabel: 'Rentab.',
    subtitle: 'Ofertas, SKUs e IGV',
    group: 'addon',
    icon: PieChart,
  },
  {
    id: 'appointments',
    to: '/appointments',
    label: 'Agenda y Citas',
    mobileLabel: 'Agenda',
    subtitle: 'Calendario y reservas',
    shortcut: 'A',
    group: 'addon',
    icon: CalendarDays,
  },
  {
    id: 'catalog',
    to: '/catalog',
    label: 'Productos',
    mobileLabel: 'Catálogo',
    subtitle: 'Cotizaciones y abonos',
    group: 'addon',
    icon: Package,
  },
  {
    id: 'companies',
    to: '/companies',
    label: 'Empresas',
    mobileLabel: 'Empresas',
    subtitle: 'Cuentas corporativas',
    group: 'addon',
    icon: Building2,
  },
  {
    id: 'growth',
    to: '/growth/overview',
    label: 'EntonGrowth',
    mobileLabel: 'Growth',
    subtitle: 'Pauta, CAPI y rentabilidad',
    shortcut: 'G',
    group: 'extension',
    icon: TrendingUp,
  },
  {
    id: 'settings',
    to: '/settings/pipeline',
    label: 'Configuración',
    mobileLabel: 'Config',
    subtitle: 'Equipo, reglas y canales',
    group: 'core',
    icon: Settings,
  },
];

/**
 * Menú contextual dedicado para la extensión EntonGrowth
 * (reemplaza el sidebar principal al entrar, con botón "← Volver a Enton Suite").
 */
export const ENTON_GROWTH_MENU_ITEMS = [
  {
    id: 'overview',
    to: '/growth/overview',
    label: 'Resumen y Metas',
    mobileLabel: 'Resumen',
    subtitle: 'Objetivos del mes',
    icon: Target,
  },
  {
    id: 'capi',
    to: '/growth/capi',
    label: 'Visitas y Medición',
    mobileLabel: 'CAPI',
    subtitle: 'CAPI y calidad EMQ',
    icon: Activity,
  },
  {
    id: 'creatives',
    to: '/growth/creatives',
    label: 'Anuncios y Videos',
    mobileLabel: 'Anuncios',
    subtitle: 'Resultados y notas',
    icon: Layers,
  },
  {
    id: 'profitability',
    to: '/growth/profitability',
    label: 'Ganancias por Producto',
    mobileLabel: 'Ganancias',
    subtitle: 'Costos y recompra LTA',
    icon: DollarSign,
  },
  {
    id: 'recommendations',
    to: '/growth/recommendations',
    label: 'Acciones Sugeridas',
    mobileLabel: 'Acciones',
    subtitle: 'Prioridades P1 → P4',
    icon: Sparkles,
  },
  {
    id: 'settings',
    to: '/growth/settings',
    label: 'Comisiones y Metas',
    mobileLabel: 'Metas',
    subtitle: 'Tarifas y objetivos',
    icon: Sliders,
  },
] as const;

/**
 * Menú contextual dedicado para Configuración
 * (patrón Linear / Stripe: reemplaza el sidebar principal y permite retroceder).
 */
export const SETTINGS_MENU_ITEMS = [
  {
    id: 'pipeline',
    to: '/settings/pipeline',
    label: 'Embudo y Etiquetas',
    mobileLabel: 'Embudo',
    subtitle: 'Etapas, rotting y etiquetas',
    icon: Sliders,
  },
  {
    id: 'team',
    to: '/settings/team',
    label: 'Equipo y Privacidad',
    mobileLabel: 'Equipo',
    subtitle: 'Asesores y anti-fuga',
    icon: Users,
  },
  {
    id: 'fields',
    to: '/settings/fields',
    label: 'Campos del Rubro',
    mobileLabel: 'Campos',
    subtitle: 'Atributos a medida',
    icon: SlidersHorizontal,
  },
  {
    id: 'whatsapp',
    to: '/settings/whatsapp',
    label: 'WhatsApp Business',
    mobileLabel: 'WhatsApp',
    subtitle: 'Cloud API, plantillas y Tech Provider',
    icon: MessageCircle,
  },
  {
    id: 'channels',
    to: '/settings/channels',
    label: 'Otros Canales y Atajos',
    mobileLabel: 'Canales',
    subtitle: 'Instagram, Email, / y multimedia',
    icon: MessageSquare,
  },
  {
    id: 'growth',
    to: '/settings/growth',
    label: 'EntonGrowth (Meta CAPI y Ads)',
    mobileLabel: 'Growth',
    subtitle: 'Píxel CAPI y Meta Ads',
    icon: TrendingUp,
    requiresGrowth: true,
  },
  {
    id: 'workflows',
    to: '/settings/workflows',
    label: 'Flujos de Trabajo (Workflows)',
    mobileLabel: 'Flujos',
    subtitle: 'Mensajes, plantillas y seguimiento',
    icon: GitBranch,
  },
  {
    id: 'webhooks',
    to: '/settings/webhooks',
    label: 'Webhooks y Automatización',
    mobileLabel: 'Webhooks',
    subtitle: 'Round-Robin e integraciones',
    icon: Webhook,
  },
  {
    id: 'notifications',
    to: '/settings/notifications',
    label: 'Notificaciones y App',
    mobileLabel: 'Alertas',
    subtitle: 'Desktop, Push móvil y PWA',
    icon: Bell,
  },
  {
    id: 'security',
    to: '/settings/security',
    label: 'Seguridad y Clave',
    mobileLabel: 'Clave',
    subtitle: 'Contraseña y sesiones',
    icon: KeyRound,
  },
] as const;

type SidebarContext = 'main' | 'growth' | 'settings';

export const WorkspaceLayout: React.FC = () => {
  const {
    user,
    activeTenant,
    logout,
    clearTenantWorkspace,
    selectTenantWorkspace,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [modulesModalOpen, setModulesModalOpen] = useState(false);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [tenantMenuOpen, setTenantMenuOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('enton_sidebar_pinned') === '1';
    } catch {
      return false;
    }
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [sidebarHovered, setSidebarHovered] = useState<boolean>(false);
  const gChordRef = useRef<number>(0);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const isFetching = useIsFetching() > 0;

  useEffect(() => {
    if (!activeTenant?.id) return;
    preloadCoreWorkspaceRoutes();
  }, [activeTenant?.id]);

  useEffect(() => {
    return () => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
      }
      if (collapseTimerRef.current !== null) {
        window.clearTimeout(collapseTimerRef.current);
      }
      cancelRoutePreload();
    };
  }, []);

  const isRailDocked = !sidebarPinned && sidebarCollapsed;
  const isDesktopCompact = isRailDocked && !sidebarHovered && !tenantMenuOpen;
  const showFullSidebar = mobileMenuOpen || !isDesktopCompact;

  const EASE_SIDEBAR = 'duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]';
  const labelTransitionClass = `min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
    showFullSidebar
      ? 'opacity-100 max-w-[185px] ml-3 flex-1'
      : 'opacity-0 max-w-0 ml-0 pointer-events-none'
  }`;
  const btnLabelClass = `overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
    showFullSidebar
      ? 'opacity-100 max-w-[185px] ml-2'
      : 'opacity-0 max-w-0 ml-0 pointer-events-none'
  }`;
  const sectionHeadingClass = `px-3 overflow-hidden whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500 transition-[opacity,height,margin,padding] ${EASE_SIDEBAR} ${
    showFullSidebar ? 'h-5 pt-1 pb-0.5 opacity-100' : 'h-0 pt-0 pb-0 opacity-0'
  }`;
  const sectionDividerClass = `border-t border-slate-800/70 mx-2 transition-[opacity,height,margin] ${EASE_SIDEBAR} ${
    showFullSidebar ? 'opacity-0 h-0 my-0' : 'opacity-100 h-px my-1'
  }`;

  const handleSidebarMouseEnter = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (isRailDocked) {
      setSidebarHovered(true);
    }
  };

  const handleSidebarMouseLeave = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      setSidebarHovered(false);
    }, 200);
  };

  const toggleSidebarPin = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    setSidebarPinned((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('enton_sidebar_pinned', next ? '1' : '0');
      } catch {
        // Ignorar errores de almacenamiento local
      }
      if (next) {
        setSidebarCollapsed(false);
      } else {
        setSidebarCollapsed(true);
        setSidebarHovered(false);
      }
      return next;
    });
  };

  const handleSidebarSelect = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    setMobileMenuOpen(false);
    if (!sidebarPinned) {
      setTenantMenuOpen(false);
      // Desacopla el inicio de la transición de ancho para que React pinte primero el nuevo módulo
      collapseTimerRef.current = window.setTimeout(() => {
        collapseTimerRef.current = null;
        setSidebarCollapsed(true);
        setSidebarHovered(false);
      }, 70);
    }
  };

  const userInitials =
    (user?.name || 'U')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'U';
  const lastMainRouteRef = useRef<string>('/');
  const sidebarInboxVersionRef = useRef<number | null>(null);
  const sidebarUnreadRef = useRef<number>(0);

  const isAgency = user?.role === 'AGENCY_ADMIN';
  const canExploreCatalog =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';
  const brand = activeTenant
    ? tenantToActiveBrand(activeTenant)
    : DEFAULT_ENTON_CRM_BRAND;

  const businessModel = activeTenant?.business_model ?? 'B2C';
  const isGrowthStandalone = isGrowthStandaloneTenant(activeTenant);
  const tenantModules = getTenantEnabledModules(activeTenant);
  const inboxEnabled = !isGrowthStandalone && tenantModules.has('inbox');
  const growthEnabled = canExploreCatalog && tenantModules.has('growth');
  const settingsEnabled = tenantModules.has('settings');
  const visibleSettingsItems = SETTINGS_MENU_ITEMS.filter((item) => {
    if (isGrowthStandalone) {
      if (item.id === 'growth') return canExploreCatalog;
      if (item.id === 'team') return canExploreCatalog;
      if (item.id === 'notifications') return true;
      if (item.id === 'security') return true;
      return false;
    }
    if ('requiresGrowth' in item && item.requiresGrowth && !growthEnabled) {
      return false;
    }
    if (
      !canExploreCatalog &&
      (item.id === 'whatsapp' ||
        item.id === 'channels' ||
        item.id === 'growth' ||
        item.id === 'workflows' ||
        item.id === 'webhooks')
    ) {
      return false;
    }
    return true;
  });

  // Contexto activo de la barra lateral según la ruta (escalable para futuras extensiones)
  const sidebarContext: SidebarContext = location.pathname.startsWith('/settings')
    ? 'settings'
    : isGrowthStandalone || location.pathname.startsWith('/growth')
      ? 'growth'
      : 'main';

  // Recordar la última ruta principal de Enton Suite para retroceder al punto exacto
  useEffect(() => {
    if (sidebarContext === 'main') {
      lastMainRouteRef.current = location.pathname || '/';
    }
  }, [sidebarContext, location.pathname]);

  const { data: agencyTenantsData } = useQuery({
    queryKey: ['agency-tenants'],
    queryFn: apiClient.getAgencyTenants,
    enabled: isAgency,
    staleTime: 60_000,
  });
  const agencyTenants = agencyTenantsData?.tenants ?? [];

  const isInboxRoute = location.pathname.startsWith('/inbox');
  const inboxRealtime = useInboxRealtime();

  useEffect(() => {
    sidebarInboxVersionRef.current = null;
    sidebarUnreadRef.current = 0;
  }, [activeTenant?.id]);

  // Cuando WebSocket (Durable Object) está en vivo, el badge se actualiza por push (<100 ms) sin polling.
  // Solo si WS cae a fallback activamos el pulso O(1) cada 45 s fuera de /inbox.
  const { data: unreadData } = useQuery({
    queryKey: ['inbox-unread-count', activeTenant?.id],
    queryFn: async () => {
      const pulse = await apiClient.getInboxPulse({
        since_version: sidebarInboxVersionRef.current,
      });
      sidebarInboxVersionRef.current = pulse.version;
      if (pulse.changed && typeof pulse.unread_total === 'number') {
        sidebarUnreadRef.current = pulse.unread_total;
      }
      return {
        unread_total: sidebarUnreadRef.current,
        open_count: 0,
      };
    },
    enabled: inboxEnabled,
    refetchInterval:
      isInboxRoute || inboxRealtime.status === 'live' ? false : 45_000,
    refetchIntervalInBackground: false,
  });
  const unreadTotal = inboxEnabled ? (unreadData?.unread_total ?? 0) : 0;

  const { data: growthRecsData } = useQuery({
    queryKey: ['growth-recommendations-count', activeTenant?.id],
    queryFn: apiClient.getGrowthRecommendations,
    enabled: growthEnabled,
    staleTime: 60_000,
  });
  const pendingGrowthRecs = growthEnabled
    ? (growthRecsData?.recommendations ?? []).filter(
        (r) => r.status === 'pending'
      ).length
    : 0;

  const { data: assistantCtx } = useQuery({
    queryKey: ['assistant-context', activeTenant?.id],
    queryFn: () => apiClient.getAssistantContext(30),
    enabled: Boolean(activeTenant?.id),
    staleTime: 45_000,
  });
  const assistantAttentionCount =
    assistantCtx?.badges.total_attention_count ?? 0;

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (!tenantModules.has(item.id)) return false;
    // Cuando Rentabilidad está activo, Productos y Variantes vive dentro de Rentabilidad
    if (item.id === 'catalog' && tenantModules.has('profitability')) {
      return false;
    }
    return true;
  });
  const coreItems = visibleNav.filter(
    (item) => item.group === 'core' && item.id !== 'settings'
  );
  const addonItems = visibleNav.filter((item) => item.group === 'addon');

  // Atajos de teclado globales (Ctrl+K y G+tecla)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        setTenantMenuOpen(false);
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      const now = Date.now();
      if (key === 'g' && now - gChordRef.current > 900) {
        gChordRef.current = now;
        return;
      }

      if (now - gChordRef.current <= 900) {
        const match = visibleNav.find(
          (item) => item.shortcut?.toLowerCase() === key
        );
        if (match) {
          e.preventDefault();
          gChordRef.current = 0;
          navigate(match.to);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, visibleNav]);

  const handleReturnToSuite = () => {
    setMobileMenuOpen(false);
    if (isGrowthStandalone) {
      navigate('/growth/overview');
      return;
    }
    const target = lastMainRouteRef.current || '/';
    navigate(target);
  };

  const handleBackToAgency = () => {
    clearTenantWorkspace();
    navigate('/agency/tenants');
  };

  const handleSwitchTenant = (tenant: Tenant) => {
    setTenantMenuOpen(false);
    setMobileMenuOpen(false);
    selectTenantWorkspace(tenant);
    navigate(isGrowthStandaloneTenant(tenant) ? '/growth/overview' : '/');
  };

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await logout();
    navigate('/login');
  };

  const renderMainNavLink = (item: (typeof NAV_ITEMS)[number]) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.id}
        to={item.to}
        end={item.to === '/'}
        title={!showFullSidebar ? item.label : undefined}
        onMouseEnter={() => scheduleRoutePreload(item.to)}
        onMouseLeave={cancelRoutePreload}
        onFocus={() => preloadRoute(item.to)}
        onClick={handleSidebarSelect}
        className={({ isActive }) =>
          `relative w-full flex items-center pl-[14px] pr-2.5 py-2.5 lg:py-2 rounded-lg text-left transition-colors border overflow-hidden ${
            isActive
              ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border-transparent'
          }`
        }
      >
        {({ isActive }) => (
          <>
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                style={{ backgroundColor: brand.brand_primary }}
              />
            )}
            <span className="relative inline-flex shrink-0">
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive ? 'text-indigo-400' : 'text-slate-500'
                }`}
              />
              {item.id === 'inbox' && unreadTotal > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute -top-1 -right-1 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-slate-950 transition-opacity ${EASE_SIDEBAR} ${
                    showFullSidebar ? 'opacity-0' : 'opacity-100'
                  }`}
                />
              )}
            </span>
            <div className={labelTransitionClass}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate">
                  {item.label}
                </span>
                {item.id === 'inbox' && unreadTotal > 0 && (
                  <span
                    aria-label={`${unreadTotal} mensajes sin leer`}
                    className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 leading-none shrink-0"
                  >
                    {unreadTotal > 99 ? '99+' : unreadTotal}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {item.subtitle}
              </p>
            </div>
          </>
        )}
      </NavLink>
    );
  };

  // Accesos rápidos móviles contextuales según la vista del sidebar
  const mobileMainQuickItems = coreItems.slice(0, 4);
  const mobileMainOverflow =
    visibleNav.length > 4 || growthEnabled || canExploreCatalog;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-xs focus:font-semibold focus:shadow-xl"
      >
        Saltar al contenido principal
      </a>

      {/* Backdrop móvil (< lg) */}
      <div
        aria-hidden="true"
        onClick={() => setMobileMenuOpen(false)}
        className={`fixed inset-0 z-40 bg-black/60 backdrop-blur-sm transition-opacity duration-200 lg:hidden ${
          mobileMenuOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Sidebar Contextual Drill-Down en flujo (empuja suavemente el contenido sin superponerse) */}
      <aside
        aria-label="Navegación principal"
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r border-slate-800/80 bg-slate-950/95 backdrop-blur-xl flex flex-col overflow-x-hidden transform transition-[transform,width] ${EASE_SIDEBAR} lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:z-auto lg:max-w-none lg:translate-x-0 ${
          showFullSidebar ? 'lg:w-64' : 'lg:w-[68px]'
        } ${
          mobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        {/* Cabecera de marca con isotipo fijo y texto con fade suave */}
        <div className="h-14 sm:h-16 pl-[15px] pr-3 flex items-center justify-between border-b border-slate-800/80 shrink-0 overflow-hidden">
          <div className="flex items-center min-w-0 flex-1">
            <div
              className="h-9 w-9 rounded-[24%] shadow-md shadow-indigo-500/20 overflow-hidden shrink-0"
              title="EntonSuite"
            >
              <EntonBrandMark />
            </div>
            <div
              className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                showFullSidebar
                  ? 'opacity-100 max-w-[155px] ml-2.5'
                  : 'opacity-0 max-w-0 ml-0 pointer-events-none'
              }`}
            >
              <p className="text-sm font-bold tracking-tight text-slate-100 leading-none truncate">
                Enton<span className="text-indigo-400">Suite</span>
              </p>
              <p className="text-[11px] text-slate-400 mt-1 truncate">
                {isGrowthStandalone
                  ? sidebarContext === 'settings'
                    ? 'EntonGrowth · Ajustes'
                    : 'EntonGrowth · Pauta y Rentabilidad'
                  : sidebarContext === 'growth'
                    ? 'Extensión · EntonGrowth'
                    : sidebarContext === 'settings'
                      ? 'Configuración del Espacio'
                      : activeTenant?.workspace_mode === 'standalone'
                        ? 'Modo Standalone'
                        : 'Gestión Comercial'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleSidebarPin}
            title={
              sidebarPinned
                ? 'Desfijar barra lateral (contraer automáticamente al elegir módulo)'
                : 'Fijar barra lateral abierta'
            }
            aria-label={
              sidebarPinned ? 'Desfijar barra lateral' : 'Fijar barra lateral'
            }
            aria-pressed={sidebarPinned}
            className={`hidden lg:inline-flex items-center justify-center rounded-lg border shrink-0 overflow-hidden transition-[opacity,width,border-color,background-color] ${EASE_SIDEBAR} ${
              showFullSidebar
                ? 'opacity-100 w-8 h-8'
                : 'opacity-0 w-0 h-8 border-transparent pointer-events-none'
            } ${
              sidebarPinned
                ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300 hover:bg-indigo-500/25'
                : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
            }`}
          >
            {sidebarPinned ? (
              <Pin className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <PinOff className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Cerrar menú"
            className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* =================== VISTA CONTEXTUAL: ENTONGROWTH =================== */}
        {sidebarContext === 'growth' ? (
          <div
            key="ctx-growth"
            className="animate-eg-sidebar-in flex-1 flex flex-col min-h-0"
          >
            <div className="px-2.5 py-3 border-b border-slate-800/80 space-y-2.5 shrink-0 overflow-hidden">
              {isGrowthStandalone ? (
                isAgency && (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      title="Volver a Vista de Agencia"
                      onClick={() => {
                        handleSidebarSelect();
                        handleBackToAgency();
                      }}
                      className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-500/25 transition-colors overflow-hidden"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className={btnLabelClass}>
                        Volver a Vista de Agencia
                      </span>
                    </button>
                    {activeTenant && (
                      <button
                        type="button"
                        title="Modo de Producto / Módulos"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setModulesModalOpen(true);
                        }}
                        className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-slate-900 text-slate-300 border border-slate-800 hover:border-indigo-500/40 hover:text-slate-100 transition-colors overflow-hidden"
                      >
                        <LayoutGrid
                          className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span className={btnLabelClass}>
                          Modo de Producto / Módulos
                        </span>
                      </button>
                    )}
                  </div>
                )
              ) : (
                <button
                  type="button"
                  title="Volver a Enton Suite"
                  onClick={() => {
                    handleSidebarSelect();
                    handleReturnToSuite();
                  }}
                  className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-slate-900 text-slate-200 border border-slate-800 hover:border-indigo-500/40 hover:text-indigo-300 transition-colors overflow-hidden"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className={btnLabelClass}>Volver a Enton Suite</span>
                </button>
              )}

              <div
                title={`EntonGrowth · ${brand.name}`}
                className="flex items-center p-[6px] rounded-xl bg-indigo-500/10 border border-indigo-500/25 overflow-hidden"
              >
                <div className="h-8 w-8 rounded-lg bg-indigo-500/20 border border-indigo-500/35 text-indigo-300 flex items-center justify-center shrink-0">
                  <TrendingUp className="h-4 w-4" aria-hidden="true" />
                </div>
                <div
                  className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                    showFullSidebar
                      ? 'opacity-100 max-w-[175px] ml-2.5 flex-1'
                      : 'opacity-0 max-w-0 ml-0 pointer-events-none'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-100 truncate">
                    Enton<span className="text-indigo-400">Growth</span>
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {brand.name} · Pauta y rentabilidad
                  </p>
                </div>
              </div>
            </div>

            <nav
              aria-label="Secciones de EntonGrowth"
              className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto overflow-x-hidden"
            >
              <p className={sectionHeadingClass}>
                Secciones ({ENTON_GROWTH_MENU_ITEMS.length})
              </p>
              {ENTON_GROWTH_MENU_ITEMS.map((sub, idx) => {
                const SubIcon = sub.icon;
                return (
                  <NavLink
                    key={sub.id}
                    to={sub.to}
                    title={!showFullSidebar ? sub.label : undefined}
                    onMouseEnter={() => scheduleRoutePreload(sub.to)}
                    onMouseLeave={cancelRoutePreload}
                    onFocus={() => preloadRoute(sub.to)}
                    onClick={handleSidebarSelect}
                    className={({ isActive }) =>
                      `relative w-full flex items-center pl-[14px] pr-2.5 py-2.5 lg:py-2 rounded-lg text-left transition-colors border overflow-hidden ${
                        isActive
                          ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border-transparent'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-indigo-400"
                          />
                        )}
                        <span className="relative inline-flex shrink-0">
                          <SubIcon
                            className={`h-4 w-4 shrink-0 ${
                              isActive ? 'text-indigo-400' : 'text-slate-500'
                            }`}
                          />
                          {sub.id === 'recommendations' &&
                            pendingGrowthRecs > 0 && (
                              <span
                                aria-hidden="true"
                                className={`absolute -top-1 -right-1 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-slate-950 transition-opacity ${EASE_SIDEBAR} ${
                                  showFullSidebar ? 'opacity-0' : 'opacity-100'
                                }`}
                              />
                            )}
                        </span>
                        <div className={labelTransitionClass}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium truncate">
                              {sub.label}
                            </span>
                            {sub.id === 'recommendations' &&
                              pendingGrowthRecs > 0 && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 leading-none shrink-0">
                                  {pendingGrowthRecs}
                                </span>
                              )}
                          </div>
                          <p className="text-[11px] text-slate-500 truncate">
                            Paso {idx + 1} · {sub.subtitle}
                          </p>
                        </div>
                      </>
                    )}
                  </NavLink>
                );
              })}

              {isGrowthStandalone && settingsEnabled && (
                <div className="pt-3 mt-3 border-t border-slate-800/80">
                  <button
                    type="button"
                    title="Configuración"
                    onMouseEnter={() => scheduleRoutePreload('/settings/growth')}
                    onMouseLeave={cancelRoutePreload}
                    onFocus={() => preloadRoute('/settings/growth')}
                    onClick={() => {
                      handleSidebarSelect();
                      navigate(
                        canExploreCatalog
                          ? '/settings/growth'
                          : '/settings/security'
                      );
                    }}
                    className="group w-full flex items-center pl-[14px] pr-2.5 py-2.5 lg:py-2 rounded-lg text-left text-slate-400 hover:text-slate-100 hover:bg-slate-900 border border-transparent transition-colors overflow-hidden"
                  >
                    <Settings
                      className="h-4 w-4 text-slate-500 group-hover:text-indigo-400 shrink-0"
                      aria-hidden="true"
                    />
                    <div className={labelTransitionClass}>
                      <span className="text-xs font-medium truncate block">
                        Configuración
                      </span>
                      <p className="text-[11px] text-slate-500 truncate">
                        Meta CAPI, Ads, tienda y equipo
                      </p>
                    </div>
                    <ChevronRight
                      className={`h-4 w-4 text-slate-600 group-hover:text-indigo-400 shrink-0 transition-opacity ${EASE_SIDEBAR} ${
                        showFullSidebar ? 'opacity-100 ml-1' : 'opacity-0 w-0'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              )}
            </nav>
          </div>
        ) : sidebarContext === 'settings' ? (
          /* =================== VISTA CONTEXTUAL: CONFIGURACIÓN =================== */
          <div
            key="ctx-settings"
            className="animate-eg-sidebar-in flex-1 flex flex-col min-h-0"
          >
            <div className="px-2.5 py-3 border-b border-slate-800/80 space-y-2.5 shrink-0 overflow-hidden">
              <button
                type="button"
                title={
                  isGrowthStandalone
                    ? 'Volver a EntonGrowth'
                    : 'Volver a Enton Suite'
                }
                onClick={() => {
                  handleSidebarSelect();
                  handleReturnToSuite();
                }}
                className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-slate-900 text-slate-200 border border-slate-800 hover:border-indigo-500/40 hover:text-indigo-300 transition-colors overflow-hidden"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className={btnLabelClass}>
                  {isGrowthStandalone
                    ? 'Volver a EntonGrowth'
                    : 'Volver a Enton Suite'}
                </span>
              </button>

              <div
                title={`Configuración · ${brand.name}`}
                className="flex items-center p-[6px] rounded-xl bg-slate-900/90 border border-slate-800 overflow-hidden"
              >
                <div className="h-8 w-8 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center shrink-0">
                  <Settings className="h-4 w-4" aria-hidden="true" />
                </div>
                <div
                  className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                    showFullSidebar
                      ? 'opacity-100 max-w-[175px] ml-2.5 flex-1'
                      : 'opacity-0 max-w-0 ml-0 pointer-events-none'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-100 truncate">
                    Configuración
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {brand.name} ·{' '}
                    {isGrowthStandalone
                      ? 'Ajustes de EntonGrowth'
                      : 'Ajustes del CRM'}
                  </p>
                </div>
              </div>
            </div>

            <nav
              aria-label="Secciones de Configuración"
              className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto overflow-x-hidden"
            >
              <p className={sectionHeadingClass}>
                Ajustes ({visibleSettingsItems.length})
              </p>
              {visibleSettingsItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.id}
                    to={item.to}
                    title={!showFullSidebar ? item.label : undefined}
                    onMouseEnter={() => scheduleRoutePreload(item.to)}
                    onMouseLeave={cancelRoutePreload}
                    onFocus={() => preloadRoute(item.to)}
                    onClick={handleSidebarSelect}
                    className={({ isActive }) =>
                      `relative w-full flex items-center pl-[14px] pr-2.5 py-2.5 lg:py-2 rounded-lg text-left transition-colors border overflow-hidden ${
                        isActive
                          ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border-transparent'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                            style={{ backgroundColor: brand.brand_primary }}
                          />
                        )}
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-indigo-400' : 'text-slate-500'
                          }`}
                        />
                        <div className={labelTransitionClass}>
                          <span className="text-xs font-medium truncate block">
                            {item.label}
                          </span>
                          <p className="text-[11px] text-slate-500 truncate">
                            {item.subtitle}
                          </p>
                        </div>
                      </>
                    )}
                  </NavLink>
                );
              })}

              {isAgency && activeTenant && (
                <div className="pt-3 mt-3 border-t border-slate-800/80">
                  <button
                    type="button"
                    title="Plan, Add-Ons y Extensiones"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setModulesModalOpen(true);
                    }}
                    className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-slate-900 text-slate-300 border border-slate-800 hover:border-indigo-500/40 hover:text-slate-100 transition-colors overflow-hidden"
                  >
                    <LayoutGrid className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    <span className={btnLabelClass}>
                      Plan, Add-Ons y Extensiones
                    </span>
                  </button>
                </div>
              )}
            </nav>
          </div>
        ) : (
          /* =================== VISTA PRINCIPAL: ENTON SUITE =================== */
          <div
            key="ctx-main"
            className="animate-eg-sidebar-in flex-1 flex flex-col min-h-0"
          >
            {isAgency && (
              <div className="px-2.5 pt-3 space-y-1.5 shrink-0 overflow-hidden">
                <button
                  type="button"
                  title="Volver a Vista de Agencia"
                  onClick={() => {
                    handleSidebarSelect();
                    handleBackToAgency();
                  }}
                  className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-500/25 transition-colors overflow-hidden"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className={btnLabelClass}>
                    Volver a Vista de Agencia
                  </span>
                </button>
                {activeTenant && (
                  <button
                    type="button"
                    title="Plan, Add-Ons y Extensiones"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setModulesModalOpen(true);
                    }}
                    className="w-full h-9 flex items-center pl-[15px] pr-2.5 rounded-lg text-xs font-medium bg-slate-900 text-slate-300 border border-slate-800 hover:border-indigo-500/40 hover:text-slate-100 transition-colors overflow-hidden"
                  >
                    <LayoutGrid
                      className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span className={btnLabelClass}>
                      Plan, Add-Ons y Extensiones
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Tarjeta de Empresa Activa */}
            <div className="px-2.5 py-2.5 border-b border-slate-800/80 relative shrink-0 overflow-hidden">
              {isAgency && agencyTenants.length > 0 ? (
                <>
                  <button
                    type="button"
                    title={brand.name}
                    onClick={() => {
                      if (!showFullSidebar) {
                        setSidebarHovered(true);
                        setTenantMenuOpen(true);
                        return;
                      }
                      setTenantMenuOpen((o) => !o);
                    }}
                    aria-expanded={tenantMenuOpen}
                    aria-haspopup="listbox"
                    className="w-full flex items-center p-[6px] rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/40 transition-colors text-left overflow-hidden"
                  >
                    <div
                      className="h-8 w-8 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0 overflow-hidden border border-slate-700"
                      style={{
                        background: brand.logo_url
                          ? `linear-gradient(135deg, ${brand.brand_primary}28, #0f172a)`
                          : `linear-gradient(135deg, ${brand.brand_primary}, ${brand.brand_secondary})`,
                      }}
                    >
                      {brand.logo_url ? (
                        <img
                          src={brand.logo_url}
                          alt={brand.name}
                          className="h-full w-full object-contain p-0.5"
                        />
                      ) : (
                        brand.initials
                      )}
                    </div>
                    <div
                      className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                        showFullSidebar
                          ? 'opacity-100 max-w-[160px] ml-2.5 flex-1'
                          : 'opacity-0 max-w-0 ml-0 pointer-events-none'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-100 truncate">
                        {brand.name}
                      </p>
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide truncate">
                        {agencyTenants.length} negocios · Cambiar
                      </p>
                    </div>
                    <ChevronsUpDown
                      className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-opacity ${EASE_SIDEBAR} ${
                        showFullSidebar ? 'opacity-100 ml-1' : 'opacity-0 w-0'
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {tenantMenuOpen && showFullSidebar && (
                    <div
                      role="listbox"
                      aria-label="Cambiar de empresa"
                      className="absolute left-3 right-3 top-[60px] z-30 rounded-xl bg-slate-900 border border-slate-800 shadow-2xl p-1.5 space-y-1 max-h-64 overflow-y-auto"
                    >
                      <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Cambiar de Negocio
                      </p>
                      {agencyTenants.map((t) => {
                        const selected = t.id === activeTenant?.id;
                        const tBrand = tenantToActiveBrand(t);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => handleSwitchTenant(t)}
                            className={`w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-left transition-colors ${
                              selected
                                ? 'bg-indigo-500/15 text-indigo-300'
                                : 'hover:bg-slate-800/70 text-slate-300'
                            }`}
                          >
                            <div
                              className="h-6 w-6 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                              style={{
                                background: `linear-gradient(135deg, ${tBrand.brand_primary}, ${tBrand.brand_secondary})`,
                              }}
                            >
                              {tBrand.initials}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate">
                                {t.name}
                              </p>
                              <p className="text-[10px] text-slate-500 truncate">
                                {t.industry} · {t.currency}
                              </p>
                            </div>
                            {selected && (
                              <Check
                                className="h-3.5 w-3.5 text-indigo-400 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div
                  title={brand.name}
                  className="w-full flex items-center p-[6px] rounded-lg bg-slate-900 border border-slate-800 overflow-hidden"
                >
                  <div
                    className="h-8 w-8 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0 overflow-hidden border border-slate-700"
                    style={{
                      background: brand.logo_url
                        ? `linear-gradient(135deg, ${brand.brand_primary}28, #0f172a)`
                        : `linear-gradient(135deg, ${brand.brand_primary}, ${brand.brand_secondary})`,
                    }}
                  >
                    {brand.logo_url ? (
                      <img
                        src={brand.logo_url}
                        alt={brand.name}
                        className="h-full w-full object-contain p-0.5"
                      />
                    ) : (
                      brand.initials
                    )}
                  </div>
                  <div
                    className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                      showFullSidebar
                        ? 'opacity-100 max-w-[175px] ml-2.5 flex-1'
                        : 'opacity-0 max-w-0 ml-0 pointer-events-none'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-100 truncate">
                      {brand.name}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {businessModel === 'HYBRID' ? 'B2C / B2B' : businessModel}{' '}
                      · {activeTenant?.currency || 'USD'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <nav
              aria-label="Módulos activos"
              className={`flex-1 px-2.5 py-3 overflow-y-auto overflow-x-hidden transition-[gap] ${EASE_SIDEBAR} space-y-3`}
            >
              {/* 1. BASE ESTÁNDAR */}
              {coreItems.length > 0 && (
                <div className="space-y-1">
                  {activeTenant?.workspace_mode !== 'standalone' && (
                    <p className={sectionHeadingClass}>
                      Base Estándar ({coreItems.length})
                    </p>
                  )}
                  {coreItems.map(renderMainNavLink)}
                </div>
              )}

              {/* 2. ADD-ONS INDEPENDIENTES */}
              {addonItems.length > 0 && (
                <div className="space-y-1">
                  {activeTenant?.workspace_mode !== 'standalone' && (
                    <>
                      <div className={sectionDividerClass} />
                      <p className={sectionHeadingClass}>
                        Add-Ons Activos ({addonItems.length})
                      </p>
                    </>
                  )}
                  {addonItems.map(renderMainNavLink)}
                </div>
              )}

              {/* 3. EXTENSIONES (al hacer clic cambia la vista de toda la barra lateral!) */}
              {growthEnabled && (
                <div className="space-y-1">
                  <div className={sectionDividerClass} />
                  <p className={sectionHeadingClass}>Extensiones</p>
                  <button
                    type="button"
                    title="EntonGrowth"
                    onMouseEnter={() => scheduleRoutePreload('/growth/overview')}
                    onMouseLeave={cancelRoutePreload}
                    onFocus={() => preloadRoute('/growth/overview')}
                    onClick={() => {
                      handleSidebarSelect();
                      navigate('/growth/overview');
                    }}
                    className="group w-full flex items-center pl-[9px] pr-2.5 py-2 rounded-xl bg-slate-900/75 border border-slate-800 hover:border-indigo-500/45 hover:bg-indigo-500/10 text-left transition-colors overflow-hidden"
                  >
                    <div className="relative h-7 w-7 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0">
                      <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                      {pendingGrowthRecs > 0 && (
                        <span
                          aria-hidden="true"
                          className={`absolute -top-1 -right-1 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-slate-950 transition-opacity ${EASE_SIDEBAR} ${
                            showFullSidebar ? 'opacity-0' : 'opacity-100'
                          }`}
                        />
                      )}
                    </div>
                    <div
                      className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                        showFullSidebar
                          ? 'opacity-100 max-w-[165px] ml-2.5 flex-1'
                          : 'opacity-0 max-w-0 ml-0 pointer-events-none'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          Enton<span className="text-indigo-400">Growth</span>
                        </span>
                        {pendingGrowthRecs > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 leading-none shrink-0">
                            {pendingGrowthRecs}
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-400 truncate">
                        Abrir espacio de pauta y CAPI
                      </p>
                    </div>
                    <ChevronRight
                      className={`h-4 w-4 text-slate-500 group-hover:text-indigo-400 shrink-0 transition-opacity ${EASE_SIDEBAR} ${
                        showFullSidebar ? 'opacity-100 ml-1' : 'opacity-0 w-0'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              )}

              {/* 4. PLATAFORMA: Catálogo de Extensiones + Configuración (drill-down) */}
              <div className="space-y-1">
                {activeTenant?.workspace_mode !== 'standalone' && (
                  <>
                    <div className={sectionDividerClass} />
                    <p className={sectionHeadingClass}>Plataforma</p>
                  </>
                )}

                {canExploreCatalog && (
                  <NavLink
                    to="/extensions"
                    title={!showFullSidebar ? 'Catálogo de Extensiones' : undefined}
                    onMouseEnter={() => scheduleRoutePreload('/extensions')}
                    onMouseLeave={cancelRoutePreload}
                    onFocus={() => preloadRoute('/extensions')}
                    onClick={handleSidebarSelect}
                    className={({ isActive }) =>
                      `relative w-full flex items-center pl-[14px] pr-2.5 py-2.5 lg:py-2 rounded-lg text-left transition-colors border overflow-hidden ${
                        isActive
                          ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border-transparent'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Puzzle
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-indigo-400' : 'text-emerald-400'
                          }`}
                        />
                        <div className={labelTransitionClass}>
                          <span className="text-xs font-medium truncate block">
                            Catálogo de Extensiones
                          </span>
                          <p className="text-[11px] text-slate-500 truncate">
                            Explorar y solicitar a Agencia
                          </p>
                        </div>
                      </>
                    )}
                  </NavLink>
                )}

                {settingsEnabled && (
                  <button
                    type="button"
                    title="Configuración"
                    onMouseEnter={() => scheduleRoutePreload('/settings/pipeline')}
                    onMouseLeave={cancelRoutePreload}
                    onFocus={() => preloadRoute('/settings/pipeline')}
                    onClick={() => {
                      handleSidebarSelect();
                      navigate('/settings/pipeline');
                    }}
                    className="group w-full flex items-center pl-[14px] pr-2.5 py-2.5 lg:py-2 rounded-lg text-left text-slate-400 hover:text-slate-100 hover:bg-slate-900 border border-transparent transition-colors overflow-hidden"
                  >
                    <Settings
                      className="h-4 w-4 text-slate-500 group-hover:text-slate-300 shrink-0"
                      aria-hidden="true"
                    />
                    <div className={labelTransitionClass}>
                      <span className="text-xs font-medium truncate block">
                        Configuración
                      </span>
                      <p className="text-[11px] text-slate-500 truncate">
                        Equipo, canales y reglas
                      </p>
                    </div>
                    <ChevronRight
                      className={`h-4 w-4 text-slate-600 group-hover:text-indigo-400 shrink-0 transition-opacity ${EASE_SIDEBAR} ${
                        showFullSidebar ? 'opacity-100 ml-1' : 'opacity-0 w-0'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                )}
              </div>
            </nav>
          </div>
        )}

        {/* Pie compacto con transición suave */}
        <div className="px-2.5 py-2.5 border-t border-slate-800/80 pb-safe lg:pb-2.5 shrink-0 overflow-hidden">
          <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-1.5 flex items-center overflow-hidden">
            <div
              title={`${user?.name ?? ''} · ${user?.role_label ?? ''}`}
              className="h-8 w-8 rounded-full bg-indigo-500/20 border border-indigo-500/35 text-indigo-300 text-[11px] font-bold flex items-center justify-center shrink-0"
            >
              {userInitials}
            </div>
            <div
              className={`min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width,margin] ${EASE_SIDEBAR} ${
                showFullSidebar
                  ? 'opacity-100 max-w-[125px] ml-2 flex-1'
                  : 'opacity-0 max-w-0 ml-0 pointer-events-none'
              }`}
            >
              <p className="text-xs font-semibold text-slate-100 truncate">
                {user?.name}
              </p>
              <p className="text-[10px] text-slate-400 truncate">
                {user?.role_label}
              </p>
            </div>
            <div
              className={`flex items-center gap-0.5 shrink-0 overflow-hidden transition-[opacity,max-width] ${EASE_SIDEBAR} ${
                showFullSidebar
                  ? 'opacity-100 max-w-[70px] ml-1'
                  : 'opacity-0 max-w-0 ml-0 pointer-events-none'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setSecurityModalOpen(true);
                }}
                title="Seguridad y cambiar contraseña"
                aria-label="Seguridad y cambiar contraseña"
                className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 shrink-0 transition-colors"
              >
                <KeyRound className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleLogout}
                title="Cerrar sesión"
                aria-label="Cerrar sesión"
                className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 shrink-0 transition-colors"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Área Principal */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 px-3 sm:px-5 lg:px-6 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md flex items-center">
          {isFetching && (
            <div
              aria-hidden="true"
              className="absolute top-0 inset-x-0 h-[2.5px] bg-indigo-500/20 overflow-hidden"
            >
              <div className="h-full w-1/2 bg-gradient-to-r from-indigo-500 via-sky-400 to-indigo-500 animate-pulse" />
            </div>
          )}
          <div className="max-w-[1920px] mx-auto w-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menú de navegación"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-200 hover:border-indigo-500/50 shrink-0"
            >
              <Menu className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={toggleSidebarPin}
              title={
                sidebarPinned
                  ? 'Contraer barra lateral (modo automático al pasar el mouse)'
                  : 'Expandir y fijar barra lateral'
              }
              aria-label={
                sidebarPinned
                  ? 'Contraer barra lateral'
                  : 'Expandir y fijar barra lateral'
              }
              className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100 hover:border-indigo-500/50 shrink-0 transition-colors"
            >
              {isRailDocked ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>

            <div className="flex lg:hidden items-center gap-2 min-w-0 mr-1">
              <div
                className="h-7 w-7 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0 overflow-hidden border border-slate-700"
                style={{
                  background: brand.logo_url
                    ? `linear-gradient(135deg, ${brand.brand_primary}28, #0f172a)`
                    : `linear-gradient(135deg, ${brand.brand_primary}, ${brand.brand_secondary})`,
                }}
              >
                {brand.logo_url ? (
                  <img
                    src={brand.logo_url}
                    alt={brand.name}
                    className="h-full w-full object-contain p-0.5"
                  />
                ) : (
                  brand.initials
                )}
              </div>
              <span className="text-xs font-semibold text-slate-100 truncate max-w-[110px] sm:max-w-[180px]">
                {sidebarContext === 'growth'
                  ? 'EntonGrowth'
                  : sidebarContext === 'settings'
                    ? 'Configuración'
                    : brand.name}
              </span>
            </div>

            {!isGrowthStandalone && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Abrir búsqueda y comandos rápidos (Ctrl+K)"
                className="flex items-center justify-center sm:justify-start gap-2 w-9 sm:w-full sm:max-w-sm px-0 sm:px-3 h-9 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-xs text-slate-400 transition-colors ml-auto lg:ml-0 shrink-0 sm:shrink"
              >
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline truncate flex-1 text-left">
                  Buscar o ejecutar acción...
                </span>
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-800 text-slate-400 border border-slate-700">
                  Ctrl K
                </kbd>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {((!isGrowthStandalone && sidebarContext !== 'main') ||
              (isGrowthStandalone && sidebarContext === 'settings')) && (
              <button
                type="button"
                onClick={handleReturnToSuite}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-500/25 transition-colors"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                {isGrowthStandalone ? 'Volver a Growth' : 'Volver a Suite'}
              </button>
            )}

            <span
              title="Conectado en tiempo real a Enton Suite API"
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                aria-hidden="true"
              />
              En vivo
            </span>

            {activeTenant && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-900 border border-slate-800 text-slate-300 max-w-[190px] truncate">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: brand.brand_primary }}
                  aria-hidden="true"
                />
                <span className="truncate">{activeTenant.name}</span>
              </span>
            )}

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
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/50 text-slate-300 transition-transform duration-300 active:scale-90"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-indigo-500" />
              )}
            </button>

            {activeTenant && <NotificationsBell />}

            {activeTenant && (
              <button
                type="button"
                onClick={() => setAssistantOpen(true)}
                aria-label="Abrir Enton, asistente y simulador de cuenta"
                title="Abrir Enton · Simulador y Asistente de Cuenta"
                className="group relative h-9 pl-1 pr-1 sm:pr-2.5 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500/15 via-indigo-500/15 to-sky-500/10 border border-sky-400/40 hover:border-sky-400/80 text-xs font-semibold text-slate-100 shadow-sm transition-all active:scale-95"
              >
                <span className="h-7 w-7 rounded-lg bg-slate-950/70 p-0.5 flex items-center justify-center overflow-hidden shrink-0">
                  <img
                    src="/enton-mascot.png"
                    alt="Enton"
                    className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-3"
                  />
                </span>
                <span className="hidden sm:inline tracking-tight">Enton</span>
                {assistantAttentionCount > 0 && (
                  <span
                    className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold flex items-center justify-center shadow"
                    title={`${assistantAttentionCount} aviso(s) por revisar`}
                  >
                    {assistantAttentionCount > 9 ? '9+' : assistantAttentionCount}
                  </span>
                )}
              </button>
            )}
          </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          style={{ contain: 'layout style' }}
          className="flex-1 p-3.5 sm:p-5 lg:p-6 max-w-[1920px] w-full mx-auto bottom-nav-spacer focus:outline-none"
        >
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
      </div>

      {/* Barra inferior móvil contextual (cambia según estés en Suite, EntonGrowth o Configuración) */}
      <nav
        aria-label="Acceso rápido móvil"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-800/80 bg-slate-950/95 backdrop-blur-lg pb-safe"
      >
        {sidebarContext === 'growth' ? (
          <div className="grid grid-cols-5 items-stretch max-w-xl mx-auto px-1 pt-1">
            {!isGrowthStandalone && (
              <button
                type="button"
                onClick={handleReturnToSuite}
                className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-slate-300 hover:text-indigo-300 min-h-[44px]"
              >
                <ArrowLeft className="h-5 w-5" />
                <span className="text-[10px] font-medium">Suite</span>
              </button>
            )}
            {ENTON_GROWTH_MENU_ITEMS.slice(
              0,
              isGrowthStandalone ? 4 : 3
            ).map((sub) => {
              const SubIcon = sub.icon;
              const isActive = location.pathname === sub.to;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => navigate(sub.to)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg min-h-[44px] ${
                    isActive ? 'text-indigo-400' : 'text-slate-400'
                  }`}
                >
                  <SubIcon className="h-5 w-5" />
                  <span className="text-[10px] font-medium truncate max-w-full">
                    {sub.mobileLabel}
                  </span>
                  {isActive && (
                    <span className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-indigo-400" />
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-slate-400 min-h-[44px]"
            >
              <span className="relative">
                <Menu className="h-5 w-5" />
                {pendingGrowthRecs > 0 && (
                  <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {pendingGrowthRecs}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-medium">Más</span>
            </button>
          </div>
        ) : sidebarContext === 'settings' ? (
          <div className="grid grid-cols-5 items-stretch max-w-xl mx-auto px-1 pt-1">
            <button
              type="button"
              onClick={handleReturnToSuite}
              className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-slate-300 hover:text-indigo-300 min-h-[44px]"
            >
              <ArrowLeft className="h-5 w-5" />
              <span className="text-[10px] font-medium">
                {isGrowthStandalone ? 'Growth' : 'Suite'}
              </span>
            </button>
            {visibleSettingsItems.slice(0, 3).map((sub) => {
              const SubIcon = sub.icon;
              const isActive = location.pathname === sub.to;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => navigate(sub.to)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg min-h-[44px] ${
                    isActive ? 'text-indigo-400' : 'text-slate-400'
                  }`}
                >
                  <SubIcon className="h-5 w-5" />
                  <span className="text-[10px] font-medium truncate max-w-full">
                    {sub.mobileLabel}
                  </span>
                  {isActive && (
                    <span className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-indigo-400" />
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-slate-400 min-h-[44px]"
            >
              <Menu className="h-5 w-5" />
              <span className="text-[10px] font-medium">Más</span>
            </button>
          </div>
        ) : (
          <div
            className="grid items-stretch max-w-xl mx-auto px-1 pt-1"
            style={{
              gridTemplateColumns: `repeat(${
                mobileMainOverflow
                  ? mobileMainQuickItems.length + 1
                  : mobileMainQuickItems.length
              }, minmax(0, 1fr))`,
            }}
          >
            {mobileMainQuickItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.to === '/'
                  ? location.pathname === '/'
                  : location.pathname.startsWith(item.to);
              const showBadge = item.id === 'inbox' && unreadTotal > 0;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.to)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg transition-colors min-w-0 min-h-[44px] ${
                    isActive
                      ? 'text-indigo-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="relative">
                    <Icon className="h-5 w-5" />
                    {showBadge && (
                      <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                        {unreadTotal > 9 ? '9+' : unreadTotal}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] font-medium truncate max-w-full">
                    {item.mobileLabel}
                  </span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-indigo-400"
                    />
                  )}
                </button>
              );
            })}

            {mobileMainOverflow && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir más módulos y extensiones"
                className="relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-slate-400 hover:text-slate-200 min-w-0 min-h-[44px]"
              >
                <span className="relative">
                  <Menu className="h-5 w-5" />
                  {pendingGrowthRecs > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                      {pendingGrowthRecs}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-medium truncate max-w-full">
                  Más
                </span>
              </button>
            )}
          </div>
        )}
      </nav>

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
      />

      {activeTenant && (
        <EntonAssistantDrawer
          key={activeTenant.id}
          open={assistantOpen}
          onClose={() => setAssistantOpen(false)}
          contextData={assistantCtx}
        />
      )}

      {isAgency && (
        <TenantModulesModal
          tenant={modulesModalOpen ? activeTenant : null}
          onClose={() => setModulesModalOpen(false)}
        />
      )}

      <Modal
        open={securityModalOpen}
        onClose={() => setSecurityModalOpen(false)}
        title="Seguridad de tu cuenta"
        subtitle="Actualiza tu contraseña y gestiona tus sesiones activas."
        size="md"
      >
        <ChangePasswordForm compact />
      </Modal>
    </div>
  );
};
