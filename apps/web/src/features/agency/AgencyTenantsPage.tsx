import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  ExternalLink,
  Layers,
  LayoutGrid,
  Palette,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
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
import { getSafeBrandGradientButtonStyle } from '../../lib/contrast';
import {
  BUSINESS_MODEL_META,
  formatMoneyFromCents,
} from '../../lib/formatters';
import { isGrowthStandaloneTenant } from '../../lib/modules';
import { BusinessModel, Tenant, TenantPlan, TenantStatus } from '../../types/api';
import { TenantBrandingModal } from './TenantBrandingModal';
import { TenantModulesModal } from './TenantModulesModal';

type StatusFilter = 'all' | 'active' | 'trial' | 'suspended';

export const AgencyTenantsPage: React.FC = () => {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { selectTenantWorkspace } = useAuth();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [brandingTenant, setBrandingTenant] = useState<Tenant | null>(null);
  const [modulesTenant, setModulesTenant] = useState<Tenant | null>(null);

  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Comercio y Servicios B2C');
  const [currency, setCurrency] = useState('USD');
  const [plan, setPlan] = useState<TenantPlan>('Pro');
  const [initialStatus, setInitialStatus] = useState<TenantStatus>('active');
  const [businessModel, setBusinessModel] = useState<BusinessModel>('B2C');
  const [productMode, setProductMode] = useState<'suite' | 'growth_standalone'>(
    'suite'
  );
  const [templateId, setTemplateId] = useState('');
  const [emailDomain, setEmailDomain] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['agency-tenants'],
    queryFn: apiClient.getAgencyTenants,
  });

  const { data: templatesData } = useQuery({
    queryKey: ['agency-templates'],
    queryFn: apiClient.getAgencyTemplates,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createAgencyTenant({
        name,
        industry,
        currency,
        plan,
        status: initialStatus,
        business_model: businessModel,
        workspace_mode:
          productMode === 'growth_standalone' ? 'standalone' : 'suite',
        standalone_addon_id:
          productMode === 'growth_standalone' ? 'addon_growth_profit' : null,
        email_domain: emailDomain.trim() || null,
        template_id:
          productMode === 'growth_standalone' ? null : templateId || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      qc.invalidateQueries({ queryKey: ['agency-saas-overview'] });
      toast({
        title:
          productMode === 'growth_standalone'
            ? 'Empresa «Solo EntonGrowth» creada'
            : 'Empresa cliente creada',
        description:
          productMode === 'growth_standalone'
            ? `${name} quedó lista en modo independiente EntonGrowth (sin CRM).`
            : `${name} está lista con su configuración y branding.`,
      });
      setCreateOpen(false);
      setName('');
      setEmailDomain('');
      setTemplateId('');
      setInitialStatus('active');
      setBusinessModel('B2C');
      setProductMode('suite');
    },
    onError: (err: Error) =>
      toast({ title: 'No se pudo crear la empresa', description: err.message, variant: 'error' }),
  });

  const statusMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      name: string;
      status: TenantStatus;
    }) => apiClient.patchAgencyTenant(id, { status }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      qc.invalidateQueries({ queryKey: ['agency-saas-overview'] });
      qc.invalidateQueries({ queryKey: ['agency-users'] });
      toast({
        title:
          vars.status === 'active'
            ? 'Empresa marcada como Activa'
            : vars.status === 'trial'
              ? 'Empresa pasada a En prueba'
              : 'Empresa marcada como Inactiva (Suspendida)',
        description:
          vars.status === 'suspended'
            ? `${vars.name} · Sesiones de sus usuarios revocadas.`
            : vars.name,
        variant: vars.status === 'suspended' ? 'info' : 'success',
      });
    },
    onError: (err: Error) =>
      toast({
        title: 'No se pudo actualizar el estado',
        description: err.message,
        variant: 'error',
      }),
  });

  const tenants = data?.tenants ?? [];
  const activeCount = tenants.filter((t) => t.status === 'active').length;
  const trialCount = tenants.filter((t) => t.status === 'trial').length;
  const suspendedCount = tenants.filter((t) => t.status === 'suspended').length;
  const totalOpenPipeline = tenants.reduce(
    (sum, t) => sum + Number(t.open_pipeline_cents ?? 0),
    0
  );
  const totalContacts = tenants.reduce(
    (sum, t) => sum + Number(t.contacts_count ?? 0),
    0
  );
  const totalUsers = tenants.reduce(
    (sum, t) => sum + Number(t.active_users_count ?? 0),
    0
  );
  const templatesCount = templatesData?.templates.length ?? 0;

  const filteredTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.industry.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q)
      );
    });
  }, [tenants, search, statusFilter]);

  const handleOpenWorkspace = (tenant: Tenant) => {
    selectTenantWorkspace(tenant);
    navigate(isGrowthStandaloneTenant(tenant) ? '/growth/overview' : '/');
  };

  const renderStatusSelect = (tenant: Tenant) => {
    const toneClass =
      tenant.status === 'active'
        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
        : tenant.status === 'trial'
          ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
          : 'bg-rose-500/15 border-rose-500/35 text-rose-300';
    return (
      <select
        aria-label={`Estado de ${tenant.name}`}
        disabled={statusMutation.isPending}
        value={tenant.status}
        onChange={(e) => {
          const next = e.target.value as TenantStatus;
          if (next === tenant.status) return;
          statusMutation.mutate({
            id: tenant.id,
            name: tenant.name,
            status: next,
          });
        }}
        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors ${toneClass}`}
      >
        <option value="active" className="bg-slate-900 text-slate-100">
          Activa
        </option>
        <option value="trial" className="bg-slate-900 text-slate-100">
          En prueba
        </option>
        <option value="suspended" className="bg-slate-900 text-slate-100">
          Inactiva
        </option>
      </select>
    );
  };

  return (
    <div className="space-y-5">
      {/* 4 KPI Cards unificadas estilo EntonGrowth */}
      {isLoading ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <KpiCard
            label="Empresas Activas"
            value={`${activeCount} / ${tenants.length}`}
            sublabel={`${trialCount} en prueba · ${suspendedCount} inactivas`}
            accent="indigo"
            icon={<Building2 className="h-4 w-4" />}
          />
          <KpiCard
            label="Leads y Clientes"
            value={totalContacts.toLocaleString('es-PE')}
            sublabel={`${totalUsers} asesores activos en cartera`}
            icon={<Users className="h-4 w-4" />}
          />
          <KpiCard
            label="Pipeline Abierto (Cartera)"
            value={formatMoneyFromCents(totalOpenPipeline, 'USD')}
            valueClassName="text-emerald-400"
            sublabel="Suma de negocios activos multi-empresa"
            accent="emerald"
            icon={<TrendingUp className="h-4 w-4" />}
          />
          <KpiCard
            label="Plantillas Configuradas"
            value={templatesCount}
            sublabel="Globales y exclusivas por rubro"
            icon={<Layers className="h-4 w-4" />}
            onClick={() => navigate('/agency/templates')}
          />
        </div>
      )}

      {/* Contenedor principal de empresas: barra de búsqueda + filtros + tabla (desktop) / cards (móvil) */}
      <section className="surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 overflow-hidden">
        <div className="p-4 border-b border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search
              className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Buscar empresa o rubro"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar empresa o rubro..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950/90 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filtrar empresas por estado"
              className="inline-flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-lg p-1"
            >
              {(
                [
                  { id: 'all', label: 'Todas' },
                  { id: 'active', label: 'Activas' },
                  { id: 'trial', label: 'En prueba' },
                  { id: 'suspended', label: 'Inactivas' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  aria-pressed={statusFilter === f.id}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    statusFilter === f.id
                      ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shadow-sm transition-colors"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Nueva empresa
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="p-4">
            <PanelSkeleton rows={4} />
          </div>
        ) : filteredTenants.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={<Building2 className="h-5 w-5" />}
              title="No se encontraron empresas"
              description="Ajusta los filtros de búsqueda o crea una nueva empresa cliente desde una plantilla."
              action={
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nueva empresa
                </button>
              }
            />
          </div>
        ) : (
          <>
            {/* Vista Tabla Desktop (paridad exacta con 15_agencia_empresas_activos.png) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/60 border-b border-slate-800/80 text-slate-400 text-[11px]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Empresa</th>
                    <th className="px-3 py-3 font-medium">Plan / Modelo</th>
                    <th className="px-3 py-3 font-medium">Estado</th>
                    <th className="px-3 py-3 font-medium text-right">Usuarios</th>
                    <th className="px-3 py-3 font-medium text-right">Módulos</th>
                    <th className="px-3 py-3 font-medium text-right">Leads</th>
                    <th className="px-3 py-3 font-medium text-right">Embudo</th>
                    <th className="px-4 py-3 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredTenants.map((tenant) => {
                    const brand = tenantToActiveBrand(tenant);
                    const isSuspended = tenant.status === 'suspended';
                    const modelMeta =
                      BUSINESS_MODEL_META[tenant.business_model ?? 'B2C'];
                    return (
                      <tr
                        key={tenant.id}
                        className="hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <CompanyBrandEmblem brand={brand} size="sm" />
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-100 truncate">
                                {tenant.name}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {tenant.industry} · {tenant.currency}
                                {tenant.workspace_mode === 'standalone'
                                  ? ' · Standalone'
                                  : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <StatusBadge label={tenant.plan} variant="indigo" />
                            {isGrowthStandaloneTenant(tenant) ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-violet-500/15 border-violet-500/40 text-violet-300">
                                Solo EntonGrowth
                              </span>
                            ) : (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${modelMeta.className}`}
                              >
                                {modelMeta.shortLabel}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3.5">
                          {renderStatusSelect(tenant)}
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums text-slate-200">
                          {tenant.active_users_count ?? 0}
                        </td>
                        <td className="px-3 py-3.5 text-right">
                          <StatusBadge
                            label={`${tenant.enabled_modules?.length ?? 0}`}
                            variant="emerald"
                          />
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums text-slate-200">
                          {tenant.contacts_count ?? 0}
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums font-semibold text-emerald-400">
                          {formatMoneyFromCents(
                            tenant.open_pipeline_cents,
                            tenant.currency
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setModulesTenant(tenant)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950/90 border border-slate-800 hover:border-indigo-500/40 text-slate-200 text-[11px] font-medium transition-colors"
                              title="Configurar módulos y Add-Ons"
                            >
                              <LayoutGrid className="h-3.5 w-3.5 text-indigo-400" />
                              Módulos
                            </button>
                            <button
                              type="button"
                              onClick={() => setBrandingTenant(tenant)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950/90 border border-slate-800 hover:border-indigo-500/40 text-slate-200 text-[11px] font-medium transition-colors"
                              title="Branding y enlace de acceso"
                            >
                              <Palette className="h-3.5 w-3.5 text-slate-400" />
                              Marca
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenWorkspace(tenant)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition-colors"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Ver panel
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                statusMutation.mutate({
                                  id: tenant.id,
                                  name: tenant.name,
                                  status: isSuspended ? 'active' : 'suspended',
                                })
                              }
                              aria-label={
                                isSuspended
                                  ? `Activar ${tenant.name}`
                                  : `Pausar ${tenant.name}`
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                                isSuspended
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/20'
                              }`}
                            >
                              {isSuspended ? (
                                <>
                                  <PlayCircle className="h-3.5 w-3.5" /> Activar
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="h-3.5 w-3.5" /> Pausar
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Vista Tarjetas Móvil (Mobile-first sin scroll horizontal forzado) */}
            <div className="md:hidden divide-y divide-slate-800/80">
              {filteredTenants.map((tenant) => {
                const brand = tenantToActiveBrand(tenant);
                const isSuspended = tenant.status === 'suspended';
                const btnStyle = getSafeBrandGradientButtonStyle(
                  tenant.brand_primary,
                  tenant.brand_secondary
                );
                return (
                  <div key={tenant.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CompanyBrandEmblem brand={brand} size="sm" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-100 truncate">
                            {tenant.name}
                          </p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {tenant.industry} · {tenant.plan}
                            {isGrowthStandaloneTenant(tenant)
                              ? ' · Solo EntonGrowth'
                              : ''}
                          </p>
                        </div>
                      </div>
                      {renderStatusSelect(tenant)}
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2 rounded-lg bg-slate-950/75 border border-slate-800/80">
                        <p className="text-[10px] text-slate-400">Equipo</p>
                        <p className="text-xs font-semibold tabular-nums text-slate-100 mt-0.5">
                          {tenant.active_users_count ?? 0}
                        </p>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-950/75 border border-slate-800/80">
                        <p className="text-[10px] text-slate-400">Leads</p>
                        <p className="text-xs font-semibold tabular-nums text-slate-100 mt-0.5">
                          {tenant.contacts_count ?? 0}
                        </p>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-950/75 border border-slate-800/80">
                        <p className="text-[10px] text-slate-400">Embudo</p>
                        <p className="text-xs font-semibold tabular-nums text-emerald-400 mt-0.5 truncate">
                          {formatMoneyFromCents(
                            tenant.open_pipeline_cents,
                            tenant.currency
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenWorkspace(tenant)}
                        className="flex-1 h-10 inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold"
                        style={btnStyle}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Ver panel
                      </button>
                      <button
                        type="button"
                        onClick={() => setModulesTenant(tenant)}
                        aria-label={`Módulos de ${tenant.name}`}
                        className="h-10 w-10 inline-flex items-center justify-center rounded-lg bg-slate-800 border border-slate-700 text-indigo-300"
                      >
                        <LayoutGrid className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setBrandingTenant(tenant)}
                        aria-label={`Branding de ${tenant.name}`}
                        className="h-10 w-10 inline-flex items-center justify-center rounded-lg bg-slate-800 border border-slate-700 text-slate-200"
                      >
                        <Palette className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          statusMutation.mutate({
                            id: tenant.id,
                            name: tenant.name,
                            status: isSuspended ? 'active' : 'suspended',
                          })
                        }
                        aria-label={isSuspended ? 'Activar' : 'Pausar'}
                        className="h-10 w-10 inline-flex items-center justify-center rounded-lg bg-slate-800 border border-slate-700"
                      >
                        {isSuspended ? (
                          <PlayCircle className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <PauseCircle className="h-4 w-4 text-amber-400" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Modal Crear Tenant */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nueva empresa cliente"
        subtitle="Elige si esta empresa vende a consumidores finales (B2C), empresas (B2B) o ambos (Híbrido)."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="tenant-name"
              className="block text-xs text-slate-400 mb-1"
            >
              Nombre comercial *
            </label>
            <input
              id="tenant-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Clínica Estética Vital / Lumia Store"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>

          <div>
            <span className="block text-xs text-slate-400 mb-1.5">
              Producto contratado
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={productMode === 'suite'}
                onClick={() => setProductMode('suite')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  productMode === 'suite'
                    ? 'border-indigo-500 bg-indigo-500/15'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <p className="text-xs font-semibold text-slate-100">
                  Enton Suite (CRM Completo)
                </p>
                <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                  Bandeja WhatsApp, Embudo, Contactos, Reportes + Add-Ons y EntonGrowth opcional.
                </p>
              </button>
              <button
                type="button"
                aria-pressed={productMode === 'growth_standalone'}
                onClick={() => setProductMode('growth_standalone')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  productMode === 'growth_standalone'
                    ? 'border-violet-500 bg-violet-500/15'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <p className="text-xs font-semibold text-slate-100">
                  Solo EntonGrowth (Independiente)
                </p>
                <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                  Meta Ads, CAPI/EMQ, Ganancias por Producto, Cohortes LTA y Acciones IA (sin CRM).
                </p>
              </button>
            </div>
          </div>

          {productMode === 'suite' && (
          <div>
            <span className="block text-xs text-slate-400 mb-1.5">
              Modelo de venta del cliente
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(['B2C', 'HYBRID', 'B2B'] as BusinessModel[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={businessModel === m}
                  onClick={() => setBusinessModel(m)}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    businessModel === m
                      ? 'border-indigo-500 bg-indigo-500/15'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-100">
                    {BUSINESS_MODEL_META[m].shortLabel}
                    {m === 'B2C' ? ' ★' : ''}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                    {m === 'B2C'
                      ? 'Personas / WhatsApp'
                      : m === 'HYBRID'
                        ? 'Personas + Empresas'
                        : 'Empresas / Cuentas'}
                  </p>
                </button>
              ))}
            </div>
          </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="tenant-industry"
                className="block text-xs text-slate-400 mb-1"
              >
                Industria
              </label>
              <input
                id="tenant-industry"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="tenant-domain"
                className="block text-xs text-slate-400 mb-1"
              >
                Dominio de correo (branding auto)
              </label>
              <input
                id="tenant-domain"
                value={emailDomain}
                onChange={(e) => setEmailDomain(e.target.value)}
                placeholder="techcorp.pe"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="tenant-plan"
                className="block text-xs text-slate-400 mb-1"
              >
                Plan
              </label>
              <select
                id="tenant-plan"
                value={plan}
                onChange={(e) => {
                  const nextPlan = e.target.value as TenantPlan;
                  setPlan(nextPlan);
                  setInitialStatus(nextPlan === 'Prueba' ? 'trial' : 'active');
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="Prueba">Prueba</option>
                <option value="Crece">Crece</option>
                <option value="Escala">Escala</option>
                <option value="Ascensión">Ascensión</option>
                <option value="Pro">Pro (Legacy)</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="tenant-status"
                className="block text-xs text-slate-400 mb-1"
              >
                Estancia inicial
              </label>
              <select
                id="tenant-status"
                value={initialStatus}
                onChange={(e) =>
                  setInitialStatus(e.target.value as TenantStatus)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="active">Activa</option>
                <option value="trial">En prueba</option>
                <option value="suspended">Inactiva</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="tenant-currency"
                className="block text-xs text-slate-400 mb-1"
              >
                Moneda
              </label>
              <select
                id="tenant-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="USD">USD</option>
                <option value="PEN">PEN</option>
                <option value="COP">COP</option>
                <option value="MXN">MXN</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
          </div>

          {productMode === 'suite' && (
          <div>
            <label
              htmlFor="tenant-template"
              className="block text-xs text-slate-400 mb-1"
            >
              Plantilla de Negocio (módulos, Add-Ons y campos del rubro)
            </label>
            <select
              id="tenant-template"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            >
              <option value="">Configuración estándar según modelo</option>
              {(templatesData?.templates ?? []).map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} (
                  {tpl.workspace_mode === 'standalone'
                    ? 'Standalone'
                    : tpl.business_model}
                  )
                </option>
              ))}
            </select>
          </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {createMutation.isPending ? 'Creando...' : 'Crear empresa'}
            </button>
          </div>
        </form>
      </Modal>

      <TenantBrandingModal
        key={brandingTenant?.id ?? 'closed'}
        tenant={brandingTenant}
        onClose={() => setBrandingTenant(null)}
      />

      <TenantModulesModal
        tenant={modulesTenant}
        onClose={() => setModulesTenant(null)}
      />
    </div>
  );
};
