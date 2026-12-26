import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookmarkPlus,
  Check,
  Eye,
  EyeOff,
  Layers,
  Puzzle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  ADDONS_CATALOG,
  CRM_MODULES_CATALOG,
  EXTENSIONS_CATALOG_META,
} from '../../lib/modules';
import {
  AddonId,
  AddonStatus,
  CrmModuleId,
  ExtensionId,
  Tenant,
  WorkspaceMode,
} from '../../types/api';

interface TenantModulesModalProps {
  tenant: Tenant | null;
  onClose: () => void;
}

export const TenantModulesModal: React.FC<TenantModulesModalProps> = ({
  tenant,
  onClose,
}) => {
  const qc = useQueryClient();
  const { activeTenantId, updateActiveTenant } = useAuth();
  const { toast } = useToast();

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('suite');
  const [standaloneAddonId, setStandaloneAddonId] = useState<AddonId>(
    'addon_profitability'
  );
  const [selectedCore, setSelectedCore] = useState<CrmModuleId[]>([]);
  const [addonStatuses, setAddonStatuses] = useState<
    Record<string, AddonStatus>
  >({
    addon_profitability: 'inactive',
    addon_appointments: 'inactive',
    addon_catalog: 'active',
    addon_companies: 'inactive',
  });
  const [extStatuses, setExtStatuses] = useState<
    Record<ExtensionId, AddonStatus>
  >({
    ext_entongrowth: 'inactive',
    ext_ai_agent: 'inactive',
    ext_pay: 'inactive',
    ext_retention: 'inactive',
    ext_invoicing: 'inactive',
  });
  const [restrictReps, setRestrictReps] = useState(false);
  const [allowCsvExport, setAllowCsvExport] = useState(false);

  // Guardar configuración actual como plantilla con nombre personalizado
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplExclusive, setNewTplExclusive] = useState(true);
  const [tplSavedMsg, setTplSavedMsg] = useState<string | null>(null);

  const { data: tenantAddonsData } = useQuery({
    queryKey: ['agency-tenant-addons', tenant?.id],
    queryFn: () => apiClient.getTenantAddons(tenant!.id),
    enabled: Boolean(tenant?.id),
  });

  const { data: templatesData } = useQuery({
    queryKey: ['agency-templates'],
    queryFn: apiClient.getAgencyTemplates,
    enabled: Boolean(tenant?.id),
  });

  useEffect(() => {
    if (!tenantAddonsData) return;
    setWorkspaceMode(tenantAddonsData.workspace_mode);
    setStandaloneAddonId(
      tenantAddonsData.standalone_addon_id ?? 'addon_profitability'
    );
    setSelectedCore(
      tenantAddonsData.enabled_modules.filter((m) =>
        CRM_MODULES_CATALOG.some((c) => c.id === m && c.group === 'core')
      )
    );
    const nextAddons: Record<string, AddonStatus> = {
      addon_profitability: 'inactive',
      addon_appointments: 'inactive',
      addon_catalog: 'inactive',
      addon_companies: 'inactive',
    };
    for (const a of tenantAddonsData.addons) {
      nextAddons[a.addon_id] = a.status;
    }
    setAddonStatuses(nextAddons);

    const nextExts: Record<ExtensionId, AddonStatus> = {
      ext_entongrowth: tenantAddonsData.enabled_modules.includes('growth')
        ? 'active'
        : 'inactive',
      ext_ai_agent: 'inactive',
      ext_pay: 'inactive',
      ext_retention: 'inactive',
      ext_invoicing: 'inactive',
    };
    for (const e of tenantAddonsData.extensions ?? []) {
      nextExts[e.extension_id] = e.status;
    }
    setExtStatuses(nextExts);
    setRestrictReps(tenantAddonsData.restrict_reps_to_own_records);
    setAllowCsvExport(tenantAddonsData.allow_member_csv_export);
  }, [tenantAddonsData]);

  const isGrowthStandalone =
    workspaceMode === 'standalone' &&
    standaloneAddonId === 'addon_growth_profit';

  const computeEffectiveModules = (): CrmModuleId[] => {
    if (isGrowthStandalone) {
      return ['growth', 'settings'];
    }
    const set = new Set<CrmModuleId>(selectedCore);
    // Bandeja siempre estándar en Enton Suite
    if (workspaceMode === 'suite') {
      set.add('inbox');
    }
    for (const meta of ADDONS_CATALOG) {
      const st = addonStatuses[meta.id];
      if (st === 'active' || st === 'trial') {
        set.add(meta.moduleId);
      }
    }
    if (
      extStatuses.ext_entongrowth === 'active' ||
      extStatuses.ext_entongrowth === 'trial'
    ) {
      set.add('growth');
    }
    if (set.size === 0) set.add('dashboard');
    return Array.from(set);
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.patchTenantAddons(tenant!.id, {
        workspace_mode: workspaceMode,
        standalone_addon_id:
          workspaceMode === 'standalone' ? standaloneAddonId : null,
        enabled_modules: computeEffectiveModules(),
        addons: ADDONS_CATALOG.map((a) => ({
          addon_id: a.id,
          status: addonStatuses[a.id] ?? 'inactive',
          billing_mode: workspaceMode === 'standalone' ? 'standalone' : 'addon',
        })),
        extensions: EXTENSIONS_CATALOG_META.map((ext) => ({
          extension_id: ext.id,
          status:
            isGrowthStandalone && ext.id === 'ext_entongrowth'
              ? 'active'
              : (extStatuses[ext.id] ?? 'inactive'),
        })),
        restrict_reps_to_own_records: restrictReps,
        allow_member_csv_export: allowCsvExport,
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      qc.invalidateQueries({ queryKey: ['agency-saas-overview'] });
      qc.invalidateQueries({ queryKey: ['agency-tenant-addons', tenant?.id] });
      qc.invalidateQueries({ queryKey: ['extensions-catalog'] });
      if (activeTenantId === tenant?.id) {
        updateActiveTenant({
          enabled_modules: res.enabled_modules,
          workspace_mode: res.workspace_mode,
          standalone_addon_id:
            res.workspace_mode === 'standalone' ? standaloneAddonId : null,
          restrict_reps_to_own_records: restrictReps,
          allow_member_csv_export: allowCsvExport,
        });
        qc.invalidateQueries({ queryKey: ['workspace-config'] });
      }
      toast({
        title: 'Plan modular actualizado',
        description: `${tenant?.name} ahora tiene ${res.enabled_modules.length} vistas activas.`,
      });
      onClose();
    },
  });

  const applyTemplateMutation = useMutation({
    mutationFn: (templateId: string) =>
      apiClient.patchTenantAddons(tenant!.id, {
        apply_template_id: templateId,
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      qc.invalidateQueries({ queryKey: ['agency-tenant-addons', tenant?.id] });
      if (activeTenantId === tenant?.id) {
        updateActiveTenant({
          enabled_modules: res.enabled_modules,
          workspace_mode: res.workspace_mode,
        });
        qc.invalidateQueries({ queryKey: ['workspace-config'] });
      }
      toast({ title: 'Plantilla aplicada correctamente' });
    },
  });

  const saveAsTemplateMutation = useMutation({
    mutationFn: () =>
      apiClient.createAgencyTemplate({
        name: newTplName.trim(),
        description: newTplExclusive
          ? `Plantilla personalizada exclusiva para ${tenant?.name}`
          : `Plantilla creada desde la configuración de ${tenant?.name}`,
        target_tenant_id: newTplExclusive ? tenant!.id : null,
        business_model: tenant?.business_model ?? 'B2C',
        workspace_mode: workspaceMode,
        standalone_addon_id:
          workspaceMode === 'standalone' ? standaloneAddonId : null,
        enabled_modules: computeEffectiveModules(),
        addons: ADDONS_CATALOG.filter(
          (a) => addonStatuses[a.id] && addonStatuses[a.id] !== 'inactive'
        ).map((a) => ({
          addon_id: a.id,
          status: addonStatuses[a.id],
          billing_mode: workspaceMode === 'standalone' ? 'standalone' : 'addon',
        })),
        restrict_reps_to_own_records: restrictReps,
        allow_member_csv_export: allowCsvExport,
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['agency-templates'] });
      setTplSavedMsg(`Plantilla "${res.name}" guardada.`);
      setNewTplName('');
      setSaveTplOpen(false);
    },
  });

  const toggleCore = (id: CrmModuleId) => {
    if (id === 'inbox' && workspaceMode === 'suite') return;
    setSelectedCore((prev) =>
      prev.includes(id)
        ? prev.length <= 1
          ? prev
          : prev.filter((m) => m !== id)
        : [...prev, id]
    );
  };

  const toggleAddon = (id: AddonId) => {
    setAddonStatuses((prev) => ({
      ...prev,
      [id]:
        prev[id] === 'active' || prev[id] === 'trial' ? 'inactive' : 'active',
    }));
  };

  const toggleExtension = (id: ExtensionId) => {
    setExtStatuses((prev) => ({
      ...prev,
      [id]:
        prev[id] === 'active' || prev[id] === 'trial' ? 'inactive' : 'active',
    }));
  };

  const coreCatalog = CRM_MODULES_CATALOG.filter((m) => m.group === 'core');
  const templates = templatesData?.templates ?? [];

  return (
    <Modal
      open={Boolean(tenant)}
      onClose={onClose}
      size="xl"
      title={`Plan Modular, Add-Ons y Extensiones · ${tenant?.name ?? ''}`}
      subtitle="Base Estándar (con Bandeja siempre incluida) + Add-Ons independientes (como Rentabilidad) + Extensiones nativas (como EntonGrowth)."
    >
      <div className="space-y-5">
        {/* 0. Modo de Producto: Enton Suite (CRM completo) vs Solo EntonGrowth (Producto Independiente) */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-violet-400" />
              Modo de Producto Activo
            </span>
            <span className="text-[11px] text-slate-400">
              Puedes hacer upgrade a Enton Suite cuando el cliente quiera CRM sin perder datos.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setWorkspaceMode('suite');
                if (selectedCore.length === 0) {
                  setSelectedCore([
                    'dashboard',
                    'inbox',
                    'pipeline',
                    'contacts',
                    'reports',
                    'tasks',
                    'settings',
                  ]);
                }
              }}
              className={`p-3 rounded-xl border text-left transition-colors ${
                !isGrowthStandalone
                  ? 'border-indigo-500 bg-indigo-500/15'
                  : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-100">
                  Enton Suite (CRM + Módulos)
                </span>
                {!isGrowthStandalone && (
                  <StatusBadge label="Activo" variant="indigo" />
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                CRM estándar completo (Bandeja, Embudo, Contactos, Reportes) + Add-Ons + EntonGrowth opcional.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setWorkspaceMode('standalone');
                setStandaloneAddonId('addon_growth_profit');
                setExtStatuses((prev) => ({ ...prev, ext_entongrowth: 'active' }));
              }}
              className={`p-3 rounded-xl border text-left transition-colors ${
                isGrowthStandalone
                  ? 'border-violet-500 bg-violet-500/15'
                  : 'border-slate-800 bg-slate-900/70 hover:border-violet-500/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-100">
                  Solo EntonGrowth (Standalone)
                </span>
                {isGrowthStandalone && (
                  <StatusBadge label="Activo" variant="indigo" />
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                Experiencia 100% dedicada a EntonGrowth (Meta Ads, CAPI, Ganancias, LTA, Acciones) con Configuración limpia sin CRM.
              </p>
            </button>
          </div>
        </div>

        {isGrowthStandalone ? (
          <div className="p-4 rounded-xl bg-violet-500/10 border border-violet-500/30 space-y-2 text-xs text-slate-200">
            <p className="font-semibold text-violet-300">
              Qué verá este cliente al ingresar (Modo Solo EntonGrowth):
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-300 list-disc pl-4">
              <li>Aterriza directo en Resumen y Metas de EntonGrowth</li>
              <li>Menú lateral nativo EntonGrowth (sin Bandeja, Embudo ni CRM)</li>
              <li>Meta CAPI / EMQ, Anuncios y Videos, Ganancias y Cohortes LTA</li>
              <li>Acciones Sugeridas IA (P1 → P4) y Metas/Comisiones</li>
              <li>Configuración adaptada: Meta CAPI/Ads, Webhook Tienda Externa, Equipo y Clave</li>
              <li>Enton Mascota / Simulador y gestión SaaS desde tu panel de Agencia</li>
            </ul>
          </div>
        ) : (
        <>
        {/* Plantillas editables */}
        <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-indigo-400" />
              Aplicar una Plantilla de Negocio
            </span>
            <button
              type="button"
              onClick={() => {
                setNewTplName(`Plan ${tenant?.name ?? 'Cliente'}`);
                setSaveTplOpen((v) => !v);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-300 hover:text-indigo-200"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Guardar actual como plantilla
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                disabled={applyTemplateMutation.isPending}
                onClick={() => applyTemplateMutation.mutate(tpl.id)}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-slate-900 border border-slate-800 hover:border-indigo-500/50 text-slate-200 transition-colors"
              >
                {tpl.name}
                {tpl.target_tenant_id ? ' ★' : ''}
              </button>
            ))}
          </div>

          {saveTplOpen && (
            <div className="pt-2.5 border-t border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                value={newTplName}
                onChange={(e) => setNewTplName(e.target.value)}
                placeholder="Nombre de la plantilla..."
                className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
              />
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 shrink-0">
                <input
                  type="checkbox"
                  checked={newTplExclusive}
                  onChange={(e) => setNewTplExclusive(e.target.checked)}
                />
                Exclusiva de este cliente
              </label>
              <button
                type="button"
                disabled={!newTplName.trim() || saveAsTemplateMutation.isPending}
                onClick={() => saveAsTemplateMutation.mutate()}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                Guardar
              </button>
            </div>
          )}
          {tplSavedMsg && (
            <p className="text-[11px] text-emerald-400">{tplSavedMsg}</p>
          )}
        </div>

        {/* 1. Base Estándar (Bandeja siempre incluida) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              1. Base Estándar de Enton Suite
            </p>
            <StatusBadge label="Bandeja siempre estándar" variant="emerald" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {coreCatalog.map((mod) => {
              const active =
                selectedCore.includes(mod.id) ||
                (mod.id === 'inbox' && workspaceMode === 'suite');
              const locked = mod.id === 'inbox' && workspaceMode === 'suite';
              return (
                <button
                  key={mod.id}
                  type="button"
                  disabled={locked}
                  onClick={() => toggleCore(mod.id)}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    active
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-slate-800 bg-slate-950/60 opacity-65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">
                      {mod.label}
                    </span>
                    {active ? (
                      <Eye className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5 line-clamp-1">
                    {mod.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Add-Ons Independientes (separados de las Extensiones!) */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
            2. Add-Ons Independientes (sin requerir ninguna Extensión)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {ADDONS_CATALOG.map((addon) => {
              const st = addonStatuses[addon.id] ?? 'inactive';
              const active = st === 'active' || st === 'trial';
              return (
                <button
                  key={addon.id}
                  type="button"
                  onClick={() => toggleAddon(addon.id)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    active
                      ? 'border-sky-500/45 bg-sky-500/10'
                      : 'border-slate-800 bg-slate-950/60 opacity-75 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">
                      {addon.name}
                    </span>
                    <StatusBadge
                      label={active ? 'Activo' : 'Inactivo'}
                      variant={active ? 'sky' : 'slate'}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    {addon.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Extensiones Oficiales (EntonGrowth nativo + futuras extensiones) */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
            <Puzzle className="h-3.5 w-3.5" />
            3. Extensiones de Enton Suite (nativas, sin servidores externos)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {EXTENSIONS_CATALOG_META.map((ext) => {
              const st = extStatuses[ext.id] ?? 'inactive';
              const active = st === 'active' || st === 'trial';
              return (
                <button
                  key={ext.id}
                  type="button"
                  disabled={!ext.available}
                  onClick={() => toggleExtension(ext.id)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    !ext.available
                      ? 'border-slate-800/70 bg-slate-950/40 opacity-60 cursor-not-allowed'
                      : active
                        ? 'border-indigo-500/50 bg-indigo-500/15'
                        : 'border-slate-800 bg-slate-950/60 hover:border-indigo-500/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                      {ext.name}
                    </span>
                    <StatusBadge
                      label={
                        !ext.available
                          ? 'Bajo cotización'
                          : active
                            ? 'Activa'
                            : 'Inactiva'
                      }
                      variant={
                        !ext.available
                          ? 'slate'
                          : active
                            ? 'indigo'
                            : 'slate'
                      }
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    {ext.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Privacidad Anti-Fuga */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800">
          <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={restrictReps}
              onChange={(e) => setRestrictReps(e.target.checked)}
            />
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
            <span>Asesores solo ven sus propios registros (anti-fuga)</span>
          </label>
          <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={allowCsvExport}
              onChange={(e) => setAllowCsvExport(e.target.checked)}
            />
            <span>Permitir exportación CSV a asesores</span>
          </label>
        </div>
        </>
        )}

        <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-800">
          <p className="text-[11px] text-slate-400">
            Vistas activas resultantes:{' '}
            <strong className="text-slate-100">
              {computeEffectiveModules().length}
            </strong>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              <Check className="h-3.5 w-3.5" />
              {saveMutation.isPending ? 'Guardando...' : 'Guardar plan'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
