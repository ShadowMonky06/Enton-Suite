import {
  AddonId,
  BusinessModel,
  CrmModuleId,
  ExtensionId,
  Tenant,
} from '../types/api';

export interface CrmModuleMeta {
  id: CrmModuleId;
  label: string;
  route: string;
  group: 'core' | 'addon' | 'extension';
  description: string;
}

/**
 * Taxonomía oficial de Enton Suite:
 * 1. Base Estándar (`core`): Resumen, Bandeja de Conversaciones, Embudo, Contactos, Reportes, Tareas y Configuración.
 * 2. Add-Ons independientes (`addon`): Rentabilidad, Agenda, Productos/Cotizaciones, Empresas B2B (no requieren Extensiones).
 * 3. Extensiones (`extension`): EntonGrowth (desplegable con 6 vistas nativas) y futuras suites del Catálogo.
 */
export const CRM_MODULES_CATALOG: CrmModuleMeta[] = [
  {
    id: 'dashboard',
    label: 'Resumen Ejecutivo',
    route: '/',
    group: 'core',
    description: 'KPIs rápidos del mes, embudo visual y próximos pasos.',
  },
  {
    id: 'inbox',
    label: 'Bandeja de Conversaciones',
    route: '/inbox',
    group: 'core',
    description:
      'Estándar: WhatsApp (Meta Cloud mockup), Instagram, Email y Webchat en vivo.',
  },
  {
    id: 'pipeline',
    label: 'Embudo de Ventas',
    route: '/pipeline',
    group: 'core',
    description: 'Tablero Kanban, Deal Rotting y motivos de pérdida.',
  },
  {
    id: 'contacts',
    label: 'Contactos y Leads',
    route: '/contacts',
    group: 'core',
    description: 'Base de clientes, importación CSV y campos del rubro.',
  },
  {
    id: 'reports',
    label: 'Reportes (Diario / Operacional / BI)',
    route: '/reports',
    group: 'core',
    description: 'Reporte diario WhatsApp/PDF, SLA operacional y atribución UTM.',
  },
  {
    id: 'tasks',
    label: 'Tareas y Seguimiento',
    route: '/tasks',
    group: 'core',
    description: 'Pendientes comerciales con vencimiento y prioridades.',
  },
  {
    id: 'profitability',
    label: 'Rentabilidad (Productos, Ofertas e IGV)',
    route: '/profitability',
    group: 'addon',
    description:
      'Productos con variantes SKU, 5 modalidades de oferta incl. Pack Libre, IGV Perú y CPA máximo.',
  },
  {
    id: 'appointments',
    label: 'Agenda y Citas',
    route: '/appointments',
    group: 'addon',
    description: 'Add-On: Calendario, control No-Show y Booking público.',
  },
  {
    id: 'catalog',
    label: 'Productos y Cotizaciones',
    route: '/catalog',
    group: 'addon',
    description: 'Add-On: Catálogo, cotización PDF white-label y abonos.',
  },
  {
    id: 'companies',
    label: 'Empresas (B2B)',
    route: '/companies',
    group: 'addon',
    description: 'Add-On B2B: Cuentas corporativas y vista 360°.',
  },
  {
    id: 'growth',
    label: 'Extensión EntonGrowth',
    route: '/growth/overview',
    group: 'extension',
    description:
      'Extensión completa: Metas, CAPI/EMQ, Anuncios y Videos, Ganancias, Cohortes LTA y Acciones P1–P4.',
  },
  {
    id: 'settings',
    label: 'Configuración',
    route: '/settings',
    group: 'core',
    description: 'Embudo, equipo, campos del rubro, canales y webhooks.',
  },
];

export interface AddonMeta {
  id: AddonId;
  name: string;
  family: 'commercial' | 'growth';
  moduleId: CrmModuleId;
  supportsStandalone: boolean;
  standaloneModules?: CrmModuleId[];
  description: string;
}

export const ADDONS_CATALOG: AddonMeta[] = [
  {
    id: 'addon_profitability',
    name: 'Rentabilidad (Productos, Ofertas e IGV)',
    family: 'commercial',
    moduleId: 'profitability',
    supportsStandalone: true,
    standaloneModules: ['profitability', 'reports', 'settings'],
    description:
      'Productos con variantes SKU multi-nicho, 5 modalidades de oferta (incl. Pack Libre), IGV SUNAT y CPA máximo por oferta.',
  },
  {
    id: 'addon_appointments',
    name: 'Agenda & Booking Público',
    family: 'commercial',
    moduleId: 'appointments',
    supportsStandalone: true,
    standaloneModules: ['appointments', 'contacts', 'settings'],
    description: 'Agenda operativa, control de No-Show y página pública /book/:slug.',
  },
  {
    id: 'addon_catalog',
    name: 'Productos, Cotizaciones y Caja',
    family: 'commercial',
    moduleId: 'catalog',
    supportsStandalone: true,
    standaloneModules: ['catalog', 'pipeline', 'contacts', 'settings'],
    description: 'Catálogo de productos/servicios, cotización PDF white-label y abonos.',
  },
  {
    id: 'addon_companies',
    name: 'Empresas y Cuentas B2B',
    family: 'commercial',
    moduleId: 'companies',
    supportsStandalone: false,
    description: 'Empresas, RUC, organigrama de decisores y vista 360° B2B.',
  },
];

export interface ExtensionMeta {
  id: ExtensionId;
  name: string;
  available: boolean;
  moduleId?: CrmModuleId;
  description: string;
}

export const EXTENSIONS_CATALOG_META: ExtensionMeta[] = [
  {
    id: 'ext_entongrowth',
    name: 'EntonGrowth',
    available: true,
    moduleId: 'growth',
    description:
      'Suite completa de analítica de pauta: Resumen y Metas, CAPI/EMQ, Anuncios y Videos, Ganancias, Cohortes LTA y Acciones IA P1–P4.',
  },
  {
    id: 'ext_ai_agent',
    name: 'Enton AI Agent',
    available: false,
    description: 'Agente comercial IA 24/7 para WhatsApp, Instagram y Webchat.',
  },
  {
    id: 'ext_pay',
    name: 'Enton Pay & Cobros',
    available: false,
    description: 'Links de pago LATAM con conciliación automática de ventas.',
  },
  {
    id: 'ext_retention',
    name: 'Enton Retention & Campañas',
    available: false,
    description: 'Broadcasts WhatsApp oficiales, recompra y reseñas Google.',
  },
  {
    id: 'ext_invoicing',
    name: 'Enton Facturación Fiscal',
    available: false,
    description: 'Emisión de boletas/facturas electrónicas en 1 clic.',
  },
];

export const CORE_BASE_MODULES: CrmModuleId[] = [
  'dashboard',
  'inbox',
  'pipeline',
  'contacts',
  'reports',
  'tasks',
  'settings',
];

export function defaultModulesForModel(model: BusinessModel): CrmModuleId[] {
  if (model === 'B2C') {
    return [
      'dashboard',
      'inbox',
      'pipeline',
      'contacts',
      'reports',
      'catalog',
      'appointments',
      'tasks',
      'settings',
    ];
  }
  return [
    'dashboard',
    'inbox',
    'pipeline',
    'contacts',
    'companies',
    'reports',
    'catalog',
    'appointments',
    'tasks',
    'settings',
  ];
}

export function getTenantEnabledModules(tenant: Tenant | null): Set<CrmModuleId> {
  if (tenant?.enabled_modules && tenant.enabled_modules.length > 0) {
    const set = new Set<CrmModuleId>(tenant.enabled_modules);
    // Bandeja es estándar en modo suite
    if (tenant.workspace_mode !== 'standalone') {
      set.add('inbox');
    }
    return set;
  }
  return new Set<CrmModuleId>(
    defaultModulesForModel(tenant?.business_model ?? 'B2C')
  );
}

export function firstEnabledRoute(enabled: Set<CrmModuleId>): string {
  for (const mod of CRM_MODULES_CATALOG) {
    if (enabled.has(mod.id)) {
      return mod.route;
    }
  }
  return '/';
}
