import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  Cloud,
  Cpu,
  CreditCard,
  Database,
  ExternalLink,
  HardDrive,
  MessageCircle,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  CompanyBrandEmblem,
  tenantToActiveBrand,
} from '../../components/auth/DynamicBrandBackdrop';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { Modal } from '../../components/ui/Modal';
import { KpiGridSkeleton, PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  buildWhatsAppHref,
  formatDateShort,
  formatMoneyFromCents,
} from '../../lib/formatters';
import { isGrowthStandaloneTenant } from '../../lib/modules';
import {
  AgencySaasTenantRow,
  BillingCycle,
  BillingStatus,
  Tenant,
  TenantPlan,
} from '../../types/api';

const BILLING_METHODS = [
  { id: 'YAPE_PLIN', label: 'Yape / Plin' },
  { id: 'TRANSFER', label: 'Transferencia bancaria' },
  { id: 'CARD', label: 'Tarjeta / Link de pago' },
  { id: 'CASH', label: 'Efectivo' },
  { id: 'OTHER', label: 'Otro' },
] as const;

const CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  annual: 'Anual',
};

function formatCurrencyBuckets(buckets: Record<string, number>): string {
  const entries = Object.entries(buckets).filter(([, v]) => v > 0);
  if (entries.length === 0) return 'S/ 0.00';
  return entries
    .map(([cur, cents]) => formatMoneyFromCents(cents, cur))
    .join(' + ');
}

function usageBarTone(used: number, max: number): string {
  if (max <= 0) return 'bg-indigo-500';
  const pct = (used / max) * 100;
  if (pct >= 90) return 'bg-rose-500';
  if (pct >= 70) return 'bg-amber-500';
  return 'bg-emerald-500';
}

function pctOf(used: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(100, Math.round((used / max) * 100));
}

export const AgencySaasPage: React.FC = () => {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { selectTenantWorkspace } = useAuth();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<
    'all' | 'active' | 'trial' | 'attention' | 'suspended'
  >('all');

  // Modal editar plan y límites
  const [editingTenant, setEditingTenant] =
    useState<AgencySaasTenantRow | null>(null);
  const [editPlan, setEditPlan] = useState<TenantPlan>('Pro');
  const [editBillingStatus, setEditBillingStatus] =
    useState<BillingStatus>('current');
  const [editPrice, setEditPrice] = useState('199');
  const [editBillingCurrency, setEditBillingCurrency] = useState('PEN');
  const [editBillingCycle, setEditBillingCycle] =
    useState<BillingCycle>('monthly');
  const [editTrialEnds, setEditTrialEnds] = useState('');
  const [editNextBilling, setEditNextBilling] = useState('');
  const [editMaxUsers, setEditMaxUsers] = useState('5');
  const [editMaxConvs, setEditMaxConvs] = useState('1500');
  const [editMaxStorageMb, setEditMaxStorageMb] = useState('1000');
  const [editAiLimit, setEditAiLimit] = useState('150');
  const [editRetentionDays, setEditRetentionDays] = useState('90');
  const [editAiSuiteOverride, setEditAiSuiteOverride] = useState(false);
  const [editPhone, setEditPhone] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Modal registrar cobro + historial
  const [billingTenant, setBillingTenant] =
    useState<AgencySaasTenantRow | null>(null);
  const [payAmount, setPayAmount] = useState('199');
  const [payCurrency, setPayCurrency] = useState('PEN');
  const [payMethod, setPayMethod] =
    useState<(typeof BILLING_METHODS)[number]['id']>('YAPE_PLIN');
  const [payPeriod, setPayPeriod] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [advanceCycle, setAdvanceCycle] = useState(true);

  const { data, isLoading } = useQuery({
    queryKey: ['agency-saas-overview'],
    queryFn: apiClient.getAgencySaasOverview,
  });

  const { data: tenantsListData } = useQuery({
    queryKey: ['agency-tenants'],
    queryFn: apiClient.getAgencyTenants,
    staleTime: 30_000,
  });

  const { data: paymentsData, isLoading: paymentsLoading } = useQuery({
    queryKey: ['agency-tenant-payments', billingTenant?.id],
    queryFn: () => apiClient.getAgencyTenantBillingPayments(billingTenant!.id),
    enabled: Boolean(billingTenant?.id),
  });

  const updateSubMutation = useMutation({
    mutationFn: () => {
      if (!editingTenant) throw new Error('Sin empresa seleccionada');
      return apiClient.patchAgencyTenantSubscription(editingTenant.id, {
        plan: editPlan,
        billing_status: editBillingStatus,
        status:
          editBillingStatus === 'suspended'
            ? 'suspended'
            : editBillingStatus === 'trial'
              ? 'trial'
              : 'active',
        monthly_price_cents: Math.round((Number(editPrice) || 0) * 100),
        billing_currency: editBillingCurrency.trim().toUpperCase() || 'PEN',
        billing_cycle: editBillingCycle,
        trial_ends_at: editTrialEnds.trim() || null,
        next_billing_at: editNextBilling.trim() || null,
        max_users: Math.max(0, Math.floor(Number(editMaxUsers) || 0)),
        max_monthly_conversations: Math.max(
          0,
          Math.floor(Number(editMaxConvs) || 0)
        ),
        max_storage_mb: Math.max(0, Math.floor(Number(editMaxStorageMb) || 0)),
        ai_daily_limit: Math.max(0, Math.floor(Number(editAiLimit) || 0)),
        media_retention_days: Math.max(
          0,
          Math.floor(Number(editRetentionDays) || 0)
        ),
        ai_suite_override: editAiSuiteOverride,
        billing_contact_phone: editPhone.trim() || null,
        billing_notes: editNotes.trim(),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agency-saas-overview'] });
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      toast({
        title: 'Plan y límites SaaS actualizados',
        description: `${editingTenant?.name} quedó con sus nuevos topes activos.`,
        variant: 'success',
      });
      setEditingTenant(null);
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo actualizar suscripción',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const recordPayMutation = useMutation({
    mutationFn: () => {
      if (!billingTenant) throw new Error('Sin empresa seleccionada');
      return apiClient.recordAgencyTenantBillingPayment(billingTenant.id, {
        amount_cents: Math.round((Number(payAmount) || 0) * 100),
        currency: payCurrency.trim().toUpperCase() || 'PEN',
        payment_method: payMethod,
        period_label:
          payPeriod.trim() ||
          `Plan ${billingTenant.plan} · ${new Date().toISOString().slice(0, 7)}`,
        reference_code: payRef.trim() || null,
        notes: payNotes.trim(),
        advance_next_billing: advanceCycle,
        reactivate_tenant: true,
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['agency-saas-overview'] });
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      qc.invalidateQueries({
        queryKey: ['agency-tenant-payments', billingTenant?.id],
      });
      toast({
        title: 'Cobro SaaS registrado',
        description: res.next_billing_at
          ? `Empresa al día. Próximo vencimiento: ${res.next_billing_at}.`
          : 'Pago abonado y cuenta activa.',
        variant: 'success',
      });
      setPayRef('');
      setPayNotes('');
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo registrar el cobro',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const openEditModal = (t: AgencySaasTenantRow) => {
    setEditingTenant(t);
    setEditPlan(t.plan);
    setEditBillingStatus(t.billing_status);
    setEditPrice((t.monthly_price_cents / 100).toFixed(2));
    setEditBillingCurrency(t.billing_currency || 'PEN');
    setEditBillingCycle(t.billing_cycle || 'monthly');
    setEditTrialEnds(t.trial_ends_at?.slice(0, 10) ?? '');
    setEditNextBilling(t.next_billing_at?.slice(0, 10) ?? '');
    setEditMaxUsers(String(t.max_users));
    setEditMaxConvs(String(t.max_monthly_conversations));
    setEditMaxStorageMb(String(t.max_storage_mb));
    setEditAiLimit(String(t.ai_daily_limit));
    setEditRetentionDays(String(t.media_retention_days));
    setEditAiSuiteOverride(Boolean(t.ai_suite_override));
    setEditPhone(t.billing_contact_phone ?? '');
    setEditNotes(t.billing_notes ?? '');
  };

  const applyPresetToForm = (targetPlan: TenantPlan) => {
    setEditPlan(targetPlan);
    const preset = data?.plan_presets?.[targetPlan];
    if (!preset) return;
    setEditPrice((preset.suggested_monthly_price_pen_cents / 100).toFixed(2));
    setEditMaxUsers(String(preset.max_users));
    setEditMaxConvs(String(preset.max_monthly_conversations));
    setEditMaxStorageMb(String(preset.max_storage_mb));
    setEditAiLimit(String(preset.ai_daily_limit));
    setEditRetentionDays(String(preset.media_retention_days));
    if (targetPlan === 'Prueba') {
      setEditBillingStatus('trial');
    } else if (editBillingStatus === 'trial') {
      setEditBillingStatus('current');
    }
  };

  const openBillingModal = (t: AgencySaasTenantRow) => {
    setBillingTenant(t);
    setPayAmount(
      t.monthly_price_cents > 0 ? (t.monthly_price_cents / 100).toFixed(2) : '199.00'
    );
    setPayCurrency(t.billing_currency || 'PEN');
    setPayMethod('YAPE_PLIN');
    const monthName = new Date().toLocaleDateString('es-PE', {
      month: 'short',
      year: 'numeric',
    });
    setPayPeriod(`Plan ${t.plan} · ${monthName}`);
    setPayRef('');
    setPayNotes('');
    setAdvanceCycle(true);
  };

  const handleOpenWorkspace = (row: AgencySaasTenantRow) => {
    const full = tenantsListData?.tenants.find((x) => x.id === row.id);
    if (full) {
      selectTenantWorkspace(full);
      navigate(isGrowthStandaloneTenant(full) ? '/growth/overview' : '/');
      return;
    }
    const isGrowthSolo =
      row.workspace_mode === 'standalone' &&
      row.standalone_addon_id === 'addon_growth_profit';
    const fallbackTenant = {
      id: row.id,
      slug: row.slug,
      name: row.name,
      industry: row.industry,
      currency: row.currency,
      timezone: 'America/Lima',
      plan: row.plan,
      status: row.status,
      business_model: 'B2C',
      workspace_mode: row.workspace_mode ?? 'suite',
      standalone_addon_id: row.standalone_addon_id ?? null,
      enabled_modules: isGrowthSolo
        ? ['growth', 'settings']
        : ['dashboard', 'inbox', 'contacts', 'pipeline', 'profitability', 'settings'],
      logo_url: row.logo_url,
      brand_primary: row.brand_primary,
      brand_secondary: row.brand_secondary,
      login_motion: 'diagonal-beams',
      tagline: '',
      email_domain: null,
      created_at: row.created_at,
    } as Tenant;
    selectTenantWorkspace(fallbackTenant);
    navigate(isGrowthSolo ? '/growth/overview' : '/');
  };

  const filteredTenants = useMemo(() => {
    const list = data?.tenants ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((t) => {
      if (filter === 'active' && t.status !== 'active') return false;
      if (filter === 'trial' && t.status !== 'trial') return false;
      if (filter === 'suspended' && t.status !== 'suspended') return false;
      if (filter === 'attention') {
        const needsAttention =
          t.billing_status === 'past_due' ||
          (t.days_until_due !== null && t.days_until_due <= 7 && t.status !== 'suspended');
        if (!needsAttention) return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.industry.toLowerCase().includes(q) ||
        t.plan.toLowerCase().includes(q)
      );
    });
  }, [data?.tenants, filter, search]);

  if (isLoading || !data) {
    return (
      <div className="space-y-5">
        <KpiGridSkeleton count={4} />
        <PanelSkeleton rows={5} />
      </div>
    );
  }

  const { summary, cloudflare_health: cf } = data;
  const cfBadge =
    cf.status === 'upgrade_recommended'
      ? { label: 'Subir a Workers Paid ($5)', variant: 'rose' as const }
      : cf.status === 'watch_free'
        ? { label: 'Vigilar Plan Free', variant: 'amber' as const }
        : { label: 'Plan Free ($0) Seguro', variant: 'emerald' as const };

  return (
    <div className="space-y-5">
      {/* 1. 4 KPIs de negocio SaaS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="MRR Activo (Suscripciones)"
          value={formatCurrencyBuckets(summary.mrr_by_currency)}
          valueClassName="text-emerald-400"
          sublabel={`${summary.active_tenants} activa(s) · ${summary.trial_tenants} en prueba`}
          accent="emerald"
          icon={<TrendingUp className="h-4 w-4" />}
        />
        <KpiCard
          label={`Cobrado (${data.period_month})`}
          value={formatCurrencyBuckets(summary.collected_month_by_currency)}
          sublabel="Pagos SaaS registrados este mes"
          accent="indigo"
          icon={<Banknote className="h-4 w-4" />}
        />
        <KpiCard
          label="Renovaciones y Cartera"
          value={
            summary.past_due_tenants + summary.expiring_soon_count > 0
              ? `${summary.past_due_tenants} venc. / ${summary.expiring_soon_count} próx.`
              : 'Al día'
          }
          valueClassName={
            summary.past_due_tenants > 0
              ? 'text-rose-400'
              : summary.expiring_soon_count > 0
                ? 'text-amber-300'
                : 'text-emerald-400'
          }
          sublabel={`${summary.total_seats_used}/${summary.total_seats_limit} asientos usados`}
          accent={summary.past_due_tenants > 0 ? 'rose' : 'amber'}
          icon={<CreditCard className="h-4 w-4" />}
        />
        <KpiCard
          label="Infraestructura Cloudflare"
          value={
            cf.status === 'free_safe'
              ? '$0 / mes'
              : cf.status === 'watch_free'
                ? 'Free (vigilar)'
                : 'Paid $5/mes'
          }
          valueClassName={
            cf.status === 'free_safe'
              ? 'text-emerald-400'
              : cf.status === 'watch_free'
                ? 'text-amber-300'
                : 'text-rose-400'
          }
          sublabel={`${cf.total_messages_30d.toLocaleString('es-PE')} msgs/30d · ${cf.r2_used_gb} GB R2`}
          accent={cf.status === 'upgrade_recommended' ? 'rose' : 'emerald'}
          icon={<Cloud className="h-4 w-4" />}
        />
      </div>

      {/* 2. Semáforo de Consumo Global Cloudflare Plan Free ($0/mes) */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <Cloud className="h-4 w-4 text-sky-400" />
                Monitor Global Cloudflare Free ($0/mes)
              </h2>
              <StatusBadge label={cfBadge.label} variant={cfBadge.variant} />
            </div>
            <p className="text-xs text-slate-400">{cf.recommendation}</p>
          </div>
          <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
            Hoy: <strong className="text-slate-200">{cf.total_messages_today}</strong> msgs ·{' '}
            <strong className="text-slate-200">{cf.ai_calls_today}</strong> usos IA
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              label: 'D1 Tamaño DB',
              cadence: 'Acumulado',
              cadenceCls:
                'bg-amber-500/10 border-amber-500/30 text-amber-300',
              value: `${cf.d1_est_mb} / ${cf.d1_free_limit_mb} MB`,
              hint: 'Tope fijo total por BD · no se reinicia',
              pct: cf.d1_free_size_pct,
              icon: Database,
            },
            {
              label: 'D1 Escrituras',
              cadence: 'Diario',
              cadenceCls: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
              value: `~${cf.d1_est_writes_today.toLocaleString('es-PE')} / 100k al día`,
              hint: 'Se reinicia todos los días (00:00 UTC)',
              pct: cf.d1_free_writes_pct,
              icon: ShieldCheck,
            },
            {
              label: 'R2 Media',
              cadence: 'Mensual',
              cadenceCls:
                'bg-violet-500/10 border-violet-500/30 text-violet-300',
              value: `${cf.r2_used_gb} / ${cf.r2_free_limit_gb} GB / mes`,
              hint: 'Cuota mensual de almacenamiento · $0 tráfico',
              pct: cf.r2_free_pct,
              icon: HardDrive,
            },
            {
              label: 'Workers AI',
              cadence: 'Diario',
              cadenceCls: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
              value: `~${cf.ai_est_neurons_today.toLocaleString('es-PE')} / 10k al día`,
              hint: 'Neurons diarios · se reinicia 00:00 UTC',
              pct: cf.ai_free_pct,
              icon: Cpu,
            },
          ].map((m) => {
            const Icon = m.icon;
            return (
              <div
                key={m.label}
                className="p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-slate-300 font-semibold truncate">
                    <Icon className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                    {m.label}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold leading-none ${m.cadenceCls}`}
                    >
                      {m.cadence}
                    </span>
                    <span className="font-bold tabular-nums text-slate-200">
                      {m.pct}%
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${usageBarTone(m.pct, 100)}`}
                    style={{ width: `${Math.max(2, m.pct)}%` }}
                  />
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] font-semibold tabular-nums text-slate-200">
                    {m.value}
                  </p>
                  <p className="text-[10px] text-slate-400 leading-tight">
                    {m.hint}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Cartera SaaS por Empresa: Suscripción, Límites Reales, Consumo y Cobranza */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
        <div className="p-4 border-b border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar empresa, rubro o plan..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950/90 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: `Todas (${data.tenants.length})` },
                { id: 'active', label: `Activas (${summary.active_tenants})` },
                { id: 'trial', label: `Prueba (${summary.trial_tenants})` },
                {
                  id: 'attention',
                  label: `Por vencer / Vencidas (${summary.past_due_tenants + summary.expiring_soon_count})`,
                },
                {
                  id: 'suspended',
                  label: `Suspendidas (${summary.suspended_tenants})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  filter === f.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredTenants.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Building2 className="h-6 w-6" />}
              title="Sin empresas en este filtro"
              description="Ajusta el filtro o crea una nueva empresa desde la pestaña Empresas."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredTenants.map((t) => {
              const dueLabel =
                t.days_until_due === null
                  ? 'Sin fecha definida'
                  : t.days_until_due < 0
                    ? `Vencida hace ${Math.abs(t.days_until_due)}d`
                    : t.days_until_due === 0
                      ? 'Vence hoy'
                      : `Vence en ${t.days_until_due}d`;

              const billingBadge =
                t.billing_status === 'suspended'
                  ? { label: 'Suspendida', variant: 'rose' as const }
                  : t.billing_status === 'past_due'
                    ? { label: 'Pago vencido', variant: 'rose' as const }
                    : t.billing_status === 'trial'
                      ? { label: 'Prueba', variant: 'amber' as const }
                      : { label: 'Al día', variant: 'emerald' as const };

              const waReminderHref = t.billing_contact_phone
                ? buildWhatsAppHref(
                    t.billing_contact_phone,
                    `Hola equipo de ${t.name}, les escribimos sobre la renovación de su suscripción Enton Suite (Plan ${t.plan} · ${formatMoneyFromCents(t.monthly_price_cents, t.billing_currency)}). ${t.next_billing_at ? `Fecha de renovación: ${t.next_billing_at}.` : ''} ¿Les compartimos los datos de Yape/Plin o transferencia?`
                  )
                : null;

              return (
                <article
                  key={t.id}
                  className="p-4 flex flex-col gap-3.5 hover:bg-slate-950/35 transition-colors"
                >
                  {/* Fila superior: identidad, suscripción y botones */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <CompanyBrandEmblem
                        brand={tenantToActiveBrand({
                          id: t.id,
                          slug: t.slug,
                          name: t.name,
                          industry: t.industry,
                          logo_url: t.logo_url,
                          brand_primary: t.brand_primary,
                          brand_secondary: t.brand_secondary,
                          login_motion: 'diagonal-beams',
                          tagline: '',
                          email_domain: null,
                        })}
                        size="sm"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold text-slate-100 truncate">
                            {t.name}
                          </h3>
                          <StatusBadge
                            label={`Plan ${t.plan}`}
                            variant={
                              t.plan === 'Escala'
                                ? 'indigo'
                                : t.plan === 'Pro'
                                  ? 'sky'
                                  : 'slate'
                            }
                          />
                          <StatusBadge
                            label={billingBadge.label}
                            variant={billingBadge.variant}
                          />
                          {t.workspace_mode === 'standalone' &&
                          t.standalone_addon_id === 'addon_growth_profit' ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-violet-500/15 border-violet-500/40 text-violet-300">
                              Solo EntonGrowth
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                                t.wa_connected
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                  : 'bg-slate-950 border-slate-800 text-slate-400'
                              }`}
                            >
                              {t.wa_connected ? 'WhatsApp En vivo' : 'WA Sandbox'}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 flex-wrap text-xs text-slate-400">
                          <span className="font-semibold text-slate-200 tabular-nums">
                            {t.monthly_price_cents > 0
                              ? `${formatMoneyFromCents(t.monthly_price_cents, t.billing_currency)} · ${CYCLE_LABELS[t.billing_cycle]}`
                              : 'Sin tarifa asignada'}
                          </span>
                          <span
                            className={
                              t.days_until_due !== null && t.days_until_due < 0
                                ? 'text-rose-400 font-semibold'
                                : t.days_until_due !== null &&
                                    t.days_until_due <= 7
                                  ? 'text-amber-300 font-semibold'
                                  : ''
                            }
                          >
                            {dueLabel}
                            {t.next_billing_at
                              ? ` (${t.next_billing_at.slice(0, 10)})`
                              : ''}
                          </span>
                          {t.last_paid_at && (
                            <span className="text-[11px] text-slate-500">
                              Últ. pago: {formatDateShort(t.last_paid_at)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <button
                        type="button"
                        onClick={() => openBillingModal(t)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-200 transition-colors"
                      >
                        <Banknote className="h-3.5 w-3.5" />
                        Registrar pago
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(t)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/40 text-xs font-medium text-slate-200 transition-colors"
                      >
                        <Settings2 className="h-3.5 w-3.5 text-indigo-400" />
                        Plan y límites
                      </button>
                      {waReminderHref && (
                        <a
                          href={waReminderHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-emerald-500/30 text-xs font-medium text-emerald-300 transition-colors"
                          title="Enviar recordatorio de renovación por WhatsApp"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          Cobrar WA
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenWorkspace(t)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Entrar
                      </button>
                    </div>
                  </div>

                  {/* Fila inferior: 5 medidores de uso real vs cuota del plan */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {[
                      {
                        label: 'Asesores',
                        text:
                          t.max_users > 0
                            ? `${t.active_users_count} / ${t.max_users}`
                            : `${t.active_users_count} / ∞`,
                        pct: pctOf(t.active_users_count, t.max_users),
                        tone: usageBarTone(t.active_users_count, t.max_users),
                        icon: Users,
                      },
                      {
                        label: 'Chats (30d)',
                        text:
                          t.max_monthly_conversations > 0
                            ? `${t.conversations_30d} / ${t.max_monthly_conversations}`
                            : `${t.conversations_30d} / ∞`,
                        pct: pctOf(
                          t.conversations_30d,
                          t.max_monthly_conversations
                        ),
                        tone: usageBarTone(
                          t.conversations_30d,
                          t.max_monthly_conversations
                        ),
                        icon: MessageCircle,
                      },
                      {
                        label: 'IA hoy',
                        text:
                          t.ai_daily_limit > 0
                            ? `${t.ai_used_today} / ${t.ai_daily_limit}`
                            : `${t.ai_used_today} / ∞`,
                        pct: pctOf(t.ai_used_today, t.ai_daily_limit),
                        tone: usageBarTone(t.ai_used_today, t.ai_daily_limit),
                        icon: Sparkles,
                      },
                      {
                        label: `R2 (${t.media_retention_days}d)`,
                        text:
                          t.max_storage_mb > 0
                            ? `${t.storage_mb} / ${t.max_storage_mb} MB`
                            : `${t.storage_mb} MB`,
                        pct: pctOf(t.storage_mb, t.max_storage_mb),
                        tone: usageBarTone(t.storage_mb, t.max_storage_mb),
                        icon: HardDrive,
                      },
                      {
                        label: 'Onboarding',
                        text: `${t.onboarding_completed}/${t.onboarding_total} (${t.onboarding_pct}%)`,
                        pct: t.onboarding_pct,
                        tone:
                          t.onboarding_pct === 100
                            ? 'bg-emerald-500'
                            : 'bg-indigo-500',
                        icon: CheckCircle2,
                      },
                    ].map((meter) => {
                      const MIcon = meter.icon;
                      return (
                        <div
                          key={meter.label}
                          className="p-2 rounded-xl bg-slate-950/75 border border-slate-800/80 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            <span className="inline-flex items-center gap-1 text-slate-400 truncate">
                              <MIcon className="h-3 w-3 shrink-0" />
                              {meter.label}
                            </span>
                            <span className="font-semibold tabular-nums text-slate-200 shrink-0">
                              {meter.text}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${meter.tone}`}
                              style={{ width: `${Math.max(3, meter.pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal 1: Editar Plan, Precio y Límites Reales del Tenant */}
      <Modal
        open={Boolean(editingTenant)}
        onClose={() => setEditingTenant(null)}
        title={`Plan y límites SaaS · ${editingTenant?.name ?? ''}`}
        subtitle="Controla asientos máximos, cuota diaria de IA, retención R2 y estado de suscripción."
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateSubMutation.mutate();
          }}
          className="space-y-4"
        >
          {/* Presets rápidos de 1 clic */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Plan y preset rápido (aplica límites sugeridos)
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['Prueba', 'Pro', 'Escala'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPresetToForm(p)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    editPlan === p
                      ? 'bg-indigo-600 border-indigo-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  Plan {p}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Tarifa ({editBillingCurrency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Moneda cobro
              </label>
              <select
                value={editBillingCurrency}
                onChange={(e) => setEditBillingCurrency(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="PEN">PEN (S/)</option>
                <option value="USD">USD ($)</option>
                <option value="MXN">MXN ($)</option>
                <option value="COP">COP ($)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Ciclo</label>
              <select
                value={editBillingCycle}
                onChange={(e) =>
                  setEditBillingCycle(e.target.value as BillingCycle)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="monthly">Mensual</option>
                <option value="quarterly">Trimestral</option>
                <option value="annual">Anual</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Estado cobro
              </label>
              <select
                value={editBillingStatus}
                onChange={(e) =>
                  setEditBillingStatus(e.target.value as BillingStatus)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="current">Al día (Activa)</option>
                <option value="trial">En prueba</option>
                <option value="past_due">Pago vencido (Aviso)</option>
                <option value="suspended">Suspendida (Bloqueo)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Fin de prueba
              </label>
              <input
                type="date"
                value={editTrialEnds}
                onChange={(e) => setEditTrialEnds(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Próximo vencimiento
              </label>
              <input
                type="date"
                value={editNextBilling}
                onChange={(e) => setEditNextBilling(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                WhatsApp cobranza
              </label>
              <input
                type="text"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                placeholder="+51 999 888 777"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
              Límites reales de recursos (0 = ilimitado)
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Máx. asesores
                </label>
                <input
                  type="number"
                  min={0}
                  value={editMaxUsers}
                  onChange={(e) => setEditMaxUsers(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Chats / mes
                </label>
                <input
                  type="number"
                  min={0}
                  value={editMaxConvs}
                  onChange={(e) => setEditMaxConvs(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Cuota IA / día
                </label>
                <input
                  type="number"
                  min={0}
                  value={editAiLimit}
                  onChange={(e) => setEditAiLimit(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  R2 (MB)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editMaxStorageMb}
                  onChange={(e) => setEditMaxStorageMb(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Retención R2 (d)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editRetentionDays}
                  onChange={(e) => setEditRetentionDays(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
            </div>
          </div>

          <label className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-indigo-200">
                Suite IA Escala (Pre-vendedor IA 24/7 + Auditoría Comercial IA)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {editPlan === 'Escala'
                  ? 'Incluido automáticamente en el Plan Escala.'
                  : 'Activa este override para habilitar la Suite IA en un cliente Prueba/Pro (upsell o demo).'}
              </p>
            </div>
            <input
              type="checkbox"
              checked={editPlan === 'Escala' || editAiSuiteOverride}
              disabled={editPlan === 'Escala'}
              onChange={(e) => setEditAiSuiteOverride(e.target.checked)}
              className="h-4 w-4 rounded border-slate-600 text-indigo-600 shrink-0"
            />
          </label>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              Notas privadas de agencia (opcional)
            </label>
            <input
              type="text"
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Ej. Incluye soporte WhatsApp prioritario y 2 capacitaciones."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          {editBillingStatus === 'suspended' && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              Al guardar en «Suspendida», los usuarios de esta empresa verán el aviso de renovación al intentar ingresar.
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setEditingTenant(null)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={updateSubMutation.isPending}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              {updateSubMutation.isPending
                ? 'Guardando...'
                : 'Guardar plan y límites'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal 2: Registrar Cobro SaaS + Historial de Pagos */}
      <Modal
        open={Boolean(billingTenant)}
        onClose={() => setBillingTenant(null)}
        title={`Cobranza SaaS · ${billingTenant?.name ?? ''}`}
        subtitle="Registra pagos recibidos por Yape/Plin/Transferencia, renueva vencimiento y reactiva la cuenta en 1 clic."
        size="lg"
      >
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              recordPayMutation.mutate();
            }}
            className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3"
          >
            <p className="text-xs font-semibold text-emerald-300">
              Registrar nuevo pago de suscripción
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Monto cobrado
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Moneda
                </label>
                <select
                  value={payCurrency}
                  onChange={(e) => setPayCurrency(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="PEN">PEN (S/)</option>
                  <option value="USD">USD ($)</option>
                  <option value="MXN">MXN ($)</option>
                  <option value="COP">COP ($)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Medio de pago
                </label>
                <select
                  value={payMethod}
                  onChange={(e) =>
                    setPayMethod(
                      e.target.value as (typeof BILLING_METHODS)[number]['id']
                    )
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
                >
                  {BILLING_METHODS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Periodo cubierto
                </label>
                <input
                  type="text"
                  required
                  value={payPeriod}
                  onChange={(e) => setPayPeriod(e.target.value)}
                  placeholder="Ej. Plan Pro · Ene 2027"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Nro. operación / Voucher (opcional)
                </label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Ej. Yape 992104 / BCP 4412"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={advanceCycle}
                  onChange={(e) => setAdvanceCycle(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-emerald-500"
                />
                Avanzar próximo vencimiento automáticamente y activar cuenta
              </label>
              <button
                type="submit"
                disabled={recordPayMutation.isPending}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shrink-0"
              >
                <Banknote className="h-3.5 w-3.5" />
                {recordPayMutation.isPending
                  ? 'Registrando...'
                  : 'Registrar pago'}
              </button>
            </div>
          </form>

          {/* Historial de pagos */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-200">
              Historial de cobros registrados
            </p>
            {paymentsLoading ? (
              <PanelSkeleton rows={2} />
            ) : (paymentsData?.payments ?? []).length === 0 ? (
              <p className="text-xs text-slate-400 p-3 rounded-xl bg-slate-950/60 border border-slate-800/80">
                Aún no hay cobros registrados para esta empresa.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {(paymentsData?.payments ?? []).map((p) => (
                  <div
                    key={p.id}
                    className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-100 truncate">
                        {p.period_label}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {formatDateShort(p.paid_at)} · {p.payment_method}
                        {p.reference_code ? ` · Ref: ${p.reference_code}` : ''}
                      </p>
                    </div>
                    <span className="font-bold tabular-nums text-emerald-400 shrink-0">
                      {formatMoneyFromCents(p.amount_cents, p.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};
