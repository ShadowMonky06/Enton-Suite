import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Repeat,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { Modal } from '../../components/ui/Modal';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  formatDateTime,
  formatMoneyFromCents,
} from '../../lib/formatters';
import {
  MetaWhatsAppTemplate,
  RepurchaseAudienceContact,
} from '../../types/api';

const DAY_WINDOWS = [15, 30, 45, 60, 90] as const;

const DYNAMIC_CHIPS = [
  { token: '{{nombre}}', label: 'Nombre' },
  { token: '{{ultima_oferta}}', label: 'Última oferta' },
  { token: '{{empresa}}', label: 'Tu tienda' },
  { token: '{{dias}}', label: 'Días' },
  { token: '{{ciudad}}', label: 'Ciudad' },
] as const;

function interpolatePreview(
  tpl: string,
  sample: RepurchaseAudienceContact | undefined,
  tenantName: string
): string {
  const vars: Record<string, string> = {
    nombre: sample?.first_name || 'Valeria',
    cliente: sample?.contact_name || 'Valeria Torres',
    ultima_oferta: sample?.last_offer_name || 'Pack 3x100',
    empresa: tenantName || 'tu tienda',
    dias: String(sample?.days_since ?? 35),
    ciudad: sample?.city || 'Lima',
  };
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => {
    const key = String(k).toLowerCase();
    return vars[key] ?? '';
  });
}

function buildBubblePreview(
  bodyText: string,
  paramTemplates: string[],
  sample: RepurchaseAudienceContact | undefined,
  tenantName: string
): string {
  const resolvedParams = paramTemplates.map((p) =>
    interpolatePreview(p, sample, tenantName)
  );
  if (!bodyText.trim()) {
    return resolvedParams.length > 0
      ? resolvedParams.join(' · ')
      : 'Selecciona una plantilla Meta o escribe un texto de referencia para ver la vista previa.';
  }
  let out = bodyText;
  resolvedParams.forEach((val, idx) => {
    out = out.replace(new RegExp(`\\{\\{\\s*${idx + 1}\\s*\\}\\}`, 'g'), val || `{{${idx + 1}}}`);
  });
  return out;
}

interface RepurchaseBroadcastsViewProps {
  currency: string;
}

export const RepurchaseBroadcastsView: React.FC<
  RepurchaseBroadcastsViewProps
> = ({ currency }) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [subTab, setSubTab] = useState<'builder' | 'history'>('builder');
  const [minDays, setMinDays] = useState<number>(30);
  const [cooldownDays, setCooldownDays] = useState<number>(7);
  const [searchQ, setSearchQ] = useState('');
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);

  // Configuración de campaña y plantilla Meta
  const [campaignName, setCampaignName] = useState(
    `Recompra 30+ días · ${new Date().toLocaleDateString('es-PE', { month: 'short', year: 'numeric' })}`
  );
  const [selectedTemplateName, setSelectedTemplateName] = useState('');
  const [templateLanguage, setTemplateLanguage] = useState('es');
  const [templateBodyPreview, setTemplateBodyPreview] = useState(
    'Hola {{1}}, ¿cómo te fue con {{2}}? Tenemos nuevas reposiciones y beneficio especial para clientes frecuentes de {{3}}.'
  );
  const [paramTemplates, setParamTemplates] = useState<string[]>([
    '{{nombre}}',
    '{{ultima_oferta}}',
    '{{empresa}}',
  ]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [detailCampaignId, setDetailCampaignId] = useState<string | null>(null);

  const {
    data: audData,
    isLoading: audLoading,
    refetch: refetchAudience,
  } = useQuery({
    queryKey: ['broadcasts-repurchase-audience', minDays, cooldownDays, searchQ],
    queryFn: () =>
      apiClient.getRepurchaseAudience({
        min_days: minDays,
        cooldown_days: cooldownDays,
        q: searchQ.trim() || undefined,
      }),
  });

  const { data: campData, isLoading: campLoading } = useQuery({
    queryKey: ['broadcasts-campaigns'],
    queryFn: apiClient.getBroadcastCampaigns,
  });

  const { data: waTemplatesData, isFetching: tplLoading } = useQuery({
    queryKey: ['inbox-whatsapp-templates'],
    queryFn: apiClient.getWhatsAppMetaTemplates,
    staleTime: 60_000,
  });

  const { data: detailData, isLoading: detailLoading } = useQuery({
    queryKey: ['broadcasts-campaign-detail', detailCampaignId],
    queryFn: () => apiClient.getBroadcastCampaignDetail(detailCampaignId!),
    enabled: Boolean(detailCampaignId),
  });

  const approvedTemplates = useMemo<MetaWhatsAppTemplate[]>(
    () =>
      (waTemplatesData?.templates ?? []).filter(
        (t) => t.status?.toUpperCase() === 'APPROVED'
      ),
    [waTemplatesData]
  );

  // Preseleccionar la primera plantilla aprobada de Meta si existe
  useEffect(() => {
    if (selectedTemplateName) return;
    if (approvedTemplates.length > 0) {
      const first = approvedTemplates[0];
      setSelectedTemplateName(first.name);
      setTemplateLanguage(first.language || 'es');
      setTemplateBodyPreview(first.body_text || '');
      const count = Math.max(0, first.variable_count ?? 0);
      const defaults = ['{{nombre}}', '{{ultima_oferta}}', '{{empresa}}'];
      setParamTemplates(
        Array.from({ length: count }, (_, idx) => defaults[idx] ?? '')
      );
    } else if (audData && !audData.whatsapp_connected) {
      setSelectedTemplateName('recompra_clientes_vip');
    }
  }, [approvedTemplates, audData, selectedTemplateName]);

  const handleSelectMetaTemplate = (tplName: string) => {
    setSelectedTemplateName(tplName);
    const tpl = approvedTemplates.find((t) => t.name === tplName);
    if (!tpl) return;
    setTemplateLanguage(tpl.language || 'es');
    setTemplateBodyPreview(tpl.body_text || '');
    const count = Math.max(0, tpl.variable_count ?? 0);
    const defaults = ['{{nombre}}', '{{ultima_oferta}}', '{{empresa}}'];
    setParamTemplates(
      Array.from({ length: count }, (_, idx) => defaults[idx] ?? '')
    );
  };

  const launchMutation = useMutation({
    mutationFn: () =>
      apiClient.launchRepurchaseBroadcast({
        name: campaignName.trim(),
        template_name: selectedTemplateName.trim(),
        template_language: templateLanguage.trim() || 'es',
        template_body_preview: templateBodyPreview.trim(),
        template_param_templates: paramTemplates,
        contact_ids: selectedContactIds,
        min_days_since_delivery: minDays,
        skip_recent_cooldown_days: cooldownDays,
      }),
    onSuccess: (res) => {
      setConfirmOpen(false);
      setSelectedContactIds([]);
      qc.invalidateQueries({ queryKey: ['broadcasts-repurchase-audience'] });
      qc.invalidateQueries({ queryKey: ['broadcasts-campaigns'] });
      qc.invalidateQueries({ queryKey: ['inbox-conversations'] });
      setSubTab('history');
      toast({
        title: `Broadcast "${res.campaign.name}" completado`,
        description: `${res.campaign.sent_count} enviado(s), ${res.campaign.skipped_count} omitido(s), ${res.campaign.failed_count} fallido(s) (${res.campaign.delivery_mode === 'live' ? 'Meta En vivo' : 'Modo Sandbox'}).`,
        variant: res.campaign.failed_count > 0 ? 'info' : 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo lanzar la campaña',
        description: err.message,
        variant: 'error',
      });
    },
  });

  if (audLoading && !audData) {
    return (
      <div className="space-y-4">
        <KpiGridSkeleton count={4} />
        <PanelSkeleton rows={5} />
      </div>
    );
  }

  const audience = audData?.audience ?? [];
  const totals = campData?.totals;
  const campaigns = campData?.campaigns ?? [];
  const whatsappConnected = Boolean(audData?.whatsapp_connected);
  const tenantName = audData?.tenant_name || 'tu tienda';

  const eligibleSelectable = audience.filter(
    (a) => a.has_whatsapp_target && !a.in_cooldown
  );

  const sampleContact =
    audience.find((a) => selectedContactIds.includes(a.contact_id)) ??
    audience[0];

  const livePreviewText = buildBubblePreview(
    templateBodyPreview,
    paramTemplates,
    sampleContact,
    tenantName
  );

  const canLaunch =
    selectedContactIds.length > 0 &&
    selectedContactIds.length <= 40 &&
    campaignName.trim().length >= 2 &&
    selectedTemplateName.trim().length >= 1;

  return (
    <div className="space-y-5">
      {/* Banner superior explicando valor de Recompra a CPA S/ 0 */}
      <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/85 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Megaphone className="h-4 w-4 text-emerald-400" />
              Broadcasts de Recompra con Plantillas Meta (CPA S/ 0)
            </h2>
            <StatusBadge
              label={
                whatsappConnected
                  ? 'WhatsApp Cloud En vivo'
                  : 'Modo Sandbox (Prueba segura)'
              }
              variant={whatsappConnected ? 'emerald' : 'amber'}
            />
          </div>
          <p className="text-xs text-slate-400">
            Reactiva clientes que ya recibieron pedido hace 30+ días usando plantillas oficiales aprobadas por Meta. Cada recompra posterior se atribuye automáticamente a{' '}
            <strong className="text-emerald-300">CPA S/ 0</strong> (sin volver a pagar anuncios).
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {!whatsappConnected && (
            <Link
              to="/settings/channels"
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/30 text-emerald-200"
            >
              Conectar WhatsApp Cloud
            </Link>
          )}
          <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setSubTab('builder')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'builder'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Nueva campaña
            </button>
            <button
              type="button"
              onClick={() => setSubTab('history')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
                subTab === 'history'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Historial y CPA 0
              {campaigns.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-300 leading-none">
                  {campaigns.length}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* KPIs globales de Recompra y CPA S/ 0 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label={`Listos (${minDays}+ días)`}
          value={String(audData?.summary.contactable_count ?? 0)}
          sublabel={`LTV histórico: ${formatMoneyFromCents(
            audData?.summary.potential_lifetime_cents ?? 0,
            currency
          )}`}
          accent="indigo"
          icon={<Users className="h-4 w-4" />}
        />
        <KpiCard
          label="Plantillas enviadas"
          value={String(totals?.total_sent ?? 0)}
          sublabel={`${totals?.total_replied ?? 0} respondieron (${
            totals && totals.total_sent > 0
              ? `${Math.round((totals.total_replied / totals.total_sent) * 1000) / 10}%`
              : '0%'
          })`}
          accent="indigo"
          icon={<Send className="h-4 w-4" />}
        />
        <KpiCard
          label="Recompras (CPA S/ 0)"
          value={formatMoneyFromCents(
            totals?.total_attributed_revenue_cents ?? 0,
            currency
          )}
          valueClassName="text-emerald-400"
          sublabel={`${totals?.total_repurchased_orders ?? 0} pedido(s) recuperado(s)`}
          accent="emerald"
          icon={<Repeat className="h-4 w-4" />}
        />
        <KpiCard
          label="Contribución orgánica"
          value={formatMoneyFromCents(
            totals?.total_attributed_contribution_cents ?? 0,
            currency
          )}
          sublabel={
            (totals?.estimated_ad_savings_cents ?? 0) > 0
              ? `Ahorro est. vs Meta Ads: ${formatMoneyFromCents(
                  totals?.estimated_ad_savings_cents ?? 0,
                  currency
                )}`
              : 'Margen limpio sin pauta'
          }
          accent="emerald"
          icon={<TrendingUp className="h-4 w-4" />}
        />
      </div>

      {subTab === 'builder' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Columna izquierda (7 cols): Audiencia del Radar de Recompra */}
          <section className="xl:col-span-7 surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  1. Segmento de Clientes Entregados
                </h3>
                <p className="text-[11px] text-slate-400">
                  Selecciona hasta 40 clientes por lote controlado (seguro para plan Free y cuotas Meta). Los contactados recientemente quedan protegidos contra spam.
                </p>
              </div>
              <button
                type="button"
                onClick={() => refetchAudience()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 hover:text-slate-100 self-start sm:self-auto"
              >
                <RefreshCw className="h-3 w-3" />
                Actualizar
              </button>
            </div>

            {/* Filtros de ventana + búsqueda + protección enfriamiento */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 flex-wrap">
                {DAY_WINDOWS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setMinDays(d);
                      setSelectedContactIds([]);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      minDays === d
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {d}+ días
                  </button>
                ))}
              </div>

              <div className="relative flex-1 sm:max-w-[220px]">
                <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Buscar cliente, oferta..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800/80 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={eligibleSelectable.length === 0}
                  onClick={() =>
                    setSelectedContactIds(
                      eligibleSelectable.slice(0, 40).map((a) => a.contact_id)
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/35 hover:bg-indigo-500/25 disabled:opacity-40 text-[11px] font-semibold text-indigo-200"
                >
                  Seleccionar elegibles ({Math.min(40, eligibleSelectable.length)})
                </button>
                {selectedContactIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedContactIds([])}
                    className="px-2 py-1 rounded-lg text-[11px] text-slate-400 hover:text-slate-200"
                  >
                    Limpiar ({selectedContactIds.length})
                  </button>
                )}
              </div>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cooldownDays > 0}
                  onChange={(e) => setCooldownDays(e.target.checked ? 7 : 0)}
                  className="rounded border-slate-700 bg-slate-900 text-emerald-500"
                />
                Protección anti-spam (7 días)
              </label>
            </div>

            {/* Lista de clientes candidatos */}
            {audience.length === 0 ? (
              <EmptyState
                icon={<Repeat className="h-6 w-6" />}
                title={`Sin clientes entregados hace ${minDays}+ días`}
                description="Prueba bajar la ventana (ej. 15+ días) o confirma tus entregas en la pestaña Entregas para construir tu base de recompra orgánica."
              />
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {audience.map((c) => {
                  const checked = selectedContactIds.includes(c.contact_id);
                  const disabled = !c.has_whatsapp_target || c.in_cooldown;
                  return (
                    <label
                      key={c.contact_id}
                      className={`flex items-start sm:items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                        checked
                          ? 'bg-indigo-500/10 border-indigo-500/50'
                          : disabled
                            ? 'bg-slate-950/50 border-slate-800/60 opacity-65'
                            : 'bg-slate-950/80 border-slate-800 hover:border-slate-700 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              if (selectedContactIds.length >= 40) {
                                toast({
                                  title: 'Límite de 40 clientes por lote',
                                  description:
                                    'Envía este lote primero y luego el siguiente para cuidar cuotas de Meta y Cloudflare Free.',
                                  variant: 'info',
                                });
                                return;
                              }
                              setSelectedContactIds((prev) =>
                                Array.from(new Set([...prev, c.contact_id]))
                              );
                            } else {
                              setSelectedContactIds((prev) =>
                                prev.filter((id) => id !== c.contact_id)
                              );
                            }
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-500 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-slate-100 truncate">
                              {c.contact_name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                              Hace {c.days_since}d
                            </span>
                            {c.in_cooldown && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-medium text-amber-300">
                                Enviado hace {c.days_since_last_broadcast}d
                              </span>
                            )}
                            {!c.has_whatsapp_target && (
                              <span className="px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[10px] text-rose-300">
                                Sin WhatsApp
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-400">
                            <ContactWhatsAppButton
                              contactId={c.contact_id}
                              phone={c.phone}
                              whatsappUsername={c.whatsapp_username}
                              whatsappBsuid={c.whatsapp_bsuid}
                              variant="inline"
                            />
                            <span>· Última compra: {c.last_offer_name}</span>
                            {c.city && <span>· {c.city}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-xs font-bold tabular-nums text-slate-100">
                          {formatMoneyFromCents(c.lifetime_cents, currency)}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {c.orders_count}{' '}
                          {c.orders_count === 1 ? 'pedido' : 'pedidos'}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          {/* Columna derecha (5 cols): Compositor de Plantilla Meta + Vista previa WhatsApp */}
          <section className="xl:col-span-5 surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                2. Plantilla Meta y Lanzamiento
              </h3>
              <p className="text-[11px] text-slate-400">
                Fuera de la ventana de 24 h, Meta exige usar una plantilla aprobada. Personaliza cada variable con datos reales del cliente.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Nombre interno de la campaña
                </label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="Ej. Recompra VIP 30+ días · Diciembre"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>

              {approvedTemplates.length > 0 ? (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Plantilla oficial aprobada de Meta ({approvedTemplates.length})
                  </label>
                  <select
                    value={selectedTemplateName}
                    onChange={(e) => handleSelectMetaTemplate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    {approvedTemplates.map((tpl) => (
                      <option key={`${tpl.name}_${tpl.language}`} value={tpl.name}>
                        {tpl.name} ({tpl.language}) · {tpl.category}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      {tplLoading
                        ? 'Consultando plantillas aprobadas de Meta...'
                        : whatsappConnected
                          ? 'No se detectaron plantillas APPROVED en tu WABA todavía. Escribe el nombre exacto de tu plantilla aprobada o créala en Meta Business.'
                          : 'WhatsApp Cloud está en Modo Sandbox: puedes probar el flujo completo de campaña y atribución CPA S/ 0 sin enviar mensajes reales.'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Nombre plantilla Meta
                      </label>
                      <input
                        type="text"
                        value={selectedTemplateName}
                        onChange={(e) => setSelectedTemplateName(e.target.value)}
                        placeholder="recompra_clientes_vip"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Idioma
                      </label>
                      <input
                        type="text"
                        value={templateLanguage}
                        onChange={(e) => setTemplateLanguage(e.target.value)}
                        placeholder="es"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Texto de referencia para la Bandeja CRM
                    </label>
                    <textarea
                      rows={2}
                      value={templateBodyPreview}
                      onChange={(e) => setTemplateBodyPreview(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 resize-none"
                    />
                  </div>
                </div>
              )}

              {/* Mapeo de parámetros {{1}}, {{2}}, ... */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-300">
                    Variables de plantilla ({paramTemplates.length})
                  </label>
                  <div className="flex items-center gap-1.5">
                    {paramTemplates.length < 6 && (
                      <button
                        type="button"
                        onClick={() =>
                          setParamTemplates((prev) => [...prev, ''])
                        }
                        className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold"
                      >
                        + Variable
                      </button>
                    )}
                    {paramTemplates.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setParamTemplates((prev) => prev.slice(0, -1))
                        }
                        className="text-[11px] text-slate-400 hover:text-rose-300"
                      >
                        Quitar última
                      </button>
                    )}
                  </div>
                </div>

                {paramTemplates.map((val, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-indigo-300 shrink-0">
                        {`{{${idx + 1}}}`}
                      </span>
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => {
                          const next = [...paramTemplates];
                          next[idx] = e.target.value;
                          setParamTemplates(next);
                        }}
                        placeholder="Texto fijo o {{nombre}}"
                        className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                    <div className="flex items-center gap-1 flex-wrap pl-12">
                      {DYNAMIC_CHIPS.map((ch) => (
                        <button
                          key={ch.token}
                          type="button"
                          onClick={() => {
                            const next = [...paramTemplates];
                            next[idx] = ch.token;
                            setParamTemplates(next);
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-800/80 hover:bg-indigo-600/30 text-[10px] text-slate-300 hover:text-indigo-200 transition-colors"
                        >
                          {ch.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Vista previa en burbuja WhatsApp */}
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-emerald-300 font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" />
                    Vista previa para {sampleContact?.contact_name || 'cliente ejemplo'}
                  </span>
                  <span className="font-mono opacity-80">
                    {selectedTemplateName || 'plantilla'}
                  </span>
                </div>
                <p className="text-xs text-slate-100 whitespace-pre-line leading-relaxed">
                  {livePreviewText}
                </p>
              </div>

              <button
                type="button"
                disabled={!canLaunch || launchMutation.isPending}
                onClick={() => {
                  if (whatsappConnected) {
                    setConfirmOpen(true);
                  } else {
                    launchMutation.mutate();
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-xs font-semibold text-white transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                {launchMutation.isPending
                  ? 'Enviando lote...'
                  : whatsappConnected
                    ? `Lanzar Broadcast Meta (${selectedContactIds.length} clientes)`
                    : `Probar Broadcast Sandbox (${selectedContactIds.length} clientes)`}
              </button>
            </div>
          </section>
        </div>
      ) : (
        /* Historial de Campañas + Atribución Real CPA S/ 0 */
        <section className="space-y-3">
          {campLoading ? (
            <PanelSkeleton rows={4} />
          ) : campaigns.length === 0 ? (
            <EmptyState
              icon={<Megaphone className="h-6 w-6" />}
              title="Aún no has lanzado campañas de recompra"
              description="Selecciona tus clientes entregados hace 30+ días en la pestaña Nueva campaña para empezar a generar ventas recurrentes con CPA S/ 0."
            />
          ) : (
            campaigns.map((camp) => (
              <article
                key={camp.id}
                className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-slate-100">
                      {camp.name}
                    </h3>
                    <StatusBadge
                      label={
                        camp.delivery_mode === 'live'
                          ? 'Meta En vivo'
                          : 'Sandbox'
                      }
                      variant={
                        camp.delivery_mode === 'live' ? 'emerald' : 'amber'
                      }
                    />
                    <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 font-mono text-[10px] text-indigo-300">
                      {camp.template_name} ({camp.template_language})
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300">
                      CPA Real: {formatMoneyFromCents(0, currency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                    <div className="p-2 rounded-xl bg-slate-950/75 border border-slate-800/80">
                      <p className="text-[10px] text-slate-400">Enviados</p>
                      <p className="text-sm font-bold text-slate-100 tabular-nums">
                        {camp.sent_count}
                        <span className="text-[10px] text-slate-500 font-normal">
                          /{camp.total_recipients}
                        </span>
                      </p>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/75 border border-slate-800/80">
                      <p className="text-[10px] text-slate-400">Respondieron</p>
                      <p className="text-sm font-bold text-sky-300 tabular-nums">
                        {camp.replied_count}{' '}
                        <span className="text-[10px] text-slate-400 font-normal">
                          ({camp.reply_rate_pct}%)
                        </span>
                      </p>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/75 border border-slate-800/80">
                      <p className="text-[10px] text-slate-400">Recompras</p>
                      <p className="text-sm font-bold text-emerald-400 tabular-nums">
                        {camp.repurchased_orders}{' '}
                        <span className="text-[10px] text-slate-400 font-normal">
                          ({camp.conversion_rate_pct}%)
                        </span>
                      </p>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/75 border border-slate-800/80">
                      <p className="text-[10px] text-slate-400">Ingresos CPA 0</p>
                      <p className="text-sm font-bold text-emerald-300 tabular-nums">
                        {formatMoneyFromCents(
                          camp.attributed_revenue_cents,
                          currency
                        )}
                      </p>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/75 border border-slate-800/80">
                      <p className="text-[10px] text-slate-400">Contribución</p>
                      <p className="text-sm font-bold text-indigo-300 tabular-nums">
                        {formatMoneyFromCents(
                          camp.attributed_contribution_cents,
                          currency
                        )}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-500">
                    Lanzada el {formatDateTime(camp.created_at)}
                    {camp.created_by_name ? ` por ${camp.created_by_name}` : ''}
                    {camp.skipped_count > 0
                      ? ` · ${camp.skipped_count} omitido(s)`
                      : ''}
                    {camp.failed_count > 0
                      ? ` · ${camp.failed_count} fallido(s)`
                      : ''}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setDetailCampaignId(camp.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/40 text-xs font-semibold text-slate-200 shrink-0 self-start lg:self-center"
                >
                  <Eye className="h-3.5 w-3.5 text-indigo-400" />
                  Ver destinatarios
                </button>
              </article>
            ))
          )}
        </section>
      )}

      {/* Modal confirmación antes de envío en vivo a Meta WhatsApp */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirmar envío en vivo vía Meta WhatsApp Cloud"
        subtitle="Cada cliente recibirá la plantilla aprobada en su WhatsApp y el mensaje quedará registrado en su hilo de la Bandeja."
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs">
            <p className="text-slate-300">
              Campaña: <strong className="text-slate-100">{campaignName}</strong>
            </p>
            <p className="text-slate-300">
              Plantilla Meta:{' '}
              <strong className="font-mono text-emerald-300">
                {selectedTemplateName} ({templateLanguage})
              </strong>
            </p>
            <p className="text-slate-300">
              Destinatarios seleccionados:{' '}
              <strong className="text-indigo-300">
                {selectedContactIds.length} cliente(s)
              </strong>
            </p>
          </div>

          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Protección activa: contactos sin WhatsApp o contactados en los últimos {cooldownDays} días se omiten automáticamente.
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={launchMutation.isPending}
              onClick={() => launchMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
            >
              <Send className="h-3.5 w-3.5" />
              {launchMutation.isPending ? 'Enviando...' : 'Confirmar y enviar'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal detalle por destinatario */}
      <Modal
        open={Boolean(detailCampaignId)}
        onClose={() => setDetailCampaignId(null)}
        title="Detalle de destinatarios y atribución"
        subtitle="Verifica entregas, respuestas entrantes y recompras atribuidas a CPA S/ 0."
        size="xl"
      >
        {detailLoading || !detailData ? (
          <PanelSkeleton rows={4} />
        ) : (
          <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
            {detailData.recipients.map((rec) => (
              <div
                key={rec.id}
                className="p-3 rounded-xl bg-slate-950/85 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-slate-100">
                      {rec.contact_name}
                    </span>
                    <StatusBadge
                      label={
                        rec.status === 'sent'
                          ? 'Enviado'
                          : rec.status === 'skipped'
                            ? 'Omitido'
                            : 'Fallido'
                      }
                      variant={
                        rec.status === 'sent'
                          ? 'emerald'
                          : rec.status === 'skipped'
                            ? 'amber'
                            : 'rose'
                      }
                    />
                    {rec.replied && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                        <MessageSquare className="h-2.5 w-2.5" />
                        Respondió
                      </span>
                    )}
                    {rec.repurchased_revenue_cents > 0 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        Recompró{' '}
                        {formatMoneyFromCents(
                          rec.repurchased_revenue_cents,
                          currency
                        )}
                      </span>
                    )}
                  </div>
                  {rec.rendered_body && (
                    <p className="text-[11px] text-slate-400 line-clamp-2">
                      {rec.rendered_body}
                    </p>
                  )}
                  {rec.error_message && (
                    <p className="text-[11px] text-rose-300">
                      {rec.error_message}
                    </p>
                  )}
                </div>

                {rec.conversation_id && (
                  <Link
                    to={`/inbox?conv=${encodeURIComponent(rec.conversation_id)}`}
                    onClick={() => setDetailCampaignId(null)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-[11px] font-semibold text-indigo-200 shrink-0 self-start sm:self-center"
                  >
                    <MessageSquare className="h-3 w-3" />
                    Abrir chat
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
};
