import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  MessageSquarePlus,
  Minus,
  Paperclip,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import {
  MediaFileSummary,
  PaymentMethod,
  ProductVariant,
  ProfitabilityProduct,
  SalesOffer,
  WonSalePayload,
} from '../../types/api';
import { OFFER_TYPE_META, previewSaleFinancialsClient } from './nichePresets';

export interface WonSalePaymentExtras {
  recordPayment: boolean;
  amount_cents: number;
  payment_method: PaymentMethod;
  reference_code: string | null;
  voucher_media_id: string | null;
}

interface WonOfferSaleModalProps {
  open: boolean;
  onClose: () => void;
  dealTitle: string;
  currency: string;
  submitting?: boolean;
  showPaymentCapture?: boolean;
  onInsertSummaryToChat?: (summaryText: string) => void;
  onConfirm: (payload: WonSalePayload, payment?: WonSalePaymentExtras) => void;
}

interface FlatVariantOption {
  variant: ProductVariant;
  product: ProfitabilityProduct;
}

function resolveTierPriceCents(offer: SalesOffer, totalUnits: number): number {
  if (!offer.tiers || offer.tiers.length === 0) return offer.sale_price_cents;
  const sorted = [...offer.tiers].sort((a, b) => a.min_qty - b.min_qty);
  for (const t of sorted) {
    if (
      totalUnits >= t.min_qty &&
      (t.max_qty == null || totalUnits <= t.max_qty)
    ) {
      return t.unit_price_cents;
    }
  }
  return sorted[sorted.length - 1]?.unit_price_cents ?? offer.sale_price_cents;
}

export const WonOfferSaleModal: React.FC<WonOfferSaleModalProps> = ({
  open,
  onClose,
  dealTitle,
  currency,
  submitting = false,
  showPaymentCapture = false,
  onInsertSummaryToChat,
  onConfirm,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();
  // Privacidad comercial: solo Owner y Agencia ven COGS / IGV / Margen interno
  const canSeeFinancialCosts =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [selectedOfferId, setSelectedOfferId] = useState('');
  const [quantityPacks, setQuantityPacks] = useState(1);
  const [selectedVariants, setSelectedVariants] = useState<
    Record<string, number>
  >({});
  const [variantSearch, setVariantSearch] = useState('');
  const [overridePrice, setOverridePrice] = useState('');
  const [shippingOverride, setShippingOverride] = useState('');

  // Pago / Voucher opcional al cerrar desde Bandeja
  const [recordPayment, setRecordPayment] = useState(false);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('YAPE_PLIN');
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payVoucher, setPayVoucher] = useState<MediaFileSummary | null>(null);
  const [uploadingVoucher, setUploadingVoucher] = useState(false);

  const { data: offersData, isLoading: loadingOffers } = useQuery({
    queryKey: ['profitability-offers-active'],
    queryFn: () => apiClient.getProfitabilityOffers(false),
    enabled: open,
  });

  const { data: productsData, isLoading: loadingProducts } = useQuery({
    queryKey: ['profitability-products-active'],
    queryFn: () => apiClient.getProfitabilityProducts(),
    enabled: open,
  });

  const offers = offersData?.offers ?? [];
  const products = productsData?.products ?? [];
  const taxConfig = offersData?.tax_config;

  const selectedOffer = useMemo(
    () => offers.find((o) => o.id === selectedOfferId) ?? null,
    [offers, selectedOfferId]
  );

  // Reset al abrir modal
  useEffect(() => {
    if (!open) return;
    setSelectedVariants({});
    setQuantityPacks(1);
    setVariantSearch('');
    setOverridePrice('');
    setShippingOverride('');
    setRecordPayment(false);
    setPayMethod('YAPE_PLIN');
    setPayAmount('');
    setPayRef('');
    setPayVoucher(null);
    if (offers.length > 0 && !selectedOfferId) {
      setSelectedOfferId(offers[0].id);
    }
  }, [open, offers, selectedOfferId]);

  const handleSelectOffer = (offer: SalesOffer) => {
    setSelectedOfferId(offer.id);
    setQuantityPacks(1);
    setOverridePrice('');
    setShippingOverride(
      offer.estimated_shipping_cents > 0
        ? (offer.estimated_shipping_cents / 100).toFixed(2)
        : ''
    );
    const auto: Record<string, number> = {};
    if (offer.offer_type !== 'free_pack' && offer.components.length > 0) {
      for (const cmp of offer.components) {
        const prod = products.find((p) => p.id === cmp.product_id);
        if (!prod) continue;
        if (cmp.variant_id) {
          auto[cmp.variant_id] = (auto[cmp.variant_id] ?? 0) + cmp.quantity;
        } else if (prod.variants.length === 1) {
          const onlyVar = prod.variants[0];
          const qty =
            offer.offer_type === 'fixed_pack' ? offer.required_qty : cmp.quantity;
          auto[onlyVar.id] = (auto[onlyVar.id] ?? 0) + qty;
        }
      }
    }
    setSelectedVariants(auto);
  };

  const eligibleVariants: FlatVariantOption[] = useMemo(() => {
    if (!selectedOffer) return [];
    const allowedProds = new Set<string>();
    const allowedCats = new Set(selectedOffer.free_pack_categories ?? []);

    if (selectedOffer.offer_type === 'free_pack') {
      if (selectedOffer.free_pack_scope === 'products') {
        selectedOffer.free_pack_product_ids.forEach((id) =>
          allowedProds.add(id)
        );
      }
    } else if (selectedOffer.components.length > 0) {
      selectedOffer.components.forEach((c) => allowedProds.add(c.product_id));
    }

    const q = variantSearch.trim().toLowerCase();
    const list: FlatVariantOption[] = [];

    for (const prod of products) {
      if (selectedOffer.offer_type === 'free_pack') {
        if (
          selectedOffer.free_pack_scope === 'categories' &&
          allowedCats.size > 0 &&
          !allowedCats.has(prod.category)
        ) {
          continue;
        }
        if (
          selectedOffer.free_pack_scope === 'products' &&
          allowedProds.size > 0 &&
          !allowedProds.has(prod.id)
        ) {
          continue;
        }
      } else if (allowedProds.size > 0 && !allowedProds.has(prod.id)) {
        continue;
      }

      for (const v of prod.variants) {
        if (!v.active) continue;
        if (q) {
          const hay =
            `${prod.name} ${v.variant_label} ${v.sku} ${prod.category}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        list.push({ product: prod, variant: v });
      }
    }
    return list;
  }, [selectedOffer, products, variantSearch]);

  const totalSelectedUnits = useMemo(
    () =>
      Object.values(selectedVariants).reduce((sum, qty) => sum + (qty || 0), 0),
    [selectedVariants]
  );

  const requiredUnits = useMemo(() => {
    if (!selectedOffer) return 0;
    if (selectedOffer.offer_type === 'tiered_volume') return 1;
    if (selectedOffer.offer_type === 'combo') {
      return (
        selectedOffer.components.reduce((s, c) => s + c.quantity, 0) *
        quantityPacks
      );
    }
    return selectedOffer.required_qty * quantityPacks;
  }, [selectedOffer, quantityPacks]);

  const validationMessage = useMemo(() => {
    if (!selectedOffer) return 'Selecciona una oferta.';
    if (selectedOffer.offer_type === 'tiered_volume') {
      if (totalSelectedUnits < 1) {
        return 'Elige al menos 1 unidad / variante.';
      }
      return null;
    }
    if (selectedOffer.offer_type === 'combo') {
      for (const cmp of selectedOffer.components) {
        const expected = cmp.quantity * quantityPacks;
        const prod = products.find((p) => p.id === cmp.product_id);
        const actual = (prod?.variants ?? []).reduce(
          (sum, v) => sum + (selectedVariants[v.id] ?? 0),
          0
        );
        if (actual !== expected) {
          return `El combo requiere exactamente ${expected} unidad(es) de "${cmp.product_name ?? prod?.name}" (llevas ${actual}).`;
        }
      }
      return null;
    }
    if (totalSelectedUnits !== requiredUnits) {
      return `Debes elegir exactamente ${requiredUnits} unidad(es) en total (llevas ${totalSelectedUnits}).`;
    }
    return null;
  }, [
    selectedOffer,
    totalSelectedUnits,
    requiredUnits,
    quantityPacks,
    products,
    selectedVariants,
  ]);

  const financialSummary = useMemo(() => {
    if (!selectedOffer) return null;

    let computedGross = selectedOffer.sale_price_cents * quantityPacks;
    if (selectedOffer.offer_type === 'tiered_volume') {
      const unitP = resolveTierPriceCents(
        selectedOffer,
        Math.max(1, totalSelectedUnits)
      );
      computedGross = unitP * Math.max(1, totalSelectedUnits);
    }

    const grossCents =
      selectedOffer.allow_price_override && overridePrice.trim()
        ? Math.round((Number(overridePrice) || 0) * 100)
        : computedGross;

    let cogsGross = 0;
    const chosenLines: string[] = [];
    for (const [varId, qty] of Object.entries(selectedVariants)) {
      if (!qty) continue;
      for (const p of products) {
        const v = p.variants.find((x) => x.id === varId);
        if (v) {
          cogsGross += (v.unit_cost_cents + p.packaging_cost_cents) * qty;
          chosenLines.push(`• ${qty}× ${p.name} (${v.variant_label})`);
          break;
        }
      }
    }

    const shippingCents = shippingOverride.trim()
      ? Math.round((Number(shippingOverride) || 0) * 100)
      : selectedOffer.estimated_shipping_cents * quantityPacks;

    const preview = previewSaleFinancialsClient({
      grossRevenueCents: grossCents,
      cogsGrossCents: cogsGross,
      shippingCents,
      paymentFeePct: selectedOffer.payment_fee_pct,
      salesCommissionPct: selectedOffer.sales_commission_pct,
      taxRegime: taxConfig?.tax_regime ?? 'MYPE',
      igvRatePct: taxConfig?.igv_rate_pct ?? 18,
      pricesIncludeIgv: taxConfig?.prices_include_igv ?? true,
      costsIncludeIgv: taxConfig?.costs_include_igv ?? true,
    });

    return {
      grossCents,
      cogsGross,
      shippingCents,
      chosenLines,
      preview,
    };
  }, [
    selectedOffer,
    quantityPacks,
    totalSelectedUnits,
    overridePrice,
    shippingOverride,
    selectedVariants,
    products,
    taxConfig,
  ]);

  const adjustVariantQty = (variantId: string, delta: number) => {
    setSelectedVariants((prev) => {
      const next = Math.max(0, (prev[variantId] ?? 0) + delta);
      const copy = { ...prev };
      if (next === 0) delete copy[variantId];
      else copy[variantId] = next;
      return copy;
    });
  };

  const handleUploadVoucher = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingVoucher(true);
    try {
      const { file: uploaded } = await apiClient.uploadMedia({
        file,
        category: 'voucher',
      });
      setPayVoucher(uploaded);
      setRecordPayment(true);
      toast({
        title: 'Comprobante cargado',
        description: uploaded.filename,
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'Error subiendo comprobante',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    } finally {
      setUploadingVoucher(false);
    }
  };

  const buildChatSummary = () => {
    if (!selectedOffer || !financialSummary) return '';
    return [
      `Resumen de tu pedido (${selectedOffer.name}):`,
      ...financialSummary.chosenLines,
      `Total: ${formatMoneyFromCents(financialSummary.grossCents, currency)}`,
    ].join('\n');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOffer || validationMessage || !financialSummary) return;

    const variants = Object.entries(selectedVariants)
      .filter(([, qty]) => qty > 0)
      .map(([variant_id, quantity]) => ({ variant_id, quantity }));

    const payload: WonSalePayload = {
      items: [
        {
          offer_id: selectedOffer.id,
          quantity_packs: quantityPacks,
          override_gross_revenue_cents:
            selectedOffer.allow_price_override && overridePrice.trim()
              ? Math.round((Number(overridePrice) || 0) * 100)
              : null,
          shipping_cents: shippingOverride.trim()
            ? Math.round((Number(shippingOverride) || 0) * 100)
            : null,
          variants,
        },
      ],
    };

    const paymentExtras: WonSalePaymentExtras | undefined =
      showPaymentCapture && recordPayment
        ? {
            recordPayment: true,
            amount_cents: payAmount.trim()
              ? Math.round((Number(payAmount) || 0) * 100)
              : financialSummary.grossCents,
            payment_method: payMethod,
            reference_code: payRef.trim() || null,
            voucher_media_id: payVoucher?.id ?? null,
          }
        : undefined;

    onConfirm(payload, paymentExtras);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={`Cerrar venta como Ganado · ${dealTitle}`}
      subtitle="Selecciona la oferta vendida y las variantes exactas para registrar la venta y descontar el stock real."
    >
      {loadingOffers || loadingProducts ? (
        <div className="py-10 text-center text-xs text-slate-400">
          Cargando ofertas y variantes...
        </div>
      ) : offers.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-400">
          No hay ofertas activas configuradas todavía en el módulo Rentabilidad.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Paso 1: Elegir oferta */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-200">
              1. ¿Qué oferta compró el cliente?
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
              {offers.map((o) => {
                const selected = o.id === selectedOffer?.id;
                const meta = OFFER_TYPE_META[o.offer_type];
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => handleSelectOffer(o)}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      selected
                        ? 'bg-indigo-500/15 border-indigo-500/60 text-slate-100'
                        : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">
                        {o.name}
                      </span>
                      <span className="text-xs font-bold tabular-nums text-emerald-400 shrink-0">
                        {o.offer_type === 'tiered_volume'
                          ? 'Escala'
                          : formatMoneyFromCents(o.sale_price_cents, o.currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <StatusBadge
                        label={meta.shortLabel}
                        variant={meta.badgeVariant}
                      />
                      <span className="text-[10px] text-slate-400">
                        {o.offer_type === 'free_pack'
                          ? `Elige ${o.required_qty} variantes`
                          : o.offer_type === 'tiered_volume'
                            ? 'Según cantidad'
                            : `${o.required_qty} ud(s)`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedOffer && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {selectedOffer.offer_type !== 'tiered_volume' && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Cantidad de paquetes / ofertas
                    </label>
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setQuantityPacks((q) => Math.max(1, q - 1))
                        }
                        className="h-8 w-8 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 flex items-center justify-center"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-8 text-center text-sm font-bold tabular-nums text-slate-100">
                        {quantityPacks}
                      </span>
                      <button
                        type="button"
                        onClick={() => setQuantityPacks((q) => q + 1)}
                        className="h-8 w-8 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 flex items-center justify-center"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {selectedOffer.allow_price_override && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Precio pactado ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={overridePrice}
                      onChange={(e) => setOverridePrice(e.target.value)}
                      placeholder={(
                        (selectedOffer.sale_price_cents * quantityPacks) /
                        100
                      ).toFixed(2)}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                    />
                  </div>
                )}

                {canSeeFinancialCosts && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Envío asumido ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={shippingOverride}
                      onChange={(e) => setShippingOverride(e.target.value)}
                      placeholder={(
                        (selectedOffer.estimated_shipping_cents *
                          quantityPacks) /
                        100
                      ).toFixed(2)}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
                    />
                  </div>
                )}
              </div>

              {/* Paso 2: Selector de variantes exactas */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <ShoppingBag className="h-3.5 w-3.5 text-indigo-400" />
                    2. Elige las variantes exactas (descuenta stock real)
                  </label>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums border ${
                      !validationMessage
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    }`}
                  >
                    {selectedOffer.offer_type === 'tiered_volume'
                      ? `${totalSelectedUnits} ud(s) elegidas`
                      : `${totalSelectedUnits} / ${requiredUnits} elegidas`}
                  </span>
                </div>

                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={variantSearch}
                    onChange={(e) => setVariantSearch(e.target.value)}
                    placeholder="Filtrar por producto, color, talla o SKU..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/75 divide-y divide-slate-800/70">
                  {eligibleVariants.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      No hay variantes que coincidan con el filtro.
                    </div>
                  ) : (
                    eligibleVariants.map(({ product, variant }) => {
                      const qty = selectedVariants[variant.id] ?? 0;
                      const lowStock =
                        product.track_inventory && variant.stock_qty <= 0;
                      return (
                        <div
                          key={variant.id}
                          className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                            qty > 0 ? 'bg-indigo-500/10' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-100 truncate">
                              {product.name}{' '}
                              <span className="text-indigo-300">
                                · {variant.variant_label}
                              </span>
                            </p>
                            <p className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5 tabular-nums">
                              <span className="font-mono">{variant.sku}</span>
                              {canSeeFinancialCosts && (
                                <span>
                                  COGS:{' '}
                                  {formatMoneyFromCents(
                                    variant.unit_cost_cents,
                                    currency
                                  )}
                                </span>
                              )}
                              {product.track_inventory && (
                                <span
                                  className={
                                    lowStock
                                      ? 'text-rose-400 font-semibold'
                                      : 'text-slate-400'
                                  }
                                >
                                  Stock: {variant.stock_qty}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="inline-flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={qty <= 0}
                              onClick={() => adjustVariantQty(variant.id, -1)}
                              className="h-7 w-7 rounded-lg bg-slate-900 border border-slate-800 disabled:opacity-40 text-slate-200 flex items-center justify-center hover:border-slate-600"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="w-6 text-center font-bold tabular-nums text-slate-100">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => adjustVariantQty(variant.id, 1)}
                              className="h-7 w-7 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Opcional: Registrar abono / voucher Yape/Plin (en Bandeja) */}
              {showPaymentCapture && (
                <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-200">
                    <input
                      type="checkbox"
                      checked={recordPayment}
                      onChange={(e) => setRecordPayment(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                    />
                    <CreditCard className="h-3.5 w-3.5 text-emerald-400" />
                    Registrar pago / adjuntar voucher Yape, Plin o transferencia
                  </label>

                  {recordPayment && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-1">
                          Método
                        </label>
                        <select
                          value={payMethod}
                          onChange={(e) =>
                            setPayMethod(e.target.value as PaymentMethod)
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                        >
                          <option value="YAPE_PLIN">Yape / Plin</option>
                          <option value="TRANSFER">Transferencia</option>
                          <option value="CARD">Tarjeta</option>
                          <option value="CASH">Contraentrega / Efectivo</option>
                          <option value="LINK">Link de pago</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-1">
                          Monto abonado ({currency})
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={payAmount}
                          onChange={(e) => setPayAmount(e.target.value)}
                          placeholder={
                            financialSummary
                              ? (financialSummary.grossCents / 100).toFixed(2)
                              : '0.00'
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-1">
                          N° Operación / Ref.
                        </label>
                        <input
                          value={payRef}
                          onChange={(e) => setPayRef(e.target.value)}
                          placeholder="Ej. 00492184"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                        />
                      </div>

                      <div className="sm:col-span-3 flex items-center justify-between gap-2 flex-wrap">
                        {payVoucher ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] text-emerald-200">
                            <Paperclip className="h-3 w-3" />
                            {payVoucher.filename}
                            <button
                              type="button"
                              onClick={() => setPayVoucher(null)}
                              className="ml-1 text-emerald-300 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ) : (
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 cursor-pointer">
                            <Upload className="h-3.5 w-3.5 text-sky-400" />
                            {uploadingVoucher
                              ? 'Subiendo voucher...'
                              : 'Subir captura / voucher (R2)'}
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              disabled={uploadingVoucher}
                              onChange={handleUploadVoucher}
                              className="hidden"
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Resumen: Owner/Agencia ven costos/margen; Vendedor ve solo total + variantes */}
              {financialSummary && (
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                      {canSeeFinancialCosts
                        ? `Snapshot al cerrar (${taxConfig?.tax_regime ?? 'MYPE'})`
                        : 'Resumen del pedido'}
                    </span>
                    <span className="font-bold text-slate-100 tabular-nums">
                      Total venta:{' '}
                      {formatMoneyFromCents(financialSummary.grossCents, currency)}
                    </span>
                  </div>

                  {canSeeFinancialCosts && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] tabular-nums">
                      <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                        <span className="text-slate-400 block">
                          Costo variantes
                        </span>
                        <strong className="text-amber-300">
                          {formatMoneyFromCents(
                            financialSummary.cogsGross,
                            currency
                          )}
                        </strong>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                        <span className="text-slate-400 block">IGV neto</span>
                        <strong className="text-slate-200">
                          {formatMoneyFromCents(
                            financialSummary.preview.igvNetPayableCents,
                            currency
                          )}
                        </strong>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-900 border border-emerald-500/30">
                        <span className="text-emerald-300 block">
                          Margen / CPA Máx.
                        </span>
                        <strong
                          className={
                            financialSummary.preview.contributionMarginCents >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }
                        >
                          {formatMoneyFromCents(
                            financialSummary.preview.contributionMarginCents,
                            currency
                          )}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {validationMessage && (
                <p className="text-xs text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {validationMessage}
                </p>
              )}
            </>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800 flex-wrap">
            {onInsertSummaryToChat && selectedOffer && !validationMessage ? (
              <button
                type="button"
                onClick={() => onInsertSummaryToChat(buildChatSummary())}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-sky-300"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Pegar resumen al chat
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={Boolean(validationMessage) || submitting || uploadingVoucher}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors w-full sm:w-auto"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {submitting
                  ? 'Cerrando venta...'
                  : 'Confirmar oferta y marcar Ganado'}
              </button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
};
