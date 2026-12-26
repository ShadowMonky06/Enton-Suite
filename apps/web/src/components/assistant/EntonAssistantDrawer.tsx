import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bot,
  Calculator,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { StatusBadge } from '../ui/StatusBadge';
import { apiClient } from '../../lib/apiClient';
import { ContactWhatsAppButton } from '../common/ContactWhatsAppButton';
import { formatMoneyFromCents } from '../../lib/formatters';
import {
  AssistantAskResponse,
  AssistantContextResponse,
  AssistantQuickPrompt,
  TaxRegime,
} from '../../types/api';

interface ChatMessage {
  id: string;
  role: 'user' | 'enton';
  text: string;
  response?: AssistantAskResponse;
}

interface EntonAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  contextData?: AssistantContextResponse;
}

/**
 * Réplica exacta en cliente del cálculo IGV Perú + contribución unitaria
 * para que los sliders del simulador respondan a 60 FPS sin latencia de red.
 */
function simulateUnitEconomics(params: {
  grossPriceCents: number;
  cogsGrossCents: number;
  shippingCents: number;
  commissionRateRatio: number;
  commissionFixedCents: number;
  taxRegime: TaxRegime;
  igvRatePct: number;
  pricesIncludeIgv: boolean;
  costsIncludeIgv: boolean;
}) {
  const hasIgv =
    params.igvRatePct > 0 &&
    (params.taxRegime === 'RER' ||
      params.taxRegime === 'MYPE' ||
      params.taxRegime === 'GENERAL');
  const rate = hasIgv ? params.igvRatePct / 100 : 0;

  const netRevenueCents =
    hasIgv && params.pricesIncludeIgv
      ? Math.round(params.grossPriceCents / (1 + rate))
      : params.grossPriceCents;
  const igvSalesCents =
    hasIgv && params.pricesIncludeIgv
      ? params.grossPriceCents - netRevenueCents
      : Math.round(params.grossPriceCents * rate);

  const cogsNetCents =
    hasIgv && params.costsIncludeIgv
      ? Math.round(params.cogsGrossCents / (1 + rate))
      : params.cogsGrossCents;
  const igvCreditCents =
    hasIgv && params.costsIncludeIgv ? params.cogsGrossCents - cogsNetCents : 0;
  const igvNetPayableCents = Math.max(0, igvSalesCents - igvCreditCents);

  const commissionCents =
    params.commissionRateRatio > 0
      ? Math.round(params.grossPriceCents * params.commissionRateRatio)
      : params.commissionFixedCents;

  const contributionCents =
    netRevenueCents - cogsNetCents - params.shippingCents - commissionCents;
  const maxCpaCents = Math.max(0, contributionCents);

  return {
    netRevenueCents,
    igvNetPayableCents,
    cogsNetCents,
    commissionCents,
    contributionCents,
    maxCpaCents,
  };
}

export const EntonAssistantDrawer: React.FC<EntonAssistantDrawerProps> = ({
  open,
  onClose,
  contextData: externalContext,
}) => {
  const navigate = useNavigate();

  const { data: fetchedContext, isLoading } = useQuery({
    queryKey: ['assistant-context'],
    queryFn: () => apiClient.getAssistantContext(30),
    enabled: open && !externalContext,
    staleTime: 30_000,
  });

  const ctx = externalContext ?? fetchedContext;
  const canSimulate = Boolean(ctx?.can_see_financials && ctx?.simulator);
  const currency = ctx?.currency || 'PEN';

  const [activeTab, setActiveTab] = useState<'simulator' | 'chat'>('simulator');

  // Si el usuario es asesor (o no tiene Rentabilidad), forzar siempre la pestaña Chat
  useEffect(() => {
    if (ctx && !canSimulate) {
      setActiveTab('chat');
    }
  }, [ctx, canSimulate]);

  // Cerrar con Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // ============================================================================
  // ESTADO DEL SIMULADOR «¿QUÉ PASA SI...?»
  // ============================================================================
  const [selectedScope, setSelectedScope] = useState<string>('__business__');
  const [priceDeltaPct, setPriceDeltaPct] = useState<number>(0);
  const [costDeltaPct, setCostDeltaPct] = useState<number>(0);
  const [simReturnRatePct, setSimReturnRatePct] = useState<number>(0);
  const [simOrdersPerMonth, setSimOrdersPerMonth] = useState<number>(40);
  const [simCpaCents, setSimCpaCents] = useState<number>(0);
  const [targetMonthlyProfit, setTargetMonthlyProfit] = useState<string>('5000');

  // Inicializar baselines cuando cambia el contexto o la oferta elegida
  const activeBaseline = useMemo(() => {
    if (!ctx?.simulator) return null;
    const { business_baseline: biz, offers } = ctx.simulator;
    if (selectedScope !== '__business__') {
      const found = offers.find((o) => o.id === selectedScope);
      if (found) {
        return {
          label: found.name,
          hasRealSales: found.has_real_sales,
          deliveredOrders: Math.max(found.delivered_orders_30d, 30),
          realDeliveredOrders: found.delivered_orders_30d,
          returnRatePct: found.return_rate_pct,
          avgReturnLossCents: biz.avg_return_shipping_loss_cents,
          grossPriceCents: found.avg_gross_price_cents,
          cogsGrossCents: found.avg_cogs_gross_cents,
          shippingCents: found.avg_shipping_cents,
          commissionCents: found.avg_commission_cents,
          commissionRateRatio:
            (found.payment_fee_pct + found.sales_commission_pct) / 100,
          realCpaCents: biz.avg_real_cpa_cents,
        };
      }
    }
    return {
      label: 'Negocio completo (promedio real)',
      hasRealSales: biz.has_real_sales,
      deliveredOrders: Math.max(biz.delivered_orders_30d, 30),
      realDeliveredOrders: biz.delivered_orders_30d,
      returnRatePct: biz.return_rate_pct,
      avgReturnLossCents: biz.avg_return_shipping_loss_cents,
      grossPriceCents: biz.avg_gross_price_cents,
      cogsGrossCents: biz.avg_cogs_gross_cents,
      shippingCents: biz.avg_shipping_cents,
      commissionCents: biz.avg_commission_cents,
      commissionRateRatio:
        biz.avg_gross_price_cents > 0
          ? biz.avg_commission_cents / biz.avg_gross_price_cents
          : 0,
      realCpaCents: biz.avg_real_cpa_cents,
    };
  }, [ctx, selectedScope]);

  useEffect(() => {
    if (!activeBaseline) return;
    setPriceDeltaPct(0);
    setCostDeltaPct(0);
    setSimReturnRatePct(Math.round(activeBaseline.returnRatePct));
    setSimOrdersPerMonth(activeBaseline.deliveredOrders);
    setSimCpaCents(activeBaseline.realCpaCents);
  }, [activeBaseline]);

  const simulation = useMemo(() => {
    if (!ctx?.simulator || !activeBaseline) return null;
    const tax = ctx.simulator.tax_config;
    const fixedCents = ctx.simulator.fixed_expenses_month_cents;

    const baseUnit = simulateUnitEconomics({
      grossPriceCents: activeBaseline.grossPriceCents,
      cogsGrossCents: activeBaseline.cogsGrossCents,
      shippingCents: activeBaseline.shippingCents,
      commissionRateRatio: activeBaseline.commissionRateRatio,
      commissionFixedCents: activeBaseline.commissionCents,
      taxRegime: tax.tax_regime,
      igvRatePct: tax.igv_rate_pct,
      pricesIncludeIgv: tax.prices_include_igv,
      costsIncludeIgv: tax.costs_include_igv,
    });

    const simGrossCents = Math.max(
      100,
      Math.round(activeBaseline.grossPriceCents * (1 + priceDeltaPct / 100))
    );
    const simCogsCents = Math.max(
      0,
      Math.round(activeBaseline.cogsGrossCents * (1 + costDeltaPct / 100))
    );

    const simUnit = simulateUnitEconomics({
      grossPriceCents: simGrossCents,
      cogsGrossCents: simCogsCents,
      shippingCents: activeBaseline.shippingCents,
      commissionRateRatio: activeBaseline.commissionRateRatio,
      commissionFixedCents: activeBaseline.commissionCents,
      taxRegime: tax.tax_regime,
      igvRatePct: tax.igv_rate_pct,
      pricesIncludeIgv: tax.prices_include_igv,
      costsIncludeIgv: tax.costs_include_igv,
    });

    const baseOrders = activeBaseline.deliveredOrders;
    const baseRetRatio = Math.min(0.8, activeBaseline.returnRatePct / 100);
    const baseReturnedOrders =
      baseRetRatio > 0
        ? Math.round((baseOrders * baseRetRatio) / (1 - baseRetRatio))
        : 0;
    const baseReturnLoss =
      baseReturnedOrders * activeBaseline.avgReturnLossCents;
    const baseOperatingCents =
      baseOrders * (baseUnit.contributionCents - activeBaseline.realCpaCents) -
      baseReturnLoss;
    const baseCompanyNetCents = baseOperatingCents - fixedCents;

    const simRetRatio = Math.min(0.8, simReturnRatePct / 100);
    const simReturnedOrders =
      simRetRatio > 0
        ? Math.round((simOrdersPerMonth * simRetRatio) / (1 - simRetRatio))
        : 0;
    const simReturnLoss = simReturnedOrders * activeBaseline.avgReturnLossCents;
    const simOperatingCents =
      simOrdersPerMonth * (simUnit.contributionCents - simCpaCents) -
      simReturnLoss;
    const simCompanyNetCents = simOperatingCents - fixedCents;

    // Utilidad unitaria neta (incluyendo pauta y flete prorrateado por devolución)
    const unitReturnDragCents =
      simRetRatio > 0
        ? Math.round(
            (simRetRatio / (1 - simRetRatio)) * activeBaseline.avgReturnLossCents
          )
        : 0;
    const simNetPerDeliveredCents =
      simUnit.contributionCents - simCpaCents - unitReturnDragCents;

    const simBreakevenOrders =
      fixedCents > 0 && simNetPerDeliveredCents > 0
        ? Math.ceil(fixedCents / simNetPerDeliveredCents)
        : null;

    const targetCents = Math.max(
      0,
      Math.round((Number(targetMonthlyProfit) || 0) * 100)
    );
    const ordersForGoal =
      targetCents > 0 && simNetPerDeliveredCents > 0
        ? Math.ceil((fixedCents + targetCents) / simNetPerDeliveredCents)
        : null;

    return {
      simGrossCents,
      simCogsCents,
      baseUnit,
      simUnit,
      baseOperatingCents,
      simOperatingCents,
      baseCompanyNetCents,
      simCompanyNetCents,
      deltaMonthlyCents: simCompanyNetCents - baseCompanyNetCents,
      deltaMaxCpaCents: simUnit.maxCpaCents - baseUnit.maxCpaCents,
      fixedCents,
      simReturnLoss,
      simReturnedOrders,
      simBreakevenOrders,
      simNetPerDeliveredCents,
      ordersForGoal,
      targetCents,
    };
  }, [
    ctx,
    activeBaseline,
    priceDeltaPct,
    costDeltaPct,
    simReturnRatePct,
    simOrdersPerMonth,
    simCpaCents,
    targetMonthlyProfit,
  ]);

  // ============================================================================
  // ESTADO DEL CHAT «PREGÚNTALE A ENTON»
  // ============================================================================
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeTab]);

  const askMutation = useMutation({
    mutationFn: (payload: { question: string; intent?: string }) =>
      apiClient.askAssistant(payload),
    onSuccess: (res) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `enton_${Date.now()}_${Math.random()}`,
          role: 'enton',
          text: res.reply,
          response: res,
        },
      ]);
    },
    onError: (err: Error) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `enton_err_${Date.now()}`,
          role: 'enton',
          text: `Ups, no pude consultar eso ahora mismo: ${err.message}`,
        },
      ]);
    },
  });

  const handleSendPrompt = (question: string, intent?: string) => {
    const trimmed = question.trim();
    if (!trimmed || askMutation.isPending) return;
    setActiveTab('chat');
    setMessages((prev) => [
      ...prev,
      { id: `usr_${Date.now()}`, role: 'user', text: trimmed },
    ]);
    setInputText('');
    askMutation.mutate({ question: trimmed, intent });
  };

  const handleNavigateAndClose = (route: string) => {
    onClose();
    navigate(route);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Asistente Enton"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/65 backdrop-blur-[2px]"
        onClick={onClose}
      />

      {/* Drawer lateral derecho */}
      <aside className="relative z-10 w-full max-w-[490px] h-full bg-slate-950 border-l border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Cabecera con la mascota del mapache Enton */}
        <div className="px-4 py-3.5 border-b border-slate-800/90 bg-gradient-to-r from-indigo-950/60 via-slate-950 to-sky-950/40 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative h-12 w-12 rounded-2xl bg-gradient-to-br from-sky-500/20 via-indigo-500/20 to-slate-900 border border-sky-400/40 p-1 shrink-0 shadow-lg shadow-sky-500/10">
              <img
                src="/enton-mascot.png"
                alt="Enton, asistente de cuenta"
                className="h-full w-full object-contain drop-shadow"
              />
              <span
                className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-400 border-2 border-slate-950"
                title="Conectado a tus datos en vivo"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-100 truncate">
                  Enton · Asistente
                </h2>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                  <Sparkles className="h-2.5 w-2.5" />
                  {ctx?.ai_live ? 'IA En vivo' : 'En vivo'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {canSimulate
                  ? `Simulador financiero + Copiloto de ${ctx?.tenant_name || 'tu cuenta'}`
                  : `Asistente operativo de stock, entregas y clientes`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar asistente Enton"
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Selector de pestañas (Simulador solo para Owner / Agencia con Rentabilidad) */}
        {canSimulate && (
          <div className="px-4 py-2.5 border-b border-slate-800/80 bg-slate-900/50 shrink-0">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('simulator')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors ${
                  activeTab === 'simulator'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Calculator className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Simulador</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors ${
                  activeTab === 'chat'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Bot className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Pregúntale a Enton</span>
              </button>
            </div>
          </div>
        )}

        {/* ==================== CONTENIDO: SIMULADOR ==================== */}
        {activeTab === 'simulator' && canSimulate && ctx?.simulator && simulation && activeBaseline ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Selector de oferta o negocio global + reset */}
            <div className="flex items-center gap-2">
              <select
                aria-label="Seleccionar oferta o negocio a simular"
                value={selectedScope}
                onChange={(e) => setSelectedScope(e.target.value)}
                className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-medium text-slate-100"
              >
                <option value="__business__">
                  Negocio completo ({ctx.simulator.business_baseline.delivered_orders_30d} entregas/30d)
                </option>
                {ctx.simulator.offers.map((o) => (
                  <option key={o.id} value={o.id}>
                    Oferta: {o.name} ({formatMoneyFromCents(o.avg_gross_price_cents, currency)})
                  </option>
                ))}
              </select>
              <button
                type="button"
                title="Restablecer valores reales"
                onClick={() => {
                  setPriceDeltaPct(0);
                  setCostDeltaPct(0);
                  setSimReturnRatePct(Math.round(activeBaseline.returnRatePct));
                  setSimOrdersPerMonth(activeBaseline.deliveredOrders);
                  setSimCpaCents(activeBaseline.realCpaCents);
                }}
                className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-slate-900 border border-slate-800 hover:border-indigo-500/40 text-slate-400 hover:text-slate-100 shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Escenarios rápidos 1 clic */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setPriceDeltaPct(10);
                  setCostDeltaPct(0);
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-medium text-emerald-300"
              >
                Subir precio +10%
              </button>
              <button
                type="button"
                onClick={() =>
                  setSimReturnRatePct(
                    Math.max(0, Math.round(activeBaseline.returnRatePct / 2))
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-[11px] font-medium text-sky-300"
              >
                Bajar devoluciones 50%
              </button>
              <button
                type="button"
                onClick={() =>
                  setSimOrdersPerMonth(
                    Math.max(10, Math.round(activeBaseline.deliveredOrders * 1.5))
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-[11px] font-medium text-indigo-300"
              >
                Escalar volumen ×1.5
              </button>
              <button
                type="button"
                onClick={() => setCostDeltaPct(12)}
                className="px-2.5 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] font-medium text-amber-300"
              >
                Proveedor sube +12%
              </button>
            </div>

            {/* Tarjeta de Impacto Instantáneo (Actual vs Simulado) */}
            <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-indigo-500/30 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" />
                  Resultado del Escenario ({ctx.simulator.tax_config.tax_regime})
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums ${
                    simulation.deltaMonthlyCents >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {simulation.deltaMonthlyCents >= 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" />
                  )}
                  {simulation.deltaMonthlyCents >= 0 ? '+' : ''}
                  {formatMoneyFromCents(simulation.deltaMonthlyCents, currency)}/mes
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <p className="text-[10px] text-slate-400">Nuevo CPA Máximo</p>
                  <p className="text-base font-bold text-emerald-400 mt-0.5">
                    {formatMoneyFromCents(
                      simulation.simUnit.maxCpaCents,
                      currency
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Actual:{' '}
                    {formatMoneyFromCents(
                      simulation.baseUnit.maxCpaCents,
                      currency
                    )}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <p className="text-[10px] text-slate-400">
                    Utilidad Neta Empresa/mes
                  </p>
                  <p
                    className={`text-base font-bold mt-0.5 ${
                      simulation.simCompanyNetCents >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {formatMoneyFromCents(
                      simulation.simCompanyNetCents,
                      currency
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Fijos:{' '}
                    {formatMoneyFromCents(simulation.fixedCents, currency)}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <p className="text-[10px] text-slate-400">
                    Utilidad Operativa/mes
                  </p>
                  <p className="text-sm font-bold text-slate-100 mt-0.5">
                    {formatMoneyFromCents(
                      simulation.simOperatingCents,
                      currency
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Flete dev.:{' '}
                    {formatMoneyFromCents(simulation.simReturnLoss, currency)}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <p className="text-[10px] text-slate-400">
                    Punto de Equilibrio
                  </p>
                  <p className="text-sm font-bold text-indigo-300 mt-0.5">
                    {simulation.fixedCents === 0
                      ? 'Sin fijos cargados'
                      : simulation.simBreakevenOrders != null
                        ? `${simulation.simBreakevenOrders} entregas/mes`
                        : 'Margen negativo'}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Margen/entrega:{' '}
                    {formatMoneyFromCents(
                      simulation.simNetPerDeliveredCents,
                      currency
                    )}
                  </p>
                </div>
              </div>
            </div>

            {/* Sliders interactivos */}
            <div className="p-3.5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
              <p className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-400" />
                Ajusta variables en vivo
              </p>

              {/* Slider 1: Precio de venta */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-300">Precio de venta (PVP)</span>
                  <span className="font-semibold text-slate-100">
                    {formatMoneyFromCents(simulation.simGrossCents, currency)}{' '}
                    <span
                      className={
                        priceDeltaPct > 0
                          ? 'text-emerald-400'
                          : priceDeltaPct < 0
                            ? 'text-rose-400'
                            : 'text-slate-500'
                      }
                    >
                      ({priceDeltaPct > 0 ? '+' : ''}
                      {priceDeltaPct}%)
                    </span>
                  </span>
                </div>
                <input
                  type="range"
                  min={-25}
                  max={35}
                  step={1}
                  value={priceDeltaPct}
                  onChange={(e) => setPriceDeltaPct(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Slider 2: Costo proveedor / SKU */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-300">Costo producto / SKU</span>
                  <span className="font-semibold text-slate-100">
                    {formatMoneyFromCents(simulation.simCogsCents, currency)}{' '}
                    <span
                      className={
                        costDeltaPct < 0
                          ? 'text-emerald-400'
                          : costDeltaPct > 0
                            ? 'text-amber-300'
                            : 'text-slate-500'
                      }
                    >
                      ({costDeltaPct > 0 ? '+' : ''}
                      {costDeltaPct}%)
                    </span>
                  </span>
                </div>
                <input
                  type="range"
                  min={-30}
                  max={40}
                  step={1}
                  value={costDeltaPct}
                  onChange={(e) => setCostDeltaPct(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              {/* Slider 3: Tasa de devoluciones COD */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-300">Tasa de devoluciones COD</span>
                  <span
                    className={`font-semibold ${
                      simReturnRatePct <= 10
                        ? 'text-emerald-400'
                        : simReturnRatePct <= 20
                          ? 'text-amber-300'
                          : 'text-rose-400'
                    }`}
                  >
                    {simReturnRatePct}% ({simulation.simReturnedOrders} dev./mes)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  value={simReturnRatePct}
                  onChange={(e) => setSimReturnRatePct(Number(e.target.value))}
                  className="w-full accent-rose-500"
                />
              </div>

              {/* Slider 4: Volumen mensual de entregas */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-300">Entregas por mes</span>
                  <span className="font-semibold text-indigo-300">
                    {simOrdersPerMonth} entregas (~
                    {(simOrdersPerMonth / 30).toFixed(1)}/día)
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={Math.max(150, activeBaseline.deliveredOrders * 3)}
                  step={1}
                  value={simOrdersPerMonth}
                  onChange={(e) => setSimOrdersPerMonth(Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </div>

              {/* Slider 5: CPA estimado de pauta */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-300">CPA de pauta por entrega</span>
                  <span
                    className={`font-semibold ${
                      simCpaCents > simulation.simUnit.maxCpaCents
                        ? 'text-rose-400'
                        : 'text-slate-100'
                    }`}
                  >
                    {formatMoneyFromCents(simCpaCents, currency)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(
                    6000,
                    simulation.simUnit.maxCpaCents + 2000,
                    activeBaseline.realCpaCents * 2
                  )}
                  step={100}
                  value={simCpaCents}
                  onChange={(e) => setSimCpaCents(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </div>
            </div>

            {/* Calculadora inversa: Meta de Utilidad Mensual */}
            <div className="p-3.5 rounded-2xl bg-slate-900/75 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="enton-goal-profit"
                  className="text-xs font-semibold text-slate-200 flex items-center gap-1.5"
                >
                  <Target className="h-3.5 w-3.5 text-emerald-400" />
                  Meta de utilidad neta/mes ({currency})
                </label>
                <input
                  id="enton-goal-profit"
                  type="number"
                  min={0}
                  step={500}
                  value={targetMonthlyProfit}
                  onChange={(e) => setTargetMonthlyProfit(e.target.value)}
                  className="w-28 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-right font-semibold text-slate-100 tabular-nums"
                />
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {simulation.ordersForGoal != null ? (
                  <>
                    Para ganar{' '}
                    <strong className="text-emerald-400">
                      {formatMoneyFromCents(simulation.targetCents, currency)}
                    </strong>{' '}
                    libres al mes con este escenario necesitas{' '}
                    <strong className="text-indigo-300">
                      {simulation.ordersForGoal} entregas/mes
                    </strong>{' '}
                    (~{(simulation.ordersForGoal / 30).toFixed(1)} entregas/día).
                  </>
                ) : (
                  <span className="text-rose-300">
                    Con este CPA y tasa de devolución el margen por entrega no es positivo. Sube el precio o reduce el CPA/devoluciones.
                  </span>
                )}
              </p>
            </div>
          </div>
        ) : (
          /* ==================== CONTENIDO: CHAT COPILOTO ENTON ==================== */
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {/* Mensaje de bienvenida de Enton */}
              <div className="flex items-start gap-2.5">
                <img
                  src="/enton-mascot.png"
                  alt="Enton"
                  className="h-8 w-8 rounded-xl bg-slate-900 border border-slate-800 p-0.5 object-contain shrink-0 mt-0.5"
                />
                <div className="flex-1 rounded-2xl rounded-tl-sm bg-slate-900 border border-slate-800 p-3 space-y-2.5 text-xs text-slate-200">
                  <p className="leading-relaxed">
                    {ctx?.can_see_financials
                      ? `¡Hola! Soy Enton. Tengo acceso en vivo a tu CRM, inventario por variante, caja COD, punto de equilibrio y alertas de anuncios. Elige una consulta rápida o pregúntame abajo:`
                      : `¡Hola! Soy Enton, tu asistente operativo. Pregúntame por el stock de cualquier producto o SKU, pedidos por despachar, cobros COD o clientes listos para recomprar:`}
                  </p>

                  {isLoading ? (
                    <p className="text-[11px] text-slate-400">
                      Conectando con tus datos...
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {(ctx?.quick_prompts ?? []).map((qp: AssistantQuickPrompt) => (
                        <button
                          key={qp.intent}
                          type="button"
                          disabled={askMutation.isPending}
                          onClick={() =>
                            handleSendPrompt(qp.question, qp.intent)
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-indigo-600/20 border border-slate-800 hover:border-indigo-500/40 text-[11px] font-medium text-slate-200 transition-colors text-left"
                        >
                          {qp.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Historial de mensajes */}
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600 text-white px-3.5 py-2.5 text-xs leading-relaxed">
                      {msg.text}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex items-start gap-2.5">
                    <img
                      src="/enton-mascot.png"
                      alt="Enton"
                      className="h-8 w-8 rounded-xl bg-slate-900 border border-slate-800 p-0.5 object-contain shrink-0 mt-0.5"
                    />
                    <div className="flex-1 min-w-0 rounded-2xl rounded-tl-sm bg-slate-900 border border-slate-800 p-3 space-y-3 text-xs text-slate-200">
                      {msg.response?.ai_powered && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-semibold text-indigo-300">
                          <Sparkles className="h-2.5 w-2.5" />
                          Respuesta generada con IA sobre tus datos reales
                        </span>
                      )}
                      <p className="leading-relaxed whitespace-pre-line">{msg.text}</p>

                      {/* Mini KPIs */}
                      {msg.response && msg.response.metrics.length > 0 && (
                        <div className="grid grid-cols-2 gap-2">
                          {msg.response.metrics.map((m, idx) => (
                            <div
                              key={idx}
                              className="p-2 rounded-xl bg-slate-950/90 border border-slate-800 tabular-nums"
                            >
                              <p className="text-[10px] text-slate-400 truncate">
                                {m.label}
                              </p>
                              <p
                                className={`text-xs font-bold mt-0.5 truncate ${
                                  m.tone === 'emerald'
                                    ? 'text-emerald-400'
                                    : m.tone === 'rose'
                                      ? 'text-rose-400'
                                      : m.tone === 'amber'
                                        ? 'text-amber-300'
                                        : m.tone === 'indigo'
                                          ? 'text-indigo-300'
                                          : 'text-slate-100'
                                }`}
                              >
                                {m.value}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Lista de elementos con links y chat CRM 1 clic */}
                      {msg.response && msg.response.items.length > 0 && (
                        <div className="space-y-1.5">
                          {msg.response.items.map((item, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800/90 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {item.route ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleNavigateAndClose(item.route!)
                                      }
                                      className="font-semibold text-slate-100 hover:text-indigo-300 text-left truncate max-w-full"
                                    >
                                      {item.title}
                                    </button>
                                  ) : (
                                    <span className="font-semibold text-slate-100 truncate">
                                      {item.title}
                                    </span>
                                  )}
                                  {item.badge && (
                                    <StatusBadge
                                      label={item.badge}
                                      variant={item.badge_tone ?? 'slate'}
                                    />
                                  )}
                                </div>
                                {item.subtitle && (
                                  <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                                    {item.subtitle}
                                  </p>
                                )}
                              </div>

                              {(item.contact_id ||
                                item.whatsapp_phone ||
                                item.whatsapp_username ||
                                item.whatsapp_bsuid) && (
                                <ContactWhatsAppButton
                                  contactId={item.contact_id}
                                  phone={item.whatsapp_phone}
                                  whatsappUsername={item.whatsapp_username}
                                  whatsappBsuid={item.whatsapp_bsuid}
                                  draftText={item.whatsapp_text}
                                  variant="icon"
                                  onOpened={onClose}
                                  className="h-8 w-8"
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Acciones directas */}
                      {msg.response && msg.response.actions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {msg.response.actions.map((act, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => handleNavigateAndClose(act.route)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/35 text-[11px] font-semibold text-indigo-300"
                            >
                              {act.label}
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              )}

              {askMutation.isPending && (
                <div className="flex items-center gap-2 text-xs text-slate-400 pl-10">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-400 animate-pulse" />
                  Enton está consultando tus datos en vivo...
                </div>
              )}

              <div ref={chatEndRef} />
            </div>

            {/* Input inferior del chat */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendPrompt(inputText);
              }}
              className="p-3 pb-safe border-t border-slate-800 bg-slate-900/70 space-y-1.5 shrink-0"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder='Ej: "stock polo negro", "recompra", "punto de equilibrio"...'
                  className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-indigo-500/60 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  disabled={!inputText.trim() || askMutation.isPending}
                  aria-label="Enviar pregunta a Enton"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white shrink-0 transition-colors"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-1 px-0.5">
                <span>Conectado en vivo a tu CRM</span>
                <span className="text-sky-400/80">Motor IA listo para conectar</span>
              </p>
            </form>
          </div>
        )}
      </aside>
    </div>
  );
};
