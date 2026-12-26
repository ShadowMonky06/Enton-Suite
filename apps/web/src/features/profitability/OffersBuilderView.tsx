import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calculator,
  Layers,
  Pencil,
  Plus,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { Modal } from '../../components/ui/Modal';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import {
  OfferComponent,
  OfferTierRule,
  OfferType,
  ProfitabilityTaxConfig,
  SalesOffer,
} from '../../types/api';
import {
  getNichePreset,
  OFFER_TYPE_META,
  previewSaleFinancialsClient,
} from './nichePresets';

interface OffersBuilderViewProps {
  currency: string;
  taxConfig: ProfitabilityTaxConfig;
  onGoToProducts: () => void;
}

const OFFER_TYPES_ORDER: OfferType[] = [
  'free_pack',
  'combo',
  'fixed_pack',
  'tiered_volume',
  'single',
];

export const OffersBuilderView: React.FC<OffersBuilderViewProps> = ({
  currency,
  taxConfig,
  onGoToProducts,
}) => {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [modalOpen, setModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<SalesOffer | null>(null);

  const [offerType, setOfferType] = useState<OfferType>('free_pack');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [salePrice, setSalePrice] = useState('100');
  const [requiredQty, setRequiredQty] = useState('3');
  const [freePackScope, setFreePackScope] = useState<
    'all' | 'categories' | 'products'
  >('all');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [components, setComponents] = useState<
    Array<{ product_id: string; quantity: number }>
  >([]);
  const [tiers, setTiers] = useState<
    Array<{ min_qty: string; max_qty: string; unit_price: string }>
  >([
    { min_qty: '1', max_qty: '4', unit_price: '45' },
    { min_qty: '5', max_qty: '11', unit_price: '38' },
    { min_qty: '12', max_qty: '', unit_price: '32' },
  ]);
  const [shippingCost, setShippingCost] = useState('0');
  const [paymentFeePct, setPaymentFeePct] = useState('0');
  const [salesCommPct, setSalesCommPct] = useState('0');
  const [allowOverride, setAllowOverride] = useState(false);

  const { data: offersData, isLoading: offersLoading } = useQuery({
    queryKey: ['profitability-offers'],
    queryFn: () => apiClient.getProfitabilityOffers(true),
  });

  const { data: productsData } = useQuery({
    queryKey: ['profitability-products-for-offers'],
    queryFn: () => apiClient.getProfitabilityProducts(),
  });

  const offers = offersData?.offers ?? [];
  const products = productsData?.products ?? [];
  const categories = productsData?.categories ?? [];

  const openCreateModal = () => {
    const preset = getNichePreset(taxConfig.niche_preset);
    setEditingOffer(null);
    setOfferType('free_pack');
    setName('');
    setCode('');
    setDescription('');
    setSalePrice('100');
    setRequiredQty('3');
    setFreePackScope('all');
    setSelectedCategories([]);
    setSelectedProductIds([]);
    setComponents(
      products[0] ? [{ product_id: products[0].id, quantity: 1 }] : []
    );
    setTiers([
      { min_qty: '1', max_qty: '4', unit_price: '45' },
      { min_qty: '5', max_qty: '11', unit_price: '38' },
      { min_qty: '12', max_qty: '', unit_price: '32' },
    ]);
    setShippingCost('0');
    setPaymentFeePct('0');
    setSalesCommPct('0');
    setAllowOverride(false);
    if (preset.id === 'services') {
      setSalePrice('250');
    }
    setModalOpen(true);
  };

  const openEditModal = (o: SalesOffer) => {
    setEditingOffer(o);
    setOfferType(o.offer_type);
    setName(o.name);
    setCode(o.code);
    setDescription(o.description);
    setSalePrice((o.sale_price_cents / 100).toFixed(2));
    setRequiredQty(String(o.required_qty));
    setFreePackScope(o.free_pack_scope);
    setSelectedCategories(o.free_pack_categories ?? []);
    setSelectedProductIds(o.free_pack_product_ids ?? []);
    setComponents(
      o.components.map((c) => ({
        product_id: c.product_id,
        quantity: c.quantity,
      }))
    );
    setTiers(
      o.tiers.length > 0
        ? o.tiers.map((t) => ({
            min_qty: String(t.min_qty),
            max_qty: t.max_qty != null ? String(t.max_qty) : '',
            unit_price: (t.unit_price_cents / 100).toFixed(2),
          }))
        : [{ min_qty: '1', max_qty: '', unit_price: '45' }]
    );
    setShippingCost((o.estimated_shipping_cents / 100).toFixed(2));
    setPaymentFeePct(String(o.payment_fee_pct));
    setSalesCommPct(String(o.sales_commission_pct));
    setAllowOverride(o.allow_price_override);
    setModalOpen(true);
  };

  // Vista previa en vivo del CPA Máximo mientras se configura la oferta
  const livePreview = useMemo(() => {
    const qty = Math.max(1, Number(requiredQty) || 1);
    let priceCents = Math.round((Number(salePrice) || 0) * 100);
    let cogsMin = 0;
    let cogsMax = 0;

    if (offerType === 'free_pack') {
      const pool = products.filter((p) => {
        if (freePackScope === 'categories' && selectedCategories.length > 0) {
          return selectedCategories.includes(p.category);
        }
        if (freePackScope === 'products' && selectedProductIds.length > 0) {
          return selectedProductIds.includes(p.id);
        }
        return true;
      });
      if (pool.length > 0) {
        const minUnit = Math.min(
          ...pool.map((p) => p.min_cost_cents + p.packaging_cost_cents)
        );
        const maxUnit = Math.max(
          ...pool.map((p) => p.max_cost_cents + p.packaging_cost_cents)
        );
        cogsMin = minUnit * qty;
        cogsMax = maxUnit * qty;
      }
    } else if (offerType === 'tiered_volume') {
      const firstTier = tiers[0];
      const tQty = Math.max(1, Number(firstTier?.min_qty) || 1);
      priceCents = Math.round((Number(firstTier?.unit_price) || 0) * 100) * tQty;
      const cmp = components[0];
      const prod = cmp ? products.find((p) => p.id === cmp.product_id) : null;
      if (prod) {
        cogsMin = (prod.min_cost_cents + prod.packaging_cost_cents) * tQty;
        cogsMax = (prod.max_cost_cents + prod.packaging_cost_cents) * tQty;
      }
    } else {
      for (const cmp of components) {
        const prod = products.find((p) => p.id === cmp.product_id);
        if (!prod) continue;
        const lineQty =
          offerType === 'fixed_pack' && components.length === 1
            ? qty
            : cmp.quantity;
        cogsMin += (prod.min_cost_cents + prod.packaging_cost_cents) * lineQty;
        cogsMax += (prod.max_cost_cents + prod.packaging_cost_cents) * lineQty;
      }
    }

    const best = previewSaleFinancialsClient({
      grossRevenueCents: priceCents,
      cogsGrossCents: cogsMin,
      shippingCents: Math.round((Number(shippingCost) || 0) * 100),
      paymentFeePct: Number(paymentFeePct) || 0,
      salesCommissionPct: Number(salesCommPct) || 0,
      taxRegime: taxConfig.tax_regime,
      igvRatePct: taxConfig.igv_rate_pct,
      pricesIncludeIgv: taxConfig.prices_include_igv,
      costsIncludeIgv: taxConfig.costs_include_igv,
    });
    const conservative = previewSaleFinancialsClient({
      grossRevenueCents: priceCents,
      cogsGrossCents: cogsMax,
      shippingCents: Math.round((Number(shippingCost) || 0) * 100),
      paymentFeePct: Number(paymentFeePct) || 0,
      salesCommissionPct: Number(salesCommPct) || 0,
      taxRegime: taxConfig.tax_regime,
      igvRatePct: taxConfig.igv_rate_pct,
      pricesIncludeIgv: taxConfig.prices_include_igv,
      costsIncludeIgv: taxConfig.costs_include_igv,
    });

    return { best, conservative, cogsMin, cogsMax };
  }, [
    offerType,
    salePrice,
    requiredQty,
    freePackScope,
    selectedCategories,
    selectedProductIds,
    components,
    tiers,
    shippingCost,
    paymentFeePct,
    salesCommPct,
    products,
    taxConfig,
  ]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const normalizedTiers: OfferTierRule[] =
        offerType === 'tiered_volume'
          ? tiers
              .filter((t) => Number(t.min_qty) > 0)
              .map((t) => ({
                min_qty: Number(t.min_qty),
                max_qty: t.max_qty.trim() ? Number(t.max_qty) : null,
                unit_price_cents: Math.round((Number(t.unit_price) || 0) * 100),
              }))
          : [];

      const normalizedComponents: OfferComponent[] =
        offerType === 'free_pack'
          ? []
          : components
              .filter((c) => c.product_id)
              .map((c) => ({
                product_id: c.product_id,
                quantity:
                  offerType === 'fixed_pack'
                    ? Math.max(1, Number(requiredQty) || 1)
                    : Math.max(1, c.quantity),
              }));

      const payload = {
        code: code.trim() || undefined,
        name: name.trim(),
        description: description.trim(),
        offer_type: offerType,
        sale_price_cents:
          offerType === 'tiered_volume'
            ? normalizedTiers[0]?.unit_price_cents ?? 0
            : Math.round((Number(salePrice) || 0) * 100),
        required_qty:
          offerType === 'single'
            ? 1
            : Math.max(1, Number(requiredQty) || 1),
        free_pack_scope: freePackScope,
        free_pack_categories:
          freePackScope === 'categories' ? selectedCategories : [],
        free_pack_product_ids:
          freePackScope === 'products' ? selectedProductIds : [],
        tiers: normalizedTiers,
        components: normalizedComponents,
        allow_price_override: allowOverride,
        estimated_shipping_cents: Math.round((Number(shippingCost) || 0) * 100),
        payment_fee_pct: Number(paymentFeePct) || 0,
        sales_commission_pct: Number(salesCommPct) || 0,
      };

      if (editingOffer) {
        await apiClient.patchProfitabilityOffer(editingOffer.id, payload);
      } else {
        await apiClient.createProfitabilityOffer(payload);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['workspace-config'] });
      toast({
        title: editingOffer ? 'Oferta actualizada' : 'Oferta creada',
        description:
          'Ya está disponible para elegir al cerrar un negocio como Ganado.',
        variant: 'success',
      });
      setModalOpen(false);
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar la oferta',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (offerId: string) => apiClient.deleteProfitabilityOffer(offerId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      qc.invalidateQueries({ queryKey: ['workspace-config'] });
      toast({ title: 'Oferta eliminada', variant: 'info' });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Ofertas Comerciales (5 Modalidades + CPA Máximo)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Define cómo vendes realmente: <strong>Pack Libre (ej. 3 × S/ 100)</strong>, Combos, Packs Fijos, Escalas por Cantidad o Unidad. Cada oferta muestra su{' '}
            <strong className="text-emerald-400">CPA Máximo real descontando IGV</strong>.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            disabled={products.length === 0}
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors shrink-0"
          >
            <Plus className="h-4 w-4" />
            Nueva oferta
          </button>
        )}
      </div>

      {offersLoading ? (
        <PanelSkeleton rows={4} />
      ) : products.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-6 w-6" />}
          title="Primero crea al menos un producto con su costo"
          description="Las ofertas calculan su margen neto y CPA máximo automáticamente desde los costos de tus productos y variantes."
          action={
            <button
              type="button"
              onClick={onGoToProducts}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              Ir a Productos y Variantes
            </button>
          }
        />
      ) : offers.length === 0 ? (
        <EmptyState
          icon={<Tag className="h-6 w-6" />}
          title="Aún no has creado tus ofertas de venta"
          description={`Crea ofertas como "${getNichePreset(taxConfig.niche_preset).sampleFreePackName}" para que tus asesores las seleccionen al cerrar Ganado y puedas ver tu CPA máximo.`}
          action={
            canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Crear primera oferta
              </button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
          {offers.map((o) => {
            const meta = OFFER_TYPE_META[o.offer_type];
            const ep = o.economics_preview;
            const cpaText =
              ep.max_cpa_min_cents === ep.max_cpa_max_cents
                ? formatMoneyFromCents(ep.max_cpa_min_cents, o.currency)
                : `${formatMoneyFromCents(ep.max_cpa_min_cents, o.currency)} – ${formatMoneyFromCents(ep.max_cpa_max_cents, o.currency)}`;
            const cogsText =
              ep.cogs_min_cents === ep.cogs_max_cents
                ? formatMoneyFromCents(ep.cogs_min_cents, o.currency)
                : `${formatMoneyFromCents(ep.cogs_min_cents, o.currency)} – ${formatMoneyFromCents(ep.cogs_max_cents, o.currency)}`;

            return (
              <article
                key={o.id}
                className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge
                          label={meta.shortLabel}
                          variant={meta.badgeVariant}
                        />
                        <span className="font-mono text-[10px] text-slate-500">
                          {o.code}
                        </span>
                        {o.allow_price_override && (
                          <StatusBadge label="Precio variable" variant="amber" />
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-slate-100">
                        {o.name}
                      </h3>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-lg font-bold tabular-nums text-slate-100">
                        {o.offer_type === 'tiered_volume'
                          ? `Desde ${formatMoneyFromCents(
                              o.tiers[o.tiers.length - 1]?.unit_price_cents ??
                                o.sale_price_cents,
                              o.currency
                            )}/u`
                          : formatMoneyFromCents(o.sale_price_cents, o.currency)}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {o.offer_type === 'free_pack'
                          ? `Elige ${o.required_qty} variantes libres`
                          : o.offer_type === 'tiered_volume'
                            ? `${o.tiers.length} tramos de cantidad`
                            : `${o.required_qty} unidad(es)`}
                      </p>
                    </div>
                  </div>

                  {/* Regla de composición */}
                  <div className="text-[11px] text-slate-400 space-y-1">
                    {o.offer_type === 'free_pack' ? (
                      <p>
                        Alcance:{' '}
                        <strong className="text-slate-200">
                          {o.free_pack_scope === 'all'
                            ? 'Cualquier producto y variante del catálogo'
                            : o.free_pack_scope === 'categories'
                              ? `Categorías: ${o.free_pack_categories.join(', ')}`
                              : `${o.free_pack_product_ids.length} producto(s) seleccionados`}
                        </strong>
                      </p>
                    ) : o.offer_type === 'tiered_volume' ? (
                      <div className="flex flex-wrap gap-1.5">
                        {o.tiers.map((t, i) => (
                          <span
                            key={i}
                            className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300 tabular-nums"
                          >
                            {t.min_qty}
                            {t.max_qty ? `–${t.max_qty}` : '+'} uds:{' '}
                            <strong>
                              {formatMoneyFromCents(t.unit_price_cents, o.currency)}
                            </strong>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {o.components.map((c, i) => (
                          <span
                            key={c.id ?? i}
                            className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300"
                          >
                            {c.quantity}× {c.product_name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Caja estelar: CPA Máximo por Oferta + desglose fiscal */}
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                    <div className="col-span-2 sm:col-span-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                        CPA Máximo por Oferta
                      </p>
                      <p className="text-base font-bold text-emerald-400 mt-0.5">
                        {cpaText}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        ROAS mín. equilibrio:{' '}
                        <strong className="text-slate-200">
                          {ep.breakeven_roas > 0 ? `${ep.breakeven_roas}x` : '—'}
                        </strong>
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400">Base sin IGV</p>
                      <p className="font-semibold text-slate-100 mt-0.5">
                        {formatMoneyFromCents(ep.net_revenue_cents, o.currency)}
                      </p>
                      <p className="text-[10px] text-amber-300/90 mt-0.5">
                        IGV:{' '}
                        {formatMoneyFromCents(ep.igv_net_max_cents, o.currency)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400">Costo COGS</p>
                      <p className="font-semibold text-slate-100 mt-0.5">
                        {cogsText}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        Margen: {ep.margin_pct_min}%
                        {ep.margin_pct_max !== ep.margin_pct_min
                          ? `–${ep.margin_pct_max}%`
                          : ''}
                      </p>
                    </div>
                  </div>
                </div>

                {canManage && (
                  <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      Envío est.:{' '}
                      {formatMoneyFromCents(o.estimated_shipping_cents, o.currency)} ·
                      Comisiones:{' '}
                      {(o.payment_fee_pct + o.sales_commission_pct).toFixed(1)}%
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(o)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-200"
                      >
                        <Pencil className="h-3 w-3" />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            window.confirm(
                              `¿Eliminar la oferta "${o.name}"? Tus ventas ya cerradas mantienen su historial intacto.`
                            )
                          ) {
                            deleteMutation.mutate(o.id);
                          }
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Modal Constructor de Ofertas (5 Modalidades) */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        size="lg"
        title={
          editingOffer ? `Editar oferta · ${editingOffer.name}` : 'Nueva oferta comercial'
        }
        subtitle="Elige una de las 5 modalidades reales de venta y verifica al instante tu CPA máximo descontando IGV."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          {/* Selector de las 5 modalidades */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-200">
              Modalidad de oferta
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {OFFER_TYPES_ORDER.map((typeId) => {
                const m = OFFER_TYPE_META[typeId];
                const active = offerType === typeId;
                return (
                  <button
                    key={typeId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setOfferType(typeId);
                      if (typeId === 'free_pack' && Number(requiredQty) < 2) {
                        setRequiredQty('3');
                      } else if (
                        typeId === 'fixed_pack' &&
                        Number(requiredQty) < 2
                      ) {
                        setRequiredQty('2');
                      } else if (typeId === 'single') {
                        setRequiredQty('1');
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-colors ${
                      active
                        ? 'bg-indigo-500/15 border-indigo-500/50 text-slate-100'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      {typeId === 'free_pack' && (
                        <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                      )}
                      {m.shortLabel}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-1 leading-snug">
                      {m.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                Nombre de la oferta *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  offerType === 'free_pack'
                    ? 'Ej. Pack Libre 3 × S/ 100'
                    : offerType === 'combo'
                      ? 'Ej. Combo Polera + Track Pant'
                      : 'Ej. Mayorista Polos'
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Código (opcional)
              </label>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="PACK_3X100"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono uppercase text-slate-100"
              />
            </div>
          </div>

          {/* Precio y cantidad según modalidad */}
          {offerType !== 'tiered_volume' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Precio de venta ({currency}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>

              {(offerType === 'free_pack' || offerType === 'fixed_pack') && (
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Unidades que elige el cliente *
                  </label>
                  <input
                    type="number"
                    min={2}
                    required
                    value={requiredQty}
                    onChange={(e) => setRequiredQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs text-slate-200 self-end">
                <input
                  type="checkbox"
                  checked={allowOverride}
                  onChange={(e) => setAllowOverride(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                />
                Permitir precio variable al cerrar
              </label>
            </div>
          )}

          {/* Configuración específica de PACK LIBRE (5.ª modalidad) */}
          {offerType === 'free_pack' && (
            <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-3">
              <p className="text-xs font-semibold text-indigo-200">
                ¿Qué productos puede mezclar el cliente en este Pack Libre?
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'all', label: 'Todo el catálogo' },
                    { id: 'categories', label: 'Categorías específicas' },
                    { id: 'products', label: 'Productos específicos' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setFreePackScope(s.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                      freePackScope === s.id
                        ? 'bg-indigo-600 text-white border-indigo-500'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {freePackScope === 'categories' && (
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => {
                    const checked = selectedCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() =>
                          setSelectedCategories((prev) =>
                            checked
                              ? prev.filter((c) => c !== cat)
                              : [...prev, cat]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs border ${
                          checked
                            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        {checked ? '✓ ' : ''}
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}

              {freePackScope === 'products' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                  {products.map((p) => {
                    const checked = selectedProductIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer text-xs ${
                          checked
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-slate-100'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedProductIds((prev) =>
                              checked
                                ? prev.filter((id) => id !== p.id)
                                : [...prev, p.id]
                            )
                          }
                          className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                        />
                        <span className="truncate flex-1">{p.name}</span>
                        <span className="text-[10px] text-slate-500">
                          COGS {formatMoneyFromCents(p.min_cost_cents, p.currency)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Componentes para Single, Pack Fijo, Combo o Producto base de Escala */}
          {offerType !== 'free_pack' && (
            <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  {offerType === 'combo'
                    ? 'Productos incluidos en el Combo'
                    : 'Producto principal de la oferta'}
                </span>
                {offerType === 'combo' && (
                  <button
                    type="button"
                    onClick={() =>
                      setComponents((prev) => [
                        ...prev,
                        { product_id: products[0]?.id ?? '', quantity: 1 },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 text-[11px] font-medium"
                  >
                    <Plus className="h-3 w-3" />
                    Agregar producto
                  </button>
                )}
              </div>

              {(offerType === 'combo'
                ? components
                : components.slice(0, 1)
              ).map((cmp, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={cmp.product_id}
                    onChange={(e) =>
                      setComponents((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, product_id: e.target.value } : row
                        )
                      )
                    }
                    className="min-w-0 flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="">Selecciona un producto...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.variants_count} var. · COGS{' '}
                        {formatMoneyFromCents(p.min_cost_cents, p.currency)})
                      </option>
                    ))}
                  </select>

                  {offerType === 'combo' && (
                    <>
                      <input
                        type="number"
                        min={1}
                        value={cmp.quantity}
                        onChange={(e) =>
                          setComponents((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, quantity: Number(e.target.value) || 1 }
                                : row
                            )
                          )
                        }
                        className="w-16 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 text-center tabular-nums"
                      />
                      {components.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setComponents((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="p-1.5 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Tramos de precio para Escala / Mayorista */}
          {offerType === 'tiered_volume' && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-200">
                  Tramos de precio unitario por cantidad
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setTiers((prev) => [
                      ...prev,
                      { min_qty: '20', max_qty: '', unit_price: '28' },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-200 text-[11px] font-medium"
                >
                  <Plus className="h-3 w-3" />
                  Agregar tramo
                </button>
              </div>
              {tiers.map((t, idx) => (
                <div key={idx} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
                  <input
                    type="number"
                    min={1}
                    value={t.min_qty}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, min_qty: e.target.value } : row
                        )
                      )
                    }
                    placeholder="Desde"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                  />
                  <input
                    type="number"
                    min={1}
                    value={t.max_qty}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, max_qty: e.target.value } : row
                        )
                      )
                    }
                    placeholder="Hasta (vacío = +)"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={t.unit_price}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? { ...row, unit_price: e.target.value }
                            : row
                        )
                      )
                    }
                    placeholder={`Precio/u (${currency})`}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                  />
                  <div className="text-right">
                    {tiers.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setTiers((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1 text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Envío y comisiones */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Envío asumido ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={shippingCost}
                onChange={(e) => setShippingCost(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Comisión pasarela (%)
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={100}
                value={paymentFeePct}
                onChange={(e) => setPaymentFeePct(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Comisión asesor (%)
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={100}
                value={salesCommPct}
                onChange={(e) => setSalesCommPct(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
          </div>

          {/* Vista previa CPA Máximo en vivo */}
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex items-center gap-2 text-emerald-200">
              <Calculator className="h-4 w-4 shrink-0" />
              <span>
                Régimen <strong>{taxConfig.tax_regime}</strong> · Base sin IGV:{' '}
                <strong>
                  {formatMoneyFromCents(
                    livePreview.conservative.netRevenueCents,
                    currency
                  )}
                </strong>{' '}
                · IGV:{' '}
                <strong>
                  {formatMoneyFromCents(
                    livePreview.conservative.igvNetPayableCents,
                    currency
                  )}
                </strong>
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] uppercase text-emerald-300 block">
                CPA Máximo estimado
              </span>
              <strong className="text-sm text-emerald-400">
                {livePreview.conservative.maxCpaCents ===
                livePreview.best.maxCpaCents
                  ? formatMoneyFromCents(
                      livePreview.conservative.maxCpaCents,
                      currency
                    )
                  : `${formatMoneyFromCents(
                      livePreview.conservative.maxCpaCents,
                      currency
                    )} – ${formatMoneyFromCents(
                      livePreview.best.maxCpaCents,
                      currency
                    )}`}
              </strong>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {saveMutation.isPending ? 'Guardando...' : 'Guardar oferta'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
