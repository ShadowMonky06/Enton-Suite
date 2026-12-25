import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calculator, Receipt, ShieldCheck } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatMoneyFromCents } from '../../lib/formatters';
import {
  NichePreset,
  ProfitabilityTaxConfig,
  TaxRegime,
} from '../../types/api';
import {
  NICHE_PRESETS,
  previewSaleFinancialsClient,
  TAX_REGIME_OPTIONS,
} from './nichePresets';

interface TaxConfigModalProps {
  open: boolean;
  onClose: () => void;
  config: ProfitabilityTaxConfig;
  currency: string;
  growthActive: boolean;
}

export const TaxConfigModal: React.FC<TaxConfigModalProps> = ({
  open,
  onClose,
  config,
  currency,
  growthActive,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [taxRegime, setTaxRegime] = useState<TaxRegime>(config.tax_regime);
  const [igvRate, setIgvRate] = useState(String(config.igv_rate_pct));
  const [pricesIncludeIgv, setPricesIncludeIgv] = useState(
    config.prices_include_igv
  );
  const [costsIncludeIgv, setCostsIncludeIgv] = useState(
    config.costs_include_igv
  );
  const [requireOfferOnWon, setRequireOfferOnWon] = useState(
    config.require_offer_on_won
  );
  const [autoDeliverOnWon, setAutoDeliverOnWon] = useState(
    config.auto_deliver_on_won ?? true
  );
  const [capiTrigger, setCapiTrigger] = useState<'on_won' | 'on_delivered'>(
    config.capi_purchase_trigger ?? 'on_won'
  );
  const [nichePreset, setNichePreset] = useState<NichePreset>(
    config.niche_preset
  );
  const [manualSpend, setManualSpend] = useState(
    config.manual_ad_spend_cents > 0
      ? (config.manual_ad_spend_cents / 100).toFixed(2)
      : ''
  );

  useEffect(() => {
    if (!open) return;
    setTaxRegime(config.tax_regime);
    setIgvRate(String(config.igv_rate_pct));
    setPricesIncludeIgv(config.prices_include_igv);
    setCostsIncludeIgv(config.costs_include_igv);
    setRequireOfferOnWon(config.require_offer_on_won);
    setAutoDeliverOnWon(config.auto_deliver_on_won ?? true);
    setCapiTrigger(config.capi_purchase_trigger ?? 'on_won');
    setNichePreset(config.niche_preset);
    setManualSpend(
      config.manual_ad_spend_cents > 0
        ? (config.manual_ad_spend_cents / 100).toFixed(2)
        : ''
    );
  }, [open, config]);

  const handleSelectRegime = (next: TaxRegime) => {
    setTaxRegime(next);
    if (next === 'NRUS' || next === 'EXEMPT') {
      setIgvRate('0');
    } else if (Number(igvRate) === 0) {
      setIgvRate('18');
    }
  };

  const appliesIgv =
    taxRegime === 'RER' || taxRegime === 'MYPE' || taxRegime === 'GENERAL';

  // Simulador rápido en vivo con venta ejemplo de 100 y costo 54
  const sample = previewSaleFinancialsClient({
    grossRevenueCents: 10000,
    cogsGrossCents: 5400,
    shippingCents: 0,
    paymentFeePct: 0,
    salesCommissionPct: 0,
    taxRegime,
    igvRatePct: appliesIgv ? Number(igvRate) || 18 : 0,
    pricesIncludeIgv,
    costsIncludeIgv,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.patchProfitabilityConfig({
        tax_regime: taxRegime,
        igv_rate_pct: appliesIgv ? Number(igvRate) || 18 : 0,
        prices_include_igv: pricesIncludeIgv,
        costs_include_igv: costsIncludeIgv,
        require_offer_on_won: requireOfferOnWon,
        auto_deliver_on_won: autoDeliverOnWon,
        capi_purchase_trigger: autoDeliverOnWon ? 'on_won' : capiTrigger,
        niche_preset: nichePreset,
        manual_ad_spend_cents: growthActive
          ? undefined
          : Math.round((Number(manualSpend) || 0) * 100),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-offers'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-config'] });
      qc.invalidateQueries({ queryKey: ['profitability-fulfillment'] });
      qc.invalidateQueries({ queryKey: ['workspace-config'] });
      toast({
        title: 'Configuración fiscal y de rentabilidad guardada',
        description: `Régimen ${taxRegime} aplicado al cálculo de utilidad y CPA máximo.`,
        variant: 'success',
      });
      onClose();
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar la configuración',
        description: err.message,
        variant: 'error',
      });
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Configuración Fiscal (IGV) y Rubro"
      subtitle="Define tu régimen tributario desde el día 1 para que tu utilidad neta y CPA máximo no salgan inflados."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="space-y-5"
      >
        {/* 1. Régimen tributario */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-200">
            Régimen Tributario (SUNAT Perú / LATAM)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TAX_REGIME_OPTIONS.map((opt) => {
              const selected = taxRegime === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectRegime(opt.id)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    selected
                      ? 'bg-indigo-500/15 border-indigo-500/50 text-slate-100'
                      : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{opt.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        opt.appliesIgv
                          ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {opt.appliesIgv ? 'IGV 18%' : 'Sin IGV'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    {opt.summary}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Reglas de IGV y Crédito Fiscal */}
        {appliesIgv && (
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <div>
                <label
                  htmlFor="igv-rate-input"
                  className="block text-[11px] font-medium text-slate-400 mb-1"
                >
                  Tasa de IGV / IVA (%)
                </label>
                <input
                  id="igv-rate-input"
                  type="number"
                  step="0.5"
                  min={0}
                  max={35}
                  value={igvRate}
                  onChange={(e) => setIgvRate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>

              <label className="sm:col-span-2 flex items-start gap-2.5 cursor-pointer p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <input
                  type="checkbox"
                  checked={pricesIncludeIgv}
                  onChange={(e) => setPricesIncludeIgv(e.target.checked)}
                  className="mt-0.5 rounded border-slate-700 bg-slate-950 text-indigo-500"
                />
                <span className="text-xs text-slate-200 leading-snug">
                  <strong>Mis precios de venta incluyen IGV</strong>
                  <span className="block text-[11px] text-slate-400 mt-0.5">
                    En Perú el precio al público (ej. S/ 100) ya incluye 18% de IGV (Base: S/ 84.75).
                  </span>
                </span>
              </label>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
              <input
                type="checkbox"
                checked={costsIncludeIgv}
                onChange={(e) => setCostsIncludeIgv(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-slate-950 text-indigo-500"
              />
              <span className="text-xs text-slate-100 leading-snug">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Receipt className="h-3.5 w-3.5 text-amber-400" />
                  ¿Tus costos de producto tienen factura con IGV? (Crédito Fiscal)
                </span>
                <span className="block text-[11px] text-slate-300 mt-0.5">
                  {costsIncludeIgv
                    ? 'Activado: descontamos el crédito fiscal de tus compras del IGV a pagar a SUNAT.'
                    : 'Desactivado (compras sin factura): no hay crédito fiscal; el IGV completo de la venta se descuenta de tu margen.'}
                </span>
              </span>
            </label>
          </div>
        )}

        {/* Ejemplo visual en vivo */}
        <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
            <Calculator className="h-3.5 w-3.5" />
            Simulación instantánea: Venta de {formatMoneyFromCents(10000, currency)} con costo {formatMoneyFromCents(5400, currency)}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
            <div className="p-2 rounded-lg bg-slate-950/75 border border-slate-800/80">
              <p className="text-[10px] text-slate-400">Base sin IGV</p>
              <p className="font-semibold text-slate-100 mt-0.5">
                {formatMoneyFromCents(sample.netRevenueCents, currency)}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-slate-950/75 border border-slate-800/80">
              <p className="text-[10px] text-slate-400">IGV neto SUNAT</p>
              <p className="font-semibold text-amber-300 mt-0.5">
                {formatMoneyFromCents(sample.igvNetPayableCents, currency)}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-slate-950/75 border border-slate-800/80">
              <p className="text-[10px] text-slate-400">COGS contable</p>
              <p className="font-semibold text-slate-200 mt-0.5">
                {formatMoneyFromCents(sample.cogsNetCents, currency)}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-slate-950/75 border border-emerald-500/30">
              <p className="text-[10px] text-emerald-300">CPA Máximo real</p>
              <p className="font-bold text-emerald-400 mt-0.5">
                {formatMoneyFromCents(sample.maxCpaCents, currency)} ({sample.marginPct}%)
              </p>
            </div>
          </div>
        </div>

        {/* 3. Plantilla de Nicho (Multi-nicho) + Candado obligatorio en Ganado */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="niche-preset-select"
              className="block text-xs font-semibold text-slate-200 mb-1.5"
            >
              Rubro principal (presets de variantes)
            </label>
            <select
              id="niche-preset-select"
              value={nichePreset}
              onChange={(e) => setNichePreset(e.target.value as NichePreset)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            >
              {NICHE_PRESETS.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              Ajusta sugerencias de atributos al crear variantes (igual puedes personalizar cualquier producto).
            </p>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-200">
              Control de calidad en el Embudo
            </span>
            <label className="flex items-start gap-2.5 cursor-pointer p-2.5 rounded-xl bg-slate-950 border border-slate-800">
              <input
                type="checkbox"
                checked={requireOfferOnWon}
                onChange={(e) => setRequireOfferOnWon(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-slate-900 text-indigo-500"
              />
              <span className="text-xs text-slate-200 leading-snug">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Oferta y variantes obligatorias al pasar a Ganado
                </span>
                <span className="block text-[11px] text-slate-400 mt-0.5">
                  Garantiza que ningún asesor cierre ventas sin elegir oferta ni descontar stock real.
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* 4. Flujo de Entregas (Contraentrega / Envíos) y Disparo de Meta CAPI Purchase */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-3">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoDeliverOnWon}
              onChange={(e) => setAutoDeliverOnWon(e.target.checked)}
              className="mt-0.5 rounded border-slate-700 bg-slate-900 text-indigo-500"
            />
            <span className="text-xs text-slate-200 leading-snug">
              <strong>Marcar como Entregado automáticamente al pasar a Ganado</strong>
              <span className="block text-[11px] text-slate-400 mt-0.5">
                Déjalo activo para servicios, digitales o pago 100% adelantado. Desactívalo si manejas envíos físicos / contraentrega para confirmar entrega o devolución en 1 clic.
              </span>
            </span>
          </label>

          {!autoDeliverOnWon && (
            <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
              <span className="block text-[11px] font-semibold text-emerald-300">
                Momento de envío del evento Meta CAPI «Purchase»
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(
                  [
                    {
                      id: 'on_delivered',
                      label: 'Solo al confirmar Entregado (recomendado COD)',
                      desc: 'Evita entrenar el algoritmo de Meta con pedidos que luego rechazan la contraentrega.',
                    },
                    {
                      id: 'on_won',
                      label: 'Inmediatamente al cerrar Ganado',
                      desc: 'Envía el Purchase en cuanto el asesor cierra el pedido en el chat o embudo.',
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setCapiTrigger(opt.id)}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      capiTrigger === opt.id
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-slate-100'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <p className="text-[11px] font-semibold">{opt.label}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                      {opt.desc}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Gasto manual opcional solo cuando EntonGrowth NO está activo */}
        {!growthActive && (
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5">
            <label
              htmlFor="manual-ad-spend"
              className="block text-xs font-semibold text-slate-200"
            >
              Inversión en publicidad estimada del periodo ({currency}) — opcional sin EntonGrowth
            </label>
            <input
              id="manual-ad-spend"
              type="number"
              step="0.01"
              min={0}
              value={manualSpend}
              onChange={(e) => setManualSpend(e.target.value)}
              placeholder="0.00 (déjalo en 0 para ver solo margen operativo + CPA máximo)"
              className="w-full sm:w-64 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
            />
            <p className="text-[11px] text-slate-400">
              Cuando actives <strong>EntonGrowth</strong>, el gasto y el cruce anuncio → oferta vendida se calcularán automáticamente desde Meta Ads.
            </p>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            {saveMutation.isPending ? 'Guardando...' : 'Guardar configuración'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
