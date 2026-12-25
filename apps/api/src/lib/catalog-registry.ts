import { AddonId, CrmModuleId, ExtensionId } from '../types/env';

export interface CatalogItemSpec {
  id: ExtensionId | AddonId;
  item_type: 'extension' | 'addon';
  name: string;
  tagline: string;
  description: string;
  category: string;
  availability: 'available' | 'custom_quote';
  highlights: string[];
  enables_modules: CrmModuleId[];
  enables_addons: AddonId[];
  enables_extension?: ExtensionId;
  suggested_tier: string;
}

/**
 * Catálogo maestro de Extensiones (suites completas) y Add-Ons independientes
 * de Enton Suite. Los clientes pueden explorar este catálogo y enviar peticiones
 * de evaluación económica a la Agencia; la activación siempre pasa por aprobación.
 */
export const ENTON_CATALOG_REGISTRY: CatalogItemSpec[] = [
  // ================= EXTENSIONES (Sistemas completos dentro de Enton Suite) =================
  {
    id: 'ext_entongrowth',
    item_type: 'extension',
    name: 'EntonGrowth',
    tagline: 'Suite completa de analítica de pauta, CAPI, creativos, rentabilidad y recomendaciones IA',
    description:
      'Desbloquea el menú completo de EntonGrowth dentro de Enton Suite: control de metas mensuales, salud CAPI/EMQ, rendimiento de anuncios y videos, ganancias netas por producto, cohortes LTA 30/60/90/180d y motor priorizado de acciones P1–P4.',
    category: 'Marketing & Growth',
    availability: 'available',
    highlights: [
      'Resumen y Metas del mes (Ventas, Ganancia Neta, ROAS y POAS)',
      'Visitas y Medición server-side CAPI con calidad EMQ',
      'Tablero de Anuncios y Videos con Hook Rate y fatiga creativa',
      'Ganancias por Producto, Cohortes LTA y Reglas de Comisiones',
      'Motor de Acciones Sugeridas priorizadas P1 → P4',
    ],
    enables_modules: ['growth'],
    enables_addons: [
      'addon_growth_profit',
      'addon_growth_capi',
      'addon_growth_commissions',
      'addon_growth_recommendations',
    ],
    enables_extension: 'ext_entongrowth',
    suggested_tier: 'Extensión Oficial · Lista para activar',
  },
  {
    id: 'ext_ai_agent',
    item_type: 'extension',
    name: 'Enton AI Agent',
    tagline: 'Agente comercial IA 24/7 para WhatsApp, Instagram y Webchat',
    description:
      'Califica leads automáticamente las 24 horas usando tu catálogo y políticas, responde preguntas frecuentes, agenda citas y deriva conversaciones listas para cerrar a tu equipo humano.',
    category: 'Inteligencia Artificial',
    availability: 'custom_quote',
    highlights: [
      'Atención instantánea 24/7 en WhatsApp e Instagram DM',
      'Entrenado con tu catálogo, precios y objeciones frecuentes',
      'Agendamiento directo en Enton Agenda y pase limpio a humanos',
    ],
    enables_modules: [],
    enables_addons: [],
    enables_extension: 'ext_ai_agent',
    suggested_tier: 'Implementación guiada por Agencia',
  },
  {
    id: 'ext_pay',
    item_type: 'extension',
    name: 'Enton Pay & Cobros',
    tagline: 'Links de pago LATAM con conciliación automática de caja',
    description:
      'Genera enlaces de pago locales (MercadoPago, Culqi, Niubiz, Stripe, Wompi), confirma pagos por webhook automáticamente y mueve la venta a Ganada sin intervención manual.',
    category: 'Finanzas & Caja',
    availability: 'custom_quote',
    highlights: [
      'Links de pago desde el chat o cotización',
      'Conciliación automática de abonos y saldos',
      'Disparo automático de evento Purchase al CAPI',
    ],
    enables_modules: [],
    enables_addons: [],
    enables_extension: 'ext_pay',
    suggested_tier: 'Implementación guiada por Agencia',
  },
  {
    id: 'ext_retention',
    item_type: 'extension',
    name: 'Enton Retention & Campañas',
    tagline: 'Recordatorios de recompra, broadcasts oficiales WhatsApp y reseñas Google',
    description:
      'Aumenta el valor de vida (LTV) de tus clientes con campañas segmentadas con plantillas aprobadas, reactivación de leads fríos y solicitud automática de reseña post-venta.',
    category: 'Retención & LTV',
    availability: 'custom_quote',
    highlights: [
      'Recordatorios automáticos de reposición / control',
      'Envíos segmentados con plantillas oficiales WhatsApp',
      'Solicitud automática de reseña 5★ en Google',
    ],
    enables_modules: [],
    enables_addons: [],
    enables_extension: 'ext_retention',
    suggested_tier: 'Implementación guiada por Agencia',
  },
  {
    id: 'ext_invoicing',
    item_type: 'extension',
    name: 'Enton Facturación Fiscal',
    tagline: 'Emisión electrónica en 1 clic desde negocios ganados',
    description:
      'Conecta tus cierres comerciales con proveedores fiscales locales (SUNAT/Nubefact, Siigo, Alegra) para emitir boletas y facturas sin salir de Enton Suite.',
    category: 'Operación Fiscal',
    availability: 'custom_quote',
    highlights: [
      'Emisión de boleta/factura desde el detalle de venta',
      'Envío automático del comprobante PDF por WhatsApp/Email',
      'Registro sincronizado de serie, correlativo y estado fiscal',
    ],
    enables_modules: [],
    enables_addons: [],
    enables_extension: 'ext_invoicing',
    suggested_tier: 'Implementación guiada por Agencia',
  },

  // ================= ADD-ONS INDEPENDIENTES (Módulos sueltos sin Extensión) =================
  {
    id: 'addon_profitability',
    item_type: 'addon',
    name: 'Rentabilidad (Productos, Ofertas e IGV)',
    tagline: 'Productos por variante, 5 modalidades de oferta incl. Pack Libre, IGV Perú y CPA máximo',
    description:
      'Módulo integral de Rentabilidad dentro de Enton Suite: gestiona productos con variantes por SKU (moda, belleza, alimentos o servicios), arma ofertas (pack libre Mix & Match, combos, packs fijos y escalas), exige la oferta al pasar a Ganado y calcula utilidad neta real descontando IGV según tu régimen SUNAT.',
    category: 'Add-On Financiero',
    availability: 'available',
    highlights: [
      'SKU y stock exacto por variante (Color × Talla, Sabor × Peso, Presentación o Servicio)',
      '5 modalidades de oferta: Unidad, Pack fijo, Combo, Escala y Pack Libre (ej. 3 × S/ 100)',
      'IGV Perú (NRUS, RER, MYPE, General) con crédito fiscal configurable y CPA máximo real',
      'Se potencia automáticamente con EntonGrowth cruzando ctwa_ad_id → oferta vendida de verdad',
    ],
    enables_modules: ['profitability', 'catalog'],
    enables_addons: ['addon_profitability', 'addon_catalog'],
    suggested_tier: 'Módulo de Enton Suite',
  },
  {
    id: 'addon_appointments',
    item_type: 'addon',
    name: 'Agenda y Booking Público',
    tagline: 'Calendario comercial, control de No-Show y enlace público de reservas',
    description:
      'Agenda evaluaciones, citas médicas o demos comerciales con control de asistencia y una página pública con tu branding (/book/tu-empresa).',
    category: 'Add-On Operativo',
    availability: 'available',
    highlights: [
      'Agenda diaria y semanal por asesor',
      'Control de estados (Confirmada / Asistió / No-Show)',
      'Enlace público de reservas 24/7 con tu logo y colores',
    ],
    enables_modules: ['appointments'],
    enables_addons: ['addon_appointments'],
    suggested_tier: 'Add-On Independiente',
  },
  {
    id: 'addon_catalog',
    item_type: 'addon',
    name: 'Productos, Cotizaciones y Caja',
    tagline: 'Catálogo, cotizaciones PDF white-label y control de abonos parciales',
    description:
      'Crea tu catálogo de productos o servicios, genera cotizaciones PDF con el logo de tu empresa y registra abonos Yape/Plin/Transferencia por venta.',
    category: 'Add-On Comercial',
    availability: 'available',
    highlights: [
      'Catálogo con precios, SKUs y costos',
      'Cotizaciones PDF listas para enviar por WhatsApp',
      'Control de abonos parciales y saldo pendiente por cerrar',
    ],
    enables_modules: ['catalog'],
    enables_addons: ['addon_catalog'],
    suggested_tier: 'Add-On Independiente',
  },
  {
    id: 'addon_companies',
    item_type: 'addon',
    name: 'Empresas y Cuentas B2B',
    tagline: 'Gestión de cuentas corporativas, RUC y decisores',
    description:
      'Ideal si vendes también a empresas: organiza cuentas B2B, varios contactos por empresa, roles de decisión y vista 360° de negocios.',
    category: 'Add-On B2B',
    availability: 'available',
    highlights: [
      'Directorio de empresas con RUC/Tax ID y dominio',
      'Asociación automática de contactos corporativos',
      'Vista 360° de oportunidades por cuenta',
    ],
    enables_modules: ['companies'],
    enables_addons: ['addon_companies'],
    suggested_tier: 'Add-On Independiente',
  },
];

export function findCatalogItem(id: string): CatalogItemSpec | undefined {
  return ENTON_CATALOG_REGISTRY.find((item) => item.id === id);
}
