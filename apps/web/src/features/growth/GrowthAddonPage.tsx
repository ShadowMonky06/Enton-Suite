import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Coins,
  DollarSign,
  Layers,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Wifi,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { isGrowthStandaloneTenant } from '../../lib/modules';
import { GrowthCreativeItem } from '../../types/api';
import { ProfitabilityAddonPage } from '../profitability/ProfitabilityAddonPage';
import { GrowthExternalSalesCard } from './GrowthExternalSalesCard';
import { GrowthSettingsContent } from './GrowthSettingsContent';

type GrowthSection =
  | 'overview'
  | 'capi'
  | 'creatives'
  | 'profitability'
  | 'recommendations'
  | 'settings';

function fmtCurrency(amount: number, currency = 'USD'): string {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

const CREATIVE_TAG_META: Record<
  GrowthCreativeItem['tag'],
  { label: string; variant: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate' }
> = {
  scale: { label: 'Escalar', variant: 'indigo' },
  winner: { label: 'Ganador', variant: 'emerald' },
  fatigue: { label: 'Fatiga', variant: 'amber' },
  pause: { label: 'Pausar', variant: 'rose' },
  testing: { label: 'En prueba', variant: 'slate' },
};

/**
 * Extensión Oficial EntonGrowth (100% nativa dentro de Enton Suite).
 * Cada sección se navega directamente desde el menú desplegable amigable en la barra lateral.
 */
export const GrowthAddonPage: React.FC = () => {
  const { section: rawSection } = useParams<{ section?: string }>();
  const section: GrowthSection =
    rawSection === 'capi' ||
    rawSection === 'creatives' ||
    rawSection === 'profitability' ||
    rawSection === 'recommendations' ||
    rawSection === 'settings'
      ? rawSection
      : 'overview';

  const qc = useQueryClient();
  const { user, activeTenant } = useAuth();
  const { toast } = useToast();
  const currency = activeTenant?.currency || 'PEN';
  const isGrowthStandalone = isGrowthStandaloneTenant(activeTenant);
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [channel, setChannel] = useState('ALL');
  const [recFilter, setRecFilter] = useState<
    'all' | 'pending' | 'applied' | 'dismissed'
  >('all');

  const { data: overviewData, isLoading: overviewLoading } = useQuery({
    queryKey: ['growth-overview', channel],
    queryFn: () => apiClient.getGrowthOverview(channel),
    enabled: canManage && (section === 'overview' || section === 'profitability'),
  });

  const { data: capiData, isLoading: capiLoading } = useQuery({
    queryKey: ['growth-capi'],
    queryFn: apiClient.getGrowthCapi,
    enabled: canManage && section === 'capi',
  });

  const { data: creativesData, isLoading: creativesLoading } = useQuery({
    queryKey: ['growth-creatives', channel],
    queryFn: () => apiClient.getGrowthCreatives(channel),
    enabled: canManage && section === 'creatives',
  });

  const { data: metaConfigData } = useQuery({
    queryKey: ['growth-meta-config'],
    queryFn: apiClient.getGrowthMetaConfig,
    enabled: canManage && section === 'creatives',
  });

  const retryCapiMutation = useMutation({
    mutationFn: (id: string) => apiClient.retryGrowthCapiEvent(id),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['growth-capi'] });
      qc.invalidateQueries({ queryKey: ['growth-meta-config'] });
      toast({
        title: 'Evento enviado a Meta CAPI',
        description: res.fbtrace_id
          ? `fbtrace_id: ${res.fbtrace_id}`
          : 'Aceptado por Meta Events Manager.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      qc.invalidateQueries({ queryKey: ['growth-capi'] });
      toast({
        title: 'Meta rechazó el reenvío CAPI',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const syncAdsMutation = useMutation({
    mutationFn: () => apiClient.syncGrowthMetaAds('last_30d'),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['growth-creatives'] });
      qc.invalidateQueries({ queryKey: ['growth-overview'] });
      qc.invalidateQueries({ queryKey: ['growth-recommendations'] });
      qc.invalidateQueries({ queryKey: ['growth-recommendations-count'] });
      qc.invalidateQueries({ queryKey: ['growth-meta-config'] });
      toast({
        title: `${res.synced_ads} anuncio(s) sincronizados desde Meta Ads`,
        description: `Gasto: ${fmtCurrency(res.total_spend, currency)} · ${res.total_purchases} compras.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Error sincronizando Meta Ads',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const { data: recsData, isLoading: recsLoading } = useQuery({
    queryKey: ['growth-recommendations'],
    queryFn: apiClient.getGrowthRecommendations,
    enabled: canManage && (section === 'recommendations' || section === 'overview'),
  });

  const recMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: 'applied' | 'dismissed' | 'pending';
    }) => apiClient.patchGrowthRecommendation(id, status),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['growth-recommendations'] });
      qc.invalidateQueries({ queryKey: ['growth-recommendations-count'] });
      toast({
        title:
          vars.status === 'applied'
            ? 'Acción aplicada'
            : vars.status === 'pending'
              ? 'Acción reabierta'
              : 'Recomendación descartada',
        variant: vars.status === 'applied' ? 'success' : 'info',
      });
    },
  });

  const refreshRecsMutation = useMutation({
    mutationFn: apiClient.refreshGrowthRecommendations,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['growth-recommendations'] });
      qc.invalidateQueries({ queryKey: ['growth-recommendations-count'] });
      const totalDetected =
        res.p1_cpa_alerts +
        res.p2_return_alerts +
        res.p3_stock_alerts +
        res.p4_scale_alerts;
      toast({
        title:
          res.generated_count > 0
            ? `${res.generated_count} nueva(s) alerta(s) generadas con datos reales`
            : totalDetected > 0
              ? `Alertas actualizadas (${totalDetected} activas verificadas)`
              : 'Análisis completado sin alertas críticas',
        description: `P1 CPA: ${res.p1_cpa_alerts} · P2 Devoluciones: ${res.p2_return_alerts} · P3 Stock: ${res.p3_stock_alerts} · P4 Escala: ${res.p4_scale_alerts}`,
        variant: res.generated_count > 0 ? 'success' : 'info',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo ejecutar el análisis',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const creativeMutation = useMutation({
    mutationFn: ({
      id,
      tag,
    }: {
      id: string;
      tag: GrowthCreativeItem['tag'];
    }) => apiClient.patchGrowthCreative(id, { tag }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['growth-creatives'] });
      toast({ title: 'Etiqueta de anuncio actualizada' });
    },
  });

  if (!canManage) {
    return (
      <EmptyState
        icon={<ShieldCheck className="h-6 w-6 text-indigo-400" />}
        title="Acceso reservado a dirección y administradores"
        description="EntonGrowth concentra datos financieros, pauta publicitaria y márgenes confidenciales. Puedes consultar tus metas y comisiones desde Reportes → Mis Comisiones."
      />
    );
  }

  // ============================================================================
  // SECCIÓN 1: RESUMEN Y METAS DEL MES (Paridad 03_mod1_resumen_metas_dark.png)
  // ============================================================================
  if (section === 'overview') {
    const summary = overviewData?.summary;
    const goal = overviewData?.goal;
    const topRecs = (recsData?.recommendations ?? [])
      .filter((r) => r.status === 'pending')
      .slice(0, 3);

    const progressBars =
      summary && goal
        ? [
            {
              label: 'Ventas vs. Meta del mes',
              current: fmtCurrency(summary.total_revenue, currency),
              target: fmtCurrency(goal.revenue_target, currency),
              pct:
                goal.revenue_target > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (summary.total_revenue / goal.revenue_target) * 100
                      )
                    )
                  : 0,
              color: 'bg-emerald-500',
            },
            {
              label: 'Ganancia Neta vs. Meta',
              current: fmtCurrency(summary.total_net_profit, currency),
              target: fmtCurrency(goal.net_profit_target, currency),
              pct:
                goal.net_profit_target > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (summary.total_net_profit / goal.net_profit_target) * 100
                      )
                    )
                  : 0,
              color: 'bg-emerald-500',
            },
            {
              label: 'Retorno por Publicidad (ROAS) vs. Objetivo',
              current: `${summary.roas}x`,
              target: `${goal.roas_target}x`,
              pct:
                goal.roas_target > 0
                  ? Math.min(
                      100,
                      Math.round((summary.roas / goal.roas_target) * 100)
                    )
                  : 0,
              color:
                summary.roas >= goal.roas_target
                  ? 'bg-emerald-500'
                  : 'bg-amber-500',
            },
            {
              label: 'Calidad de Medición (EMQ) vs. Mínimo',
              current: `${summary.avg_emq} / 10`,
              target: `${goal.min_emq_target} / 10`,
              pct:
                goal.min_emq_target > 0
                  ? Math.min(
                      100,
                      Math.round((summary.avg_emq / 10) * 100)
                    )
                  : 0,
              color:
                summary.avg_emq >= goal.min_emq_target
                  ? 'bg-emerald-500'
                  : 'bg-rose-500',
            },
          ]
        : [];

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
                Enton<span className="text-indigo-400">Growth</span> · Resumen y Metas del Mes
              </h1>
              <StatusBadge
                label={
                  isGrowthStandalone
                    ? 'Producto Independiente'
                    : 'Extensión Nativa'
                }
                variant="indigo"
                dot
              />
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Cómo van tus ventas, inversión publicitaria y ganancias reales frente a tus objetivos.
            </p>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {isGrowthStandalone && (
              <Link
                to="/settings/growth"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 border border-slate-800 hover:border-indigo-500/45 text-indigo-300 transition-colors"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Conectar Meta / Tienda
              </Link>
            )}
            {['ALL', 'META', 'GOOGLE', 'TIKTOK', 'WEB'].map((ch) => (
              <button
                key={ch}
                type="button"
                aria-pressed={channel === ch}
                onClick={() => setChannel(ch)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  channel === ch
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
                }`}
              >
                {ch === 'ALL' ? 'Todos' : ch}
              </button>
            ))}
          </div>
        </div>

        {overviewLoading || !summary ? (
          <div className="space-y-4">
            <KpiGridSkeleton count={4} />
            <PanelSkeleton rows={4} />
          </div>
        ) : (
          <>
            {/* Checklist inicial guiado de EntonGrowth (4 pasos) */}
            {overviewData?.growth_onboarding &&
              overviewData.growth_onboarding.pct < 100 && (
                <section className="surface-card rounded-2xl border border-indigo-500/30 bg-slate-900/85 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-xs sm:text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-indigo-400" />
                        Puesta en marcha de EntonGrowth (
                        {overviewData.growth_onboarding.completed}/
                        {overviewData.growth_onboarding.total})
                      </h2>
                      <p className="text-[11px] text-slate-400">
                        Completa estos pasos para ver tu ROAS, EMQ y utilidad neta real en piloto automático.
                      </p>
                    </div>
                    <span className="text-xs font-bold tabular-nums text-indigo-300">
                      {overviewData.growth_onboarding.pct}%
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {overviewData.growth_onboarding.steps.map((st) => (
                      <Link
                        key={st.id}
                        to={st.route}
                        className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 transition-colors ${
                          st.done
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-slate-950/75 border-slate-800 hover:border-indigo-500/45 text-slate-200'
                        }`}
                      >
                        <CheckCircle2
                          className={`h-4 w-4 shrink-0 ${
                            st.done ? 'text-emerald-400' : 'text-slate-600'
                          }`}
                        />
                        <span className="leading-snug">{st.label}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <KpiCard
                label="Ventas Totales"
                value={fmtCurrency(summary.total_revenue, currency)}
                sublabel={`${summary.total_units.toLocaleString('es-PE')} pedidos`}
                icon={<DollarSign className="h-4 w-4" />}
              />
              <KpiCard
                label="Inversión Publicidad"
                value={fmtCurrency(summary.total_spend, currency)}
                sublabel={`CPA: ${fmtCurrency(summary.avg_cpa ?? 0, currency)}`}
                accent="amber"
              />
              <KpiCard
                label="Ganancia Neta Real"
                value={fmtCurrency(summary.total_net_profit, currency)}
                valueClassName="text-emerald-400"
                deltaLabel={`Margen ${summary.net_margin_pct}%`}
                deltaPositive={summary.net_margin_pct >= 20}
                accent="emerald"
                icon={<TrendingUp className="h-4 w-4" />}
              />
              <KpiCard
                label="Retorno (ROAS)"
                value={summary.roas > 0 ? `${summary.roas}x` : '—'}
                valueClassName="text-indigo-300"
                sublabel={
                  goal ? `Meta: ${goal.roas_target}x` : 'Sin meta fijada'
                }
                accent="indigo"
              />
              <KpiCard
                label="Calidad Medición (EMQ)"
                value={
                  summary.avg_emq > 0 ? `${summary.avg_emq}/10` : '—'
                }
                deltaLabel={summary.avg_emq >= 7.5 ? 'Confiable' : 'Revisar'}
                deltaPositive={summary.avg_emq >= 7.5}
                accent={summary.avg_emq >= 7.5 ? 'emerald' : 'rose'}
              />
              <KpiCard
                label="POAS (Utilidad / Ad)"
                value={summary.poas > 0 ? `${summary.poas}x` : '—'}
                valueClassName="text-sky-300"
                sublabel={`${summary.capi_events_count} eventos CAPI`}
                accent="sky"
              />
            </div>

            {/* Avance vs Metas */}
            {progressBars.length > 0 && (
              <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                    <Target className="h-4 w-4 text-indigo-400" />
                    Avance vs. Metas ({goal?.period_label})
                  </h2>
                  <Link
                    to="/growth/settings"
                    className="text-xs text-indigo-400 hover:underline font-medium"
                  >
                    Editar metas →
                  </Link>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
                  {progressBars.map((b) => (
                    <div key={b.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="text-slate-300 font-medium">
                          {b.label}
                        </span>
                        <span className="tabular-nums text-slate-400">
                          <strong className="text-slate-100">
                            {b.current}
                          </strong>{' '}
                          / {b.target}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${b.color}`}
                          style={{ width: `${Math.max(b.pct, 4)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 3 Prioridades urgentes del día */}
            <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                  Prioridades Urgentes para Hoy ({topRecs.length})
                </h2>
                <Link
                  to="/growth/recommendations"
                  className="text-xs text-indigo-400 hover:underline font-medium"
                >
                  Ver todas las acciones sugeridas →
                </Link>
              </div>
              {topRecs.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  Sin alertas urgentes pendientes hoy.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {topRecs.map((rec) => (
                    <div
                      key={rec.id}
                      className={`p-4 rounded-xl bg-slate-950/75 border flex flex-col justify-between gap-3 ${
                        rec.priority_tier === 1
                          ? 'border-rose-500/35'
                          : rec.priority_tier === 2
                            ? 'border-amber-500/35'
                            : 'border-indigo-500/30'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge
                            label={`Prioridad ${rec.priority_tier}`}
                            variant={
                              rec.priority_tier === 1
                                ? 'rose'
                                : rec.priority_tier === 2
                                  ? 'amber'
                                  : 'indigo'
                            }
                          />
                          <span className="text-[11px] text-slate-400">
                            {rec.channel}
                          </span>
                        </div>
                        <h3 className="text-xs font-semibold text-slate-100 leading-snug">
                          {rec.title}
                        </h3>
                        <p className="text-[11px] text-slate-400 line-clamp-3">
                          {rec.summary}
                        </p>
                      </div>
                      <Link
                        to="/growth/recommendations"
                        className="text-[11px] font-semibold text-indigo-400 hover:underline inline-flex items-center justify-between pt-2 border-t border-slate-800/80"
                      >
                        <span>{rec.entity_ref || 'Ver acción'}</span>
                        <span>Revisar →</span>
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  }

  // ============================================================================
  // SECCIÓN 2: VISITAS Y MEDICIÓN (CAPI & EMQ)
  // ============================================================================
  if (section === 'capi') {
    const metaCapiConnected = Boolean(capiData?.meta_capi?.connected);
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight flex items-center gap-2">
              <Activity className="h-5 w-5 text-indigo-400" />
              Enton<span className="text-indigo-400">Growth</span> · Visitas y Medición CAPI
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Atribución Click-to-WhatsApp (<code className="text-emerald-300">ctwa_clid</code> · Business Messaging) y compras enviadas en vivo a Meta Conversions API ({capiData?.meta_capi?.meta_api_version || 'v27.0'}).
            </p>
          </div>

          <Link
            to="/settings/growth"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors self-start ${
              metaCapiConnected
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
                : 'bg-slate-900 border-indigo-500/40 text-indigo-300 hover:bg-indigo-500/10'
            }`}
          >
            {metaCapiConnected ? (
              <>
                <Wifi className="h-3.5 w-3.5" />
                Meta CAPI en vivo · Pixel {capiData?.meta_capi?.pixel_id}
              </>
            ) : (
              <>
                <Settings2 className="h-3.5 w-3.5" />
                Configurar Meta CAPI
              </>
            )}
          </Link>
        </div>

        {capiLoading || !capiData ? (
          <div className="space-y-4">
            <KpiGridSkeleton count={4} />
            <PanelSkeleton rows={5} />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiCard
                label="Ventas Atribuidas WhatsApp"
                value={capiData.summary.ctwa_attributed_count ?? 0}
                valueClassName="text-emerald-400"
                accent="emerald"
                sublabel={
                  (capiData.summary.ctwa_purchase_value ?? 0) > 0
                    ? `${fmtCurrency(capiData.summary.ctwa_purchase_value ?? 0, currency)} vía Business Messaging`
                    : 'Con ctwa_clid capturado en 1er chat'
                }
              />
              <KpiCard
                label="Eventos CAPI"
                value={capiData.summary.total_events}
                sublabel={`${capiData.summary.sent_to_meta_count ?? 0} enviados a Meta · ${
                  capiData.summary.failed_meta_count ?? 0
                } con error`}
              />
              <KpiCard
                label="Deduplicados"
                value={capiData.summary.deduplicated_count}
                valueClassName="text-sky-300"
                accent="sky"
                sublabel="Con event_id único"
              />
              <KpiCard
                label="Valor Purchase Total"
                value={fmtCurrency(capiData.summary.purchase_value, currency)}
                valueClassName="text-emerald-300"
                accent="emerald"
              />
            </div>

            <div className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800">
                <h2 className="text-sm font-semibold text-slate-100">
                  Eventos Recientes Registrados ({capiData.recent_events.length})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="px-4 py-2.5">Evento</th>
                      <th className="px-3 py-2.5">Atribución / Anuncio</th>
                      <th className="px-3 py-2.5">Canal</th>
                      <th className="px-3 py-2.5">Entrega Meta</th>
                      <th className="px-3 py-2.5 text-right">Valor</th>
                      <th className="px-4 py-2.5 text-right">Fecha</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {capiData.recent_events.map((ev) => {
                      const delivery = ev.meta_delivery_status ?? 'local_only';
                      const isCtwa = ev.action_source === 'business_messaging';
                      const isWebsite = ev.action_source === 'website';
                      return (
                        <tr key={ev.id} className="hover:bg-slate-800/30">
                          <td className="px-4 py-3 font-semibold text-slate-100">
                            {ev.event_name}{' '}
                            <span className="text-[10px] font-normal text-slate-500">
                              ({ev.event_id})
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <div className="space-y-1">
                              <StatusBadge
                                label={
                                  isCtwa
                                    ? 'WhatsApp Business Messaging'
                                    : isWebsite
                                      ? 'Web (website)'
                                      : 'Chat WhatsApp (chat)'
                                }
                                variant={
                                  isCtwa
                                    ? 'emerald'
                                    : isWebsite
                                      ? 'indigo'
                                      : 'sky'
                                }
                              />
                              {(ev.ctwa_ad_name || ev.ctwa_ad_id) && (
                                <p className="text-[11px] text-indigo-300 truncate max-w-[240px]">
                                  Anuncio: {ev.ctwa_ad_name || ev.ctwa_ad_id}
                                </p>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <StatusBadge label={ev.channel} variant="slate" />
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              {delivery === 'sent' ? (
                                <span
                                  title={
                                    ev.meta_fbtrace_id
                                      ? `fbtrace_id: ${ev.meta_fbtrace_id}`
                                      : 'Aceptado por Meta CAPI'
                                  }
                                >
                                  <StatusBadge
                                    label="Enviado a Meta"
                                    variant="emerald"
                                  />
                                </span>
                              ) : delivery === 'failed' ? (
                                <>
                                  <span
                                    title={ev.meta_error || 'Error en envío a Meta'}
                                  >
                                    <StatusBadge
                                      label="Error Meta"
                                      variant="rose"
                                    />
                                  </span>
                                  {canManage && (
                                    <button
                                      type="button"
                                      disabled={retryCapiMutation.isPending}
                                      onClick={() =>
                                        retryCapiMutation.mutate(ev.id)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-[10px] font-semibold text-rose-200 border border-rose-500/30"
                                    >
                                      <RotateCcw className="h-2.5 w-2.5" />
                                      Reintentar
                                    </button>
                                  )}
                                </>
                              ) : (
                                <>
                                  <StatusBadge label="Solo local" variant="slate" />
                                  {canManage && metaCapiConnected && (
                                    <button
                                      type="button"
                                      disabled={retryCapiMutation.isPending}
                                      onClick={() =>
                                        retryCapiMutation.mutate(ev.id)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/25 text-[10px] font-semibold text-indigo-300 border border-indigo-500/30"
                                    >
                                      <Send className="h-2.5 w-2.5" />
                                      Enviar a Meta
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums font-semibold text-emerald-400">
                            {fmtCurrency(ev.value, currency)}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-400 tabular-nums">
                            {String(ev.event_time).slice(0, 16)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // ============================================================================
  // SECCIÓN 3: ANUNCIOS Y VIDEOS (CREATIVOS)
  // ============================================================================
  if (section === 'creatives') {
    const creatives = creativesData?.creatives ?? [];
    const adsReady = Boolean(
      metaConfigData?.config.ad_account_id && metaConfigData?.config.has_ads_token
    );
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight flex items-center gap-2">
              <Layers className="h-5 w-5 text-indigo-400" />
              Enton<span className="text-indigo-400">Growth</span> · Anuncios y Videos
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Identifica qué creativos escalar, cuáles tienen fatiga y sincroniza gasto real desde Meta Ads.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {adsReady && canManage ? (
              <button
                type="button"
                disabled={syncAdsMutation.isPending}
                onClick={() => syncAdsMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    syncAdsMutation.isPending ? 'animate-spin' : ''
                  }`}
                />
                {syncAdsMutation.isPending
                  ? 'Sincronizando...'
                  : 'Sincronizar Meta Ads'}
              </button>
            ) : (
              <Link
                to="/settings/growth"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-emerald-500/35 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Conectar Meta Ads
              </Link>
            )}
            <div className="flex items-center gap-1.5 flex-wrap">
              {['ALL', 'META', 'TIKTOK', 'GOOGLE'].map((ch) => (
                <button
                  key={ch}
                  type="button"
                  aria-pressed={channel === ch}
                  onClick={() => setChannel(ch)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                    channel === ch
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {ch === 'ALL' ? 'Todos' : ch}
                </button>
              ))}
            </div>
          </div>
        </div>

        {creativesLoading ? (
          <PanelSkeleton rows={4} />
        ) : creatives.length === 0 ? (
          <EmptyState
            icon={<Layers className="h-5 w-5" />}
            title="Sin anuncios sincronizados aún"
            description="Tus campañas y videos aparecerán aquí agrupados por ganadoras, fatiga y pruebas."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
            {creatives.map((ad) => {
              const tagMeta = CREATIVE_TAG_META[ad.tag];
              return (
                <article
                  key={ad.id}
                  className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge label={ad.channel} variant="slate" />
                        <StatusBadge
                          label={tagMeta.label}
                          variant={tagMeta.variant}
                        />
                      </div>
                      <h3 className="text-sm font-semibold text-slate-100 mt-2 truncate">
                        {ad.ad_name}
                      </h3>
                      <p className="text-[11px] text-slate-400 truncate">
                        {ad.campaign_name} · {ad.creative_format}
                      </p>
                    </div>
                    <select
                      aria-label={`Etiqueta de ${ad.ad_name}`}
                      value={ad.tag}
                      onChange={(e) =>
                        creativeMutation.mutate({
                          id: ad.id,
                          tag: e.target.value as GrowthCreativeItem['tag'],
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
                    >
                      <option value="scale">Escalar</option>
                      <option value="winner">Ganador</option>
                      <option value="testing">En prueba</option>
                      <option value="fatigue">Fatiga</option>
                      <option value="pause">Pausar</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <p className="text-[10px] text-slate-400">Inversión</p>
                      <p className="text-xs font-semibold tabular-nums text-slate-100 mt-0.5">
                        {fmtCurrency(ad.spend, currency)}
                      </p>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <p className="text-[10px] text-slate-400">ROAS</p>
                      <p className="text-xs font-bold tabular-nums text-emerald-400 mt-0.5">
                        {ad.roas}x
                      </p>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <p className="text-[10px] text-slate-400">CPA</p>
                      <p className="text-xs font-semibold tabular-nums text-slate-100 mt-0.5">
                        {fmtCurrency(ad.cpa, currency)}
                      </p>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <p className="text-[10px] text-slate-400">
                        {ad.hook_rate_pct > 0 ? 'Hook 3s' : 'CTR'}
                      </p>
                      <p className="text-xs font-semibold tabular-nums text-indigo-300 mt-0.5">
                        {ad.hook_rate_pct > 0
                          ? `${ad.hook_rate_pct}%`
                          : `${ad.ctr_pct}%`}
                      </p>
                    </div>
                  </div>

                  {ad.notes && (
                    <p className="text-xs text-slate-300 bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2">
                      {ad.notes}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // SECCIÓN 4: GANANCIAS POR PRODUCTO + COHORTES LTA
  // ============================================================================
  if (section === 'profitability') {
    const cohorts = overviewData?.cohorts ?? [];
    return (
      <div className="space-y-6">
        <ProfitabilityAddonPage embeddedInGrowth />

        <GrowthExternalSalesCard canManage={canManage} currency={currency} />

        {/* Cohortes LTA (paridad 07_mod4_ganancias_producto_lta.png) */}
        <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-100">
                Valor Acumulado por Cliente — Cohortes LTA (30, 60, 90 y 180 días)
              </h2>
              {overviewData?.cohorts_source === 'crm-live' && (
                <StatusBadge
                  label="Calculado desde ventas reales del CRM"
                  variant="emerald"
                />
              )}
            </div>
            <span className="text-[11px] text-slate-400">
              {cohorts.length} cohorte(s)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">Mes</th>
                  <th className="px-3 py-2.5">Canal</th>
                  <th className="px-3 py-2.5 text-right">Clientes</th>
                  <th className="px-3 py-2.5 text-right">CPA</th>
                  <th className="px-3 py-2.5 text-right">30d</th>
                  <th className="px-3 py-2.5 text-right">60d</th>
                  <th className="px-3 py-2.5 text-right">90d</th>
                  <th className="px-3 py-2.5 text-right">180d</th>
                  <th className="px-4 py-2.5 text-right">Retorno 90d</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {cohorts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-6 text-center text-slate-500"
                    >
                      Aún no hay cohortes LTA calculadas.
                    </td>
                  </tr>
                ) : (
                  cohorts.map((coh) => (
                    <tr key={coh.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-100">
                        {coh.cohort_month}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge label={coh.channel} variant="slate" />
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                        {coh.customers_acquired}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-300">
                        {fmtCurrency(coh.avg_cpa, currency)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                        {fmtCurrency(coh.lta_30d, currency)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                        {fmtCurrency(coh.lta_60d, currency)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums font-semibold text-indigo-300">
                        {fmtCurrency(coh.lta_90d, currency)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-emerald-400">
                        {coh.lta_180d > 0
                          ? fmtCurrency(coh.lta_180d, currency)
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <StatusBadge
                          label={
                            coh.lta90_to_cpa_ratio > 0
                              ? `${coh.lta90_to_cpa_ratio}x`
                              : '—'
                          }
                          variant={
                            coh.lta90_to_cpa_ratio >= 4 ? 'emerald' : 'amber'
                          }
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  // ============================================================================
  // SECCIÓN 5: ACCIONES SUGERIDAS (PLAN DE MEJORA PRIORIZADO P1 -> P4)
  // ============================================================================
  if (section === 'recommendations') {
    const allRecs = recsData?.recommendations ?? [];
    const filtered = allRecs.filter((r) =>
      recFilter === 'all' ? true : r.status === recFilter
    );
    const countOf = (st: 'pending' | 'applied' | 'dismissed') =>
      allRecs.filter((r) => r.status === st).length;

    return (
      <div className="space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-indigo-400" />
              Acciones Sugeridas (Plan de Mejora Priorizado)
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Orden recomendado: <strong>1° Revisar Datos → 2° Página y Pago → 3° Ganancia y Anuncios → 4° Crecimiento y Recompra.</strong>
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap self-start">
            {canManage && (
              <button
                type="button"
                disabled={refreshRecsMutation.isPending}
                onClick={() => refreshRecsMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    refreshRecsMutation.isPending ? 'animate-spin' : ''
                  }`}
                />
                {refreshRecsMutation.isPending
                  ? 'Analizando...'
                  : 'Analizar con datos reales'}
              </button>
            )}

            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                { id: 'all', label: `Todas (${allRecs.length})` },
                { id: 'pending', label: `Pendientes (${countOf('pending')})` },
                { id: 'applied', label: `Aplicadas (${countOf('applied')})` },
                {
                  id: 'dismissed',
                  label: `Descartadas (${countOf('dismissed')})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={recFilter === f.id}
                onClick={() => setRecFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                  recFilter === f.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
            </div>
          </div>
        </div>

        {recsLoading ? (
          <PanelSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Lightbulb className="h-5 w-5" />}
            title="Sin acciones en este filtro"
            description="Tus indicadores comerciales y publicitarios están al día."
          />
        ) : (
          <div className="space-y-3">
            {filtered.map((rec) => {
              const cardBorder =
                rec.priority_tier === 1
                  ? 'border-rose-500/35'
                  : rec.priority_tier === 2
                    ? 'border-amber-500/35'
                    : rec.priority_tier === 3
                      ? 'border-indigo-500/30'
                      : 'border-emerald-500/30';
              const badgeVariant =
                rec.priority_tier === 1
                  ? 'rose'
                  : rec.priority_tier === 2
                    ? 'amber'
                    : rec.priority_tier === 3
                      ? 'indigo'
                      : 'emerald';

              return (
                <article
                  key={rec.id}
                  className={`surface-card p-4 sm:p-5 rounded-xl border ${cardBorder} bg-slate-900/85 flex flex-col md:flex-row md:items-center justify-between gap-4`}
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusBadge
                        label={`Prioridad ${rec.priority_tier} · ${rec.tier_label}`}
                        variant={badgeVariant}
                      />
                      <StatusBadge label={rec.channel} variant="slate" />
                      <StatusBadge
                        label={
                          rec.status === 'pending'
                            ? 'Pendiente'
                            : rec.status === 'applied'
                              ? 'Aplicada'
                              : 'Descartada'
                        }
                        variant={
                          rec.status === 'applied'
                            ? 'emerald'
                            : rec.status === 'pending'
                              ? 'amber'
                              : 'slate'
                        }
                      />
                      {rec.is_blocked && (
                        <StatusBadge
                          label="Pausada por prioridad mayor"
                          variant="rose"
                          icon={<ShieldAlert className="h-3 w-3" />}
                        />
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      {rec.title}
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {rec.summary}
                    </p>
                    <div className="rounded-lg bg-slate-950/75 border border-slate-800 px-3 py-2 text-xs text-indigo-300 flex items-center gap-2">
                      <Sparkles
                        className="h-3.5 w-3.5 shrink-0 text-indigo-400"
                        aria-hidden="true"
                      />
                      <span>
                        <strong className="text-slate-200">
                          Acción sugerida:
                        </strong>{' '}
                        {rec.recommended_action}
                      </span>
                    </div>
                  </div>

                  <div className="flex sm:flex-col gap-2 shrink-0 sm:min-w-[140px]">
                    {rec.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          disabled={recMutation.isPending || rec.is_blocked}
                          onClick={() =>
                            recMutation.mutate({ id: rec.id, status: 'applied' })
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-xs font-semibold text-white transition-colors"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Aplicar acción
                        </button>
                        <button
                          type="button"
                          disabled={recMutation.isPending}
                          onClick={() =>
                            recMutation.mutate({
                              id: rec.id,
                              status: 'dismissed',
                            })
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-xs text-slate-300 transition-colors"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Descartar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={recMutation.isPending}
                        onClick={() =>
                          recMutation.mutate({ id: rec.id, status: 'pending' })
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 hover:border-indigo-500/40 text-xs text-slate-300 transition-colors"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reabrir
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // SECCIÓN 6: COMISIONES Y METAS
  // ============================================================================
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight flex items-center gap-2">
          <Coins className="h-5 w-5 text-amber-400" />
          Enton<span className="text-indigo-400">Growth</span> · Comisiones y Metas
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Define tus metas mensuales y tarifas versionadas de pasarelas o canales sin alterar el histórico pasado.
        </p>
      </div>

      <GrowthSettingsContent canManage={canManage} currency={currency} />
    </div>
  );
};
