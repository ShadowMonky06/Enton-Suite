import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Copy,
  Globe,
  Layers,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { apiClient } from '../../lib/apiClient';
import {
  ADDONS_CATALOG,
  CORE_BASE_MODULES,
  CRM_MODULES_CATALOG,
} from '../../lib/modules';
import {
  AddonId,
  AddonStatus,
  AgencyTemplate,
  BusinessModel,
  CrmModuleId,
  WorkspaceMode,
} from '../../types/api';

export const AgencyTemplatesPage: React.FC = () => {
  const qc = useQueryClient();
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'exclusive'>(
    'all'
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AgencyTemplate | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [targetTenantId, setTargetTenantId] = useState('');
  const [businessModel, setBusinessModel] = useState<BusinessModel>('B2C');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('suite');
  const [standaloneAddonId, setStandaloneAddonId] =
    useState<AddonId>('addon_inbox');
  const [selectedModules, setSelectedModules] = useState<CrmModuleId[]>([
    ...CORE_BASE_MODULES,
  ]);
  const [addonStatuses, setAddonStatuses] = useState<
    Record<AddonId, AddonStatus>
  >({
    addon_inbox: 'active',
    addon_appointments: 'inactive',
    addon_catalog: 'active',
    addon_companies: 'inactive',
    addon_profitability: 'inactive',
    addon_growth_profit: 'inactive',
    addon_growth_capi: 'inactive',
    addon_growth_commissions: 'inactive',
    addon_growth_recommendations: 'inactive',
  });
  const [restrictReps, setRestrictReps] = useState(false);
  const [allowCsv, setAllowCsv] = useState(false);

  const { data: tplData, isLoading } = useQuery({
    queryKey: ['agency-templates'],
    queryFn: apiClient.getAgencyTemplates,
  });

  const { data: tenantsData } = useQuery({
    queryKey: ['agency-tenants'],
    queryFn: apiClient.getAgencyTenants,
  });

  const buildPayload = () => {
    const addons = ADDONS_CATALOG.map((a) => ({
      addon_id: a.id,
      status: addonStatuses[a.id] ?? 'inactive',
      billing_mode: (workspaceMode === 'standalone'
        ? 'standalone'
        : 'addon') as 'addon' | 'standalone',
    })).filter((a) => a.status !== 'inactive');

    return {
      name: name.trim(),
      description: description.trim(),
      target_tenant_id: targetTenantId || null,
      business_model: businessModel,
      workspace_mode: workspaceMode,
      standalone_addon_id:
        workspaceMode === 'standalone' ? standaloneAddonId : null,
      enabled_modules: selectedModules,
      addons,
      restrict_reps_to_own_records: restrictReps,
      allow_member_csv_export: allowCsv,
    };
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = buildPayload();
      if (editing) {
        await apiClient.patchAgencyTemplate(editing.id, payload);
      } else {
        await apiClient.createAgencyTemplate(payload);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agency-templates'] });
      setModalOpen(false);
      setEditing(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteAgencyTemplate(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agency-templates'] }),
  });

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setTargetTenantId('');
    setBusinessModel('B2C');
    setWorkspaceMode('suite');
    setStandaloneAddonId('addon_inbox');
    setSelectedModules([...CORE_BASE_MODULES, 'inbox', 'catalog']);
    setAddonStatuses({
      addon_inbox: 'active',
      addon_appointments: 'inactive',
      addon_catalog: 'active',
      addon_companies: 'inactive',
      addon_profitability: 'inactive',
      addon_growth_profit: 'inactive',
      addon_growth_capi: 'inactive',
      addon_growth_commissions: 'inactive',
      addon_growth_recommendations: 'inactive',
    });
    setRestrictReps(false);
    setAllowCsv(false);
    setModalOpen(true);
  };

  const openEdit = (tpl: AgencyTemplate, asDuplicate = false) => {
    setEditing(asDuplicate ? null : tpl);
    setName(asDuplicate ? `${tpl.name} (Copia)` : tpl.name);
    setDescription(tpl.description);
    setTargetTenantId(tpl.target_tenant_id ?? '');
    setBusinessModel(tpl.business_model);
    setWorkspaceMode(tpl.workspace_mode);
    setStandaloneAddonId(tpl.standalone_addon_id ?? 'addon_inbox');
    setSelectedModules([...tpl.enabled_modules]);

    const nextMap: Record<AddonId, AddonStatus> = {
      addon_inbox: 'inactive',
      addon_appointments: 'inactive',
      addon_catalog: 'inactive',
      addon_companies: 'inactive',
      addon_profitability: 'inactive',
      addon_growth_profit: 'inactive',
      addon_growth_capi: 'inactive',
      addon_growth_commissions: 'inactive',
      addon_growth_recommendations: 'inactive',
    };
    for (const a of tpl.addons) {
      nextMap[a.addon_id] = a.status;
    }
    setAddonStatuses(nextMap);
    setRestrictReps(tpl.restrict_reps_to_own_records);
    setAllowCsv(tpl.allow_member_csv_export);
    setModalOpen(true);
  };

  const toggleCoreModule = (mod: CrmModuleId) => {
    setSelectedModules((prev) => {
      if (prev.includes(mod)) {
        if (prev.length <= 1) return prev;
        return prev.filter((m) => m !== mod);
      }
      return [...prev, mod];
    });
  };

  const handleSetStandaloneAddon = (aid: AddonId) => {
    setStandaloneAddonId(aid);
    const meta = ADDONS_CATALOG.find((a) => a.id === aid);
    if (meta?.standaloneModules) {
      setSelectedModules([...meta.standaloneModules]);
    }
    const nextStatuses: Record<AddonId, AddonStatus> = {
      addon_inbox: 'inactive',
      addon_appointments: 'inactive',
      addon_catalog: 'inactive',
      addon_companies: 'inactive',
      addon_profitability: 'inactive',
      addon_growth_profit: 'inactive',
      addon_growth_capi: 'inactive',
      addon_growth_commissions: 'inactive',
      addon_growth_recommendations: 'inactive',
    };
    nextStatuses[aid] = 'active';
    setAddonStatuses(nextStatuses);
  };

  const templates = (tplData?.templates ?? []).filter((t) => {
    if (scopeFilter === 'global') return !t.target_tenant_id;
    if (scopeFilter === 'exclusive') return Boolean(t.target_tenant_id);
    return true;
  });

  const tenants = tenantsData?.tenants ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Plantillas de Negocio y Paquetes (Enton Suite)
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Crea plantillas con nombre personalizado (globales por rubro o exclusivas para un cliente) y edita las existentes en cualquier momento.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          Nueva plantilla personalizada
        </button>
      </div>

      {/* Filtros */}
      <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-1 overflow-x-auto no-scrollbar max-w-full">
        {(
          [
            { id: 'all', label: 'Todas' },
            { id: 'global', label: 'Globales (Reutilizables)' },
            { id: 'exclusive', label: 'Exclusivas de un cliente' },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setScopeFilter(f.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
              scopeFilter === f.id
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <p className="py-10 text-center text-xs text-slate-400">
          Cargando plantillas...
        </p>
      ) : templates.length === 0 ? (
        <p className="py-10 text-center text-xs text-slate-500">
          No hay plantillas en esta categoría.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {templates.map((tpl) => {
            const activeAddons = tpl.addons.filter((a) => a.status !== 'inactive');
            return (
              <div
                key={tpl.id}
                className="p-5 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col justify-between gap-4 hover:border-slate-700 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Layers className="h-4 w-4 text-indigo-400 shrink-0" />
                        <h3 className="text-sm font-bold text-slate-100">
                          {tpl.name}
                        </h3>
                      </div>
                      {tpl.description && (
                        <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                          {tpl.description}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          tpl.workspace_mode === 'standalone'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                        }`}
                      >
                        {tpl.workspace_mode === 'standalone'
                          ? 'Modo Standalone'
                          : `Enton Suite · ${tpl.business_model}`}
                      </span>
                      {tpl.target_tenant_name ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                          <Building2 className="h-2.5 w-2.5" />
                          Exclusiva: {tpl.target_tenant_name}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-400 border border-slate-700">
                          <Globe className="h-2.5 w-2.5" />
                          Plantilla Global
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Chips de módulos y add-ons */}
                  <div className="flex flex-wrap gap-1.5">
                    {tpl.enabled_modules.map((m) => {
                      const meta = CRM_MODULES_CATALOG.find((x) => x.id === m);
                      return (
                        <span
                          key={m}
                          className="px-2 py-0.5 rounded-md text-[10px] bg-slate-950 border border-slate-800 text-slate-300"
                        >
                          {meta?.label ?? m}
                        </span>
                      );
                    })}
                  </div>

                  {activeAddons.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {activeAddons.map((a) => {
                        const meta = ADDONS_CATALOG.find(
                          (x) => x.id === a.addon_id
                        );
                        return (
                          <span
                            key={a.addon_id}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                              meta?.family === 'growth'
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            }`}
                          >
                            {meta?.name ?? a.addon_id}
                            {a.status === 'trial' ? ' (Prueba)' : ''}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-800">
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    {tpl.restrict_reps_to_own_records && (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                        Anti-fuga activo
                      </>
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(tpl, false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(tpl, true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                      title="Duplicar plantilla"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `¿Eliminar la plantilla "${tpl.name}"? (No afecta a empresas ya creadas)`
                          )
                        ) {
                          deleteMutation.mutate(tpl.id);
                        }
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Crear / Editar Plantilla */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? `Editar plantilla · ${editing.name}`
            : 'Nueva plantilla personalizada'
        }
        subtitle="Ponle el nombre que prefieras y elige los módulos, Add-Ons y privacidad de este paquete."
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Nombre personalizado de la plantilla *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Clínica Aura · Plan VIP / Inmobiliaria B2C"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Alcance (Global o exclusiva para un cliente)
              </label>
              <select
                value={targetTenantId}
                onChange={(e) => setTargetTenantId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="">🌐 Plantilla Global (para cualquier negocio)</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    🏢 Exclusiva para: {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Descripción breve
            </label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ej. Paquete para clínicas con citas, inbox y reportes diarios."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Modo de entrega
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('suite')}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border ${
                    workspaceMode === 'suite'
                      ? 'bg-indigo-600 border-indigo-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  Enton Suite
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWorkspaceMode('standalone');
                    handleSetStandaloneAddon(standaloneAddonId);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border ${
                    workspaceMode === 'standalone'
                      ? 'bg-amber-600 border-amber-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  Standalone (1 Add-On)
                </button>
              </div>
            </div>

            {workspaceMode === 'suite' ? (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Modelo comercial
                </label>
                <select
                  value={businessModel}
                  onChange={(e) =>
                    setBusinessModel(e.target.value as BusinessModel)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="B2C">B2C (Principal)</option>
                  <option value="HYBRID">Híbrido (B2C + B2B)</option>
                  <option value="B2B">B2B Corporativo</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Producto Standalone principal
                </label>
                <select
                  value={standaloneAddonId}
                  onChange={(e) =>
                    handleSetStandaloneAddon(e.target.value as AddonId)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  {ADDONS_CATALOG.filter((a) => a.supportsStandalone).map(
                    (a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    )
                  )}
                </select>
              </div>
            )}
          </div>

          {/* Módulos Base */}
          <div>
            <p className="text-xs font-semibold text-slate-300 mb-2">
              Vistas Base de Enton Suite
            </p>
            <div className="flex flex-wrap gap-2">
              {CRM_MODULES_CATALOG.filter((m) => m.group === 'core').map(
                (mod) => {
                  const on = selectedModules.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleCoreModule(mod.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                        on
                          ? 'bg-indigo-500/20 border-indigo-500 text-indigo-200'
                          : 'bg-slate-950 border-slate-800 text-slate-500'
                      }`}
                    >
                      {mod.label}
                    </button>
                  );
                }
              )}
            </div>
          </div>

          {/* Add-Ons Comerciales y EntonGrowth */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              Add-Ons Comerciales y EntonGrowth incluidos
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ADDONS_CATALOG.map((addon) => {
                const st = addonStatuses[addon.id] ?? 'inactive';
                return (
                  <div
                    key={addon.id}
                    className="p-2.5 rounded-xl border border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-100 truncate">
                        {addon.name}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {addon.family === 'growth'
                          ? 'EntonGrowth Federado'
                          : 'Add-On Comercial'}
                      </p>
                    </div>
                    <select
                      value={st}
                      onChange={(e) =>
                        setAddonStatuses((prev) => ({
                          ...prev,
                          [addon.id]: e.target.value as AddonStatus,
                        }))
                      }
                      className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-100"
                    >
                      <option value="inactive">Inactivo</option>
                      <option value="trial">Prueba</option>
                      <option value="active">Activo</option>
                    </select>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Privacidad */}
          <div className="p-3 rounded-xl border border-slate-800 bg-slate-950/60 flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={restrictReps}
                onChange={(e) => setRestrictReps(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600"
              />
              Asesores solo ven sus propios registros (anti-fuga)
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowCsv}
                onChange={(e) => setAllowCsv(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600"
              />
              Permitir CSV a asesores
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              {saveMutation.isPending
                ? 'Guardando...'
                : editing
                  ? 'Guardar cambios'
                  : 'Crear plantilla'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
