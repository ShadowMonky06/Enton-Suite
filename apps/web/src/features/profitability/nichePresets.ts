import { NichePreset, OfferType, TaxRegime } from '../../types/api';

export interface NichePresetSpec {
  id: NichePreset;
  label: string;
  shortLabel: string;
  defaultKind: 'physical' | 'service';
  defaultTrackInventory: boolean;
  axis1Name: string;
  axis1Placeholder: string;
  axis1Samples: string[];
  axis2Name: string;
  axis2Placeholder: string;
  axis2Samples: string[];
  sampleProductName: string;
  sampleCategory: string;
  sampleFreePackName: string;
}

export const NICHE_PRESETS: NichePresetSpec[] = [
  {
    id: 'fashion',
    label: 'Moda y Ropa (Color × Talla)',
    shortLabel: 'Moda / Ropa',
    defaultKind: 'physical',
    defaultTrackInventory: true,
    axis1Name: 'Color',
    axis1Placeholder: 'Negro, Gris, Beige',
    axis1Samples: ['Negro', 'Gris', 'Beige'],
    axis2Name: 'Talla',
    axis2Placeholder: 'S, M, L, XL',
    axis2Samples: ['S', 'M', 'L', 'XL'],
    sampleProductName: 'Track Pant Oversize',
    sampleCategory: 'Pantalones',
    sampleFreePackName: 'Pack Libre 3 × S/ 100 (cualquier talla y color)',
  },
  {
    id: 'beauty',
    label: 'Skincare y Belleza (Presentación × Tipo)',
    shortLabel: 'Skincare / Belleza',
    defaultKind: 'physical',
    defaultTrackInventory: true,
    axis1Name: 'Presentación',
    axis1Placeholder: '30ml, 50ml, 100ml',
    axis1Samples: ['30ml', '50ml', '100ml'],
    axis2Name: 'Fórmula',
    axis2Placeholder: 'Piel Seca, Piel Mixta',
    axis2Samples: ['Piel Mixta', 'Piel Sensible'],
    sampleProductName: 'Sérum Vitamina C',
    sampleCategory: 'Sérums',
    sampleFreePackName: 'Armar Rutina 3 × S/ 189',
  },
  {
    id: 'food',
    label: 'Suplementos y Alimentos (Sabor × Peso)',
    shortLabel: 'Suplementos / Alimentos',
    defaultKind: 'physical',
    defaultTrackInventory: true,
    axis1Name: 'Sabor',
    axis1Placeholder: 'Chocolate, Vainilla, Fresa',
    axis1Samples: ['Chocolate', 'Vainilla', 'Fresa'],
    axis2Name: 'Peso',
    axis2Placeholder: '500g, 1kg, 2kg',
    axis2Samples: ['500g', '1kg'],
    sampleProductName: 'Proteína Whey Isolate',
    sampleCategory: 'Proteínas',
    sampleFreePackName: 'Pack Libre 3 sabores × S/ 150',
  },
  {
    id: 'services',
    label: 'Clínicas y Servicios (Zona / Plan · Sin stock)',
    shortLabel: 'Servicios / Clínicas',
    defaultKind: 'service',
    defaultTrackInventory: false,
    axis1Name: 'Zona / Plan',
    axis1Placeholder: 'Rostro, Cuello, Cuerpo',
    axis1Samples: ['Rostro', 'Cuello', 'Manos'],
    axis2Name: 'Modalidad',
    axis2Placeholder: 'Estándar, Premium',
    axis2Samples: ['Estándar', 'Premium'],
    sampleProductName: 'Sesión Limpieza Facial Profunda',
    sampleCategory: 'Tratamientos',
    sampleFreePackName: 'Pack Libre 3 sesiones a elección × S/ 290',
  },
  {
    id: 'retail',
    label: 'Retail y Tecnología (Modelo × Capacidad)',
    shortLabel: 'Retail / Tech',
    defaultKind: 'physical',
    defaultTrackInventory: true,
    axis1Name: 'Color / Acabado',
    axis1Placeholder: 'Negro, Blanco, Grafito',
    axis1Samples: ['Negro', 'Blanco'],
    axis2Name: 'Capacidad',
    axis2Placeholder: '64GB, 128GB, 256GB',
    axis2Samples: ['128GB', '256GB'],
    sampleProductName: 'Audífonos ANC Pro',
    sampleCategory: 'Accesorios',
    sampleFreePackName: 'Pack 2 accesorios a elección × S/ 149',
  },
  {
    id: 'custom',
    label: 'Personalizado (define tus propios atributos)',
    shortLabel: 'Personalizado',
    defaultKind: 'physical',
    defaultTrackInventory: true,
    axis1Name: 'Atributo 1',
    axis1Placeholder: 'Ej. Material, Modelo, Sabor',
    axis1Samples: ['Opción A', 'Opción B'],
    axis2Name: 'Atributo 2',
    axis2Placeholder: 'Ej. Tamaño, Formato (opcional)',
    axis2Samples: ['Estándar'],
    sampleProductName: 'Producto Personalizado',
    sampleCategory: 'General',
    sampleFreePackName: 'Pack Libre 3 unidades',
  },
];

export function getNichePreset(id?: NichePreset | null): NichePresetSpec {
  return NICHE_PRESETS.find((n) => n.id === id) ?? NICHE_PRESETS[0];
}

export const OFFER_TYPE_META: Record<
  OfferType,
  {
    label: string;
    shortLabel: string;
    description: string;
    badgeVariant: 'indigo' | 'emerald' | 'sky' | 'amber' | 'slate';
  }
> = {
  free_pack: {
    label: 'Pack Libre (Mix & Match)',
    shortLabel: 'Pack Libre',
    description:
      'El cliente elige N unidades mezclando libremente tallas, colores o productos elegibles (ej. 3 × S/ 100). Costo y stock exactos por variante.',
    badgeVariant: 'indigo',
  },
  combo: {
    label: 'Combo Multi-Producto',
    shortLabel: 'Combo',
    description:
      'Combina 2 o más productos específicos a un precio paquete (ej. 1 Polera + 1 Track Pant). El asesor elige la talla/color al vender.',
    badgeVariant: 'emerald',
  },
  fixed_pack: {
    label: 'Pack Fijo (mismo producto)',
    shortLabel: 'Pack Fijo',
    description:
      'Lleva N unidades del mismo producto a un precio cerrado (ej. 2 × Track Pant a S/ 85), pudiendo variar talla/color.',
    badgeVariant: 'sky',
  },
  tiered_volume: {
    label: 'Escala / Precio Variable por Cantidad',
    shortLabel: 'Escala / Mayorista',
    description:
      'El precio unitario baja según la cantidad total comprada (ej. 1–4 uds S/ 45, 5–11 uds S/ 38, 12+ uds S/ 32).',
    badgeVariant: 'amber',
  },
  single: {
    label: 'Unidad / Precio Promocional',
    shortLabel: 'Unidad / Promo',
    description:
      'Venta de 1 producto o servicio a precio regular o promocional especial.',
    badgeVariant: 'slate',
  },
};

export const TAX_REGIME_OPTIONS: Array<{
  id: TaxRegime;
  label: string;
  shortLabel: string;
  summary: string;
  appliesIgv: boolean;
}> = [
  {
    id: 'NRUS',
    label: 'Nuevo RUS',
    shortLabel: 'NRUS (0% IGV)',
    summary: 'Cuota fija mensual SUNAT. No descuenta 18% de IGV por venta.',
    appliesIgv: false,
  },
  {
    id: 'RER',
    label: 'Régimen Especial (RER)',
    shortLabel: 'RER (IGV 18%)',
    summary: 'Aplica IGV 18% sobre ventas. Permite crédito fiscal si compras con factura.',
    appliesIgv: true,
  },
  {
    id: 'MYPE',
    label: 'Régimen MYPE Tributario',
    shortLabel: 'MYPE (IGV 18%)',
    summary: 'Aplica IGV 18% sobre ventas con opción de crédito fiscal en compras facturadas.',
    appliesIgv: true,
  },
  {
    id: 'GENERAL',
    label: 'Régimen General',
    shortLabel: 'General (IGV 18%)',
    summary: 'Aplica IGV 18% completo. Sin crédito fiscal en costos sin factura.',
    appliesIgv: true,
  },
  {
    id: 'EXEMPT',
    label: 'Exonerado / Otro país sin IGV',
    shortLabel: 'Exonerado (0%)',
    summary: 'Operaciones exoneradas de IGV (ej. Amazonía o exportación).',
    appliesIgv: false,
  },
];

/**
 * Helper cliente de vista previa financiera (mismo cálculo que el motor del servidor)
 * para mostrar CPA Máximo e IGV en tiempo real mientras se edita una oferta o cierre.
 */
export function previewSaleFinancialsClient(params: {
  grossRevenueCents: number;
  cogsGrossCents: number;
  shippingCents: number;
  paymentFeePct: number;
  salesCommissionPct: number;
  taxRegime: TaxRegime;
  igvRatePct: number;
  pricesIncludeIgv: boolean;
  costsIncludeIgv: boolean;
}) {
  const gross = Math.max(0, Math.round(params.grossRevenueCents || 0));
  const cogsGross = Math.max(0, Math.round(params.cogsGrossCents || 0));
  const shipping = Math.max(0, Math.round(params.shippingCents || 0));
  const commPct =
    Math.max(0, params.paymentFeePct || 0) +
    Math.max(0, params.salesCommissionPct || 0);
  const commission = Math.round((gross * commPct) / 100);
  const appliesIgv =
    params.igvRatePct > 0 &&
    (params.taxRegime === 'RER' ||
      params.taxRegime === 'MYPE' ||
      params.taxRegime === 'GENERAL');
  const rate = Math.max(0, params.igvRatePct || 0) / 100;

  let netRevenue = gross;
  let igvSales = 0;
  let cogsNet = cogsGross;
  let igvCredit = 0;
  let igvNetPayable = 0;

  if (appliesIgv && rate > 0) {
    if (params.pricesIncludeIgv) {
      netRevenue = Math.round(gross / (1 + rate));
      igvSales = gross - netRevenue;
    } else {
      netRevenue = gross;
      igvSales = Math.round(gross * rate);
    }

    if (params.costsIncludeIgv) {
      cogsNet = Math.round(cogsGross / (1 + rate));
      igvCredit = cogsGross - cogsNet;
    } else {
      cogsNet = cogsGross;
      igvCredit = 0;
    }

    igvNetPayable = Math.max(0, igvSales - igvCredit);
  }

  const contribution = netRevenue - cogsNet - shipping - commission;
  const maxCpa = Math.max(0, contribution);
  const marginPct =
    netRevenue > 0 ? Math.round((contribution / netRevenue) * 1000) / 10 : 0;

  return {
    grossRevenueCents: gross,
    netRevenueCents: netRevenue,
    igvSalesCents: igvSales,
    igvCreditCents: igvCredit,
    igvNetPayableCents: igvNetPayable,
    cogsNetCents: cogsNet,
    commissionCents: commission,
    contributionMarginCents: contribution,
    maxCpaCents: maxCpa,
    marginPct,
  };
}

export function buildSkuSlug(text: string, maxLen = 4): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, maxLen);
}
