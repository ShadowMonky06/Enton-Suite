import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  Copy,
  FileText,
  GitBranch,
  HardDrive,
  KeyRound,
  Layers,
  MessageCircle,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Tag as TagIcon,
  Trash2,
  TrendingUp,
  UserPlus,
  Users,
  Webhook,
  Zap,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { ChangePasswordForm } from '../../components/security/ChangePasswordForm';
import { MetaGrowthConfigPanel } from '../growth/MetaGrowthConfigPanel';
import { WorkflowsPanel } from '../workflows/WorkflowsPanel';
import { InstagramMetaPanel } from './InstagramMetaPanel';
import { NotificationPreferencesPanel } from './NotificationPreferencesPanel';
import { WhatsAppMetaPanel } from './WhatsAppMetaPanel';
import { WhatsAppTemplatesPanel } from './WhatsAppTemplatesPanel';
import { SlaBusinessHoursCard } from './SlaBusinessHoursCard';
import { AiPresellerCard } from './AiPresellerCard';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/apiClient';
import {
  getTenantEnabledModules,
  isGrowthStandaloneTenant,
} from '../../lib/modules';
import {
  CustomFieldType,
  InboxChannel,
  StageType,
  TenantChannelConfig,
} from '../../types/api';

type SettingsTab =
  | 'pipeline'
  | 'team'
  | 'fields'
  | 'whatsapp'
  | 'channels'
  | 'growth'
  | 'workflows'
  | 'webhooks'
  | 'notifications'
  | 'security';

interface DraftStage {
  id?: string;
  name: string;
  color: string;
  probability_pct: number;
  stage_type: StageType;
  rotting_days: number;
}

export const SettingsPage: React.FC = () => {
  const qc = useQueryClient();
  const { user, activeTenant } = useAuth();
  const navigate = useNavigate();
  const { section: rawSection } = useParams<{ section?: string }>();
  const canManage =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';
  const growthEnabled = getTenantEnabledModules(activeTenant).has('growth');
  const isGrowthStandalone = isGrowthStandaloneTenant(activeTenant);
  const currency = activeTenant?.currency || 'PEN';

  const rawTab: SettingsTab = isGrowthStandalone
    ? rawSection === 'team' && canManage
      ? 'team'
      : rawSection === 'notifications'
        ? 'notifications'
        : rawSection === 'security'
          ? 'security'
          : canManage
            ? 'growth'
            : 'notifications'
    : rawSection === 'team' ||
        rawSection === 'fields' ||
        rawSection === 'whatsapp' ||
        rawSection === 'channels' ||
        (rawSection === 'growth' && growthEnabled) ||
        rawSection === 'workflows' ||
        rawSection === 'webhooks' ||
        rawSection === 'notifications' ||
        rawSection === 'security'
      ? rawSection
      : 'pipeline';

  const tab: SettingsTab =
    !canManage &&
    (rawTab === 'whatsapp' ||
      rawTab === 'channels' ||
      rawTab === 'growth' ||
      rawTab === 'workflows' ||
      rawTab === 'webhooks')
      ? 'security'
      : rawTab;

  const setTab = (next: SettingsTab) => {
    navigate(`/settings/${next}`);
  };
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [waSubTab, setWaSubTab] = useState<'connection' | 'templates'>(
    'connection'
  );

  // --- Queries ---
  const { data: pipelinesData } = useQuery({
    queryKey: ['pipelines'],
    queryFn: apiClient.getPipelines,
    enabled: !isGrowthStandalone,
  });
  const { data: tagsData } = useQuery({
    queryKey: ['tags'],
    queryFn: apiClient.getTags,
    enabled: !isGrowthStandalone,
  });
  const { data: teamData } = useQuery({
    queryKey: ['team-all'],
    queryFn: () => apiClient.getTeam(true),
    enabled: tab === 'team',
  });
  const { data: channelsData } = useQuery({
    queryKey: ['settings-channels'],
    queryFn: apiClient.getSettingsChannels,
    enabled: canManage && (tab === 'channels' || tab === 'whatsapp'),
  });
  const { data: quickRepliesData } = useQuery({
    queryKey: ['quick-replies'],
    queryFn: apiClient.getQuickReplies,
    enabled: canManage && tab === 'channels',
  });
  const { data: mediaStatsData } = useQuery({
    queryKey: ['media-storage-stats'],
    queryFn: apiClient.getMediaStorageStats,
    enabled: canManage && tab === 'channels',
  });
  const updateRetentionMutation = useMutation({
    mutationFn: (days: number) => apiClient.updateMediaRetention(days),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['media-storage-stats'] });
    },
  });
  const { data: automationData } = useQuery({
    queryKey: ['settings-automation'],
    queryFn: apiClient.getSettingsAutomation,
    enabled:
      canManage &&
      (tab === 'growth' ||
        tab === 'channels' ||
        tab === 'webhooks' ||
        tab === 'team' ||
        tab === 'pipeline'),
  });
  const { data: customFieldsData } = useQuery({
    queryKey: ['custom-fields-admin'],
    queryFn: () => apiClient.getCustomFields(),
    enabled: tab === 'fields',
  });

  // --- Pipeline & Tags State ---
  const activePipeline = pipelinesData?.pipelines[0] ?? null;
  const [stagesDraft, setStagesDraft] = useState<DraftStage[]>([]);
  const [stageNotice, setStageNotice] = useState<string | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#6366f1');

  // --- Team State ---
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [mName, setMName] = useState('');
  const [mEmail, setMEmail] = useState('');
  const [mPwd, setMPwd] = useState('');
  const [mRole, setMRole] = useState<'CLIENT_OWNER' | 'CLIENT_MEMBER'>(
    'CLIENT_MEMBER'
  );
  const [mRoleLabel, setMRoleLabel] = useState('Asesor Comercial');
  const [mError, setMError] = useState<string | null>(null);

  // --- Channels & Quick Replies State ---
  const [editingChannel, setEditingChannel] =
    useState<TenantChannelConfig | null>(null);
  const [chProvider, setChProvider] =
    useState<TenantChannelConfig['provider']>('SANDBOX');
  const [chStatus, setChStatus] =
    useState<TenantChannelConfig['status']>('sandbox');
  const [chDisplayName, setChDisplayName] = useState('');
  const [chExternalId, setChExternalId] = useState('');
  const [chAccessToken, setChAccessToken] = useState('');
  const [chApiKey, setChApiKey] = useState('');
  const [chFromEmail, setChFromEmail] = useState('');
  const [chOutboundUrl, setChOutboundUrl] = useState('');

  const [qrShortcut, setQrShortcut] = useState('');
  const [qrTitle, setQrTitle] = useState('');
  const [qrBody, setQrBody] = useState('');
  const [qrChannel, setQrChannel] = useState<'ALL' | InboxChannel>('ALL');

  // --- Custom Fields State ---
  const [cfEntity, setCfEntity] = useState<'contact' | 'deal'>('contact');
  const [cfLabel, setCfLabel] = useState('');
  const [cfType, setCfType] = useState<CustomFieldType>('text');
  const [cfOptionsText, setCfOptionsText] = useState('');
  const [cfRequired, setCfRequired] = useState(false);

  // --- Webhooks & Marketing Bridge State ---
  const [convUrl, setConvUrl] = useState('');
  const [convSecret, setConvSecret] = useState('');
  const [autoMsg, setAutoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (activePipeline) {
      setStagesDraft(
        activePipeline.stages.map((s) => ({
          id: s.id,
          name: s.name,
          color: s.color,
          probability_pct: s.probability_pct,
          stage_type: s.stage_type,
          rotting_days: Number(s.rotting_days ?? 0),
        }))
      );
    }
  }, [activePipeline]);

  useEffect(() => {
    if (automationData?.automation) {
      setConvUrl(automationData.automation.conversion_webhook_url);
    }
  }, [automationData]);

  // --- Mutations ---
  const createCustomFieldMutation = useMutation({
    mutationFn: () =>
      apiClient.createCustomField({
        entity_type: cfEntity,
        label: cfLabel,
        field_type: cfType,
        options:
          cfType === 'select'
            ? cfOptionsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
        required: cfRequired,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custom-fields-admin'] });
      qc.invalidateQueries({ queryKey: ['workspace-config'] });
      setCfLabel('');
      setCfOptionsText('');
      setCfRequired(false);
    },
  });

  const deleteCustomFieldMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteCustomField(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custom-fields-admin'] });
      qc.invalidateQueries({ queryKey: ['workspace-config'] });
    },
  });

  const saveStagesMutation = useMutation({
    mutationFn: () =>
      apiClient.replacePipelineStages(activePipeline!.id, stagesDraft),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pipelines'] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setStageError(null);
      setStageNotice('Etapas del embudo guardadas correctamente.');
      window.setTimeout(() => setStageNotice(null), 3500);
    },
    onError: (err: Error) => {
      setStageNotice(null);
      setStageError(err.message);
    },
  });

  const createTagMutation = useMutation({
    mutationFn: () =>
      apiClient.createTag({ name: newTagName, color: newTagColor }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tags'] });
      setNewTagName('');
    },
  });

  const deleteTagMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteTag(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tags'] }),
  });

  const createMemberMutation = useMutation({
    mutationFn: () =>
      apiClient.createTeamMember({
        name: mName,
        email: mEmail,
        password: mPwd,
        role: mRole,
        role_label: mRoleLabel,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['team-all'] });
      qc.invalidateQueries({ queryKey: ['team-active'] });
      setMemberModalOpen(false);
      setMName('');
      setMEmail('');
      setMPwd('');
      setMError(null);
    },
    onError: (err: Error) => setMError(err.message),
  });

  const toggleMemberMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiClient.patchTeamMember(id, { active }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['team-all'] });
      qc.invalidateQueries({ queryKey: ['team-active'] });
    },
  });

  const saveChannelMutation = useMutation({
    mutationFn: () =>
      apiClient.patchSettingsChannel(editingChannel!.channel, {
        provider: chProvider,
        status: chStatus,
        display_name: chDisplayName,
        external_id: chExternalId || null,
        config: {
          access_token: chAccessToken || undefined,
          api_key: chApiKey || undefined,
          from_email: chFromEmail,
          outbound_webhook_url: chOutboundUrl,
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      setEditingChannel(null);
    },
  });

  const createQuickReplyMutation = useMutation({
    mutationFn: () =>
      apiClient.createQuickReply({
        shortcut: qrShortcut,
        title: qrTitle,
        body: qrBody,
        channel: qrChannel,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quick-replies'] });
      setQrShortcut('');
      setQrTitle('');
      setQrBody('');
    },
  });

  const deleteQuickReplyMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteQuickReply(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quick-replies'] }),
  });

  const saveAutomationMutation = useMutation({
    mutationFn: (
      payload: Parameters<typeof apiClient.patchSettingsAutomation>[0]
    ) => apiClient.patchSettingsAutomation(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-automation'] });
      setConvSecret('');
      setAutoMsg('Configuración guardada.');
      window.setTimeout(() => setAutoMsg(null), 3000);
    },
  });

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const openChannelEditor = (ch: TenantChannelConfig) => {
    setEditingChannel(ch);
    setChProvider(ch.provider);
    setChStatus(ch.status);
    setChDisplayName(ch.display_name);
    setChExternalId(ch.external_id || '');
    setChFromEmail(ch.from_email || '');
    setChOutboundUrl(ch.outbound_webhook_url || '');
    setChAccessToken('');
    setChApiKey('');
  };

  const moveStage = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= stagesDraft.length) return;
    const copy = [...stagesDraft];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    setStagesDraft(copy);
  };

  const apiBase = apiClient.baseUrl;
  const tenantSlug =
    automationData?.tenant_slug || channelsData?.tenant_slug || 'tu-empresa';

  const SECTION_HEADERS: Record<
    SettingsTab,
    { title: string; subtitle: string }
  > = {
    pipeline: {
      title: 'Configuración · Embudo y Etiquetas',
      subtitle:
        'Personaliza etapas comerciales, alertas de estancamiento (rotting) y etiquetas del workspace.',
    },
    team: {
      title: 'Configuración · Equipo y Privacidad Anti-Fuga',
      subtitle:
        'Administra asesores, propietarios y reglas de visibilidad de leads o exportación CSV.',
    },
    fields: {
      title: 'Configuración · Campos Personalizados del Rubro',
      subtitle:
        'Agrega atributos propios para tus contactos y oportunidades según tu industria.',
    },
    whatsapp: {
      title: 'Configuración · WhatsApp Business',
      subtitle:
        'Gestiona la conexión oficial de Meta Cloud API, crea y edita plantillas WABA, y prepara la transición a Meta Tech Provider.',
    },
    channels: {
      title: 'Configuración · Otros Canales y Respuestas Rápidas',
      subtitle:
        'Configura Instagram DM, correo electrónico, almacenamiento multimedia y atajos de respuesta rápida (/).',
    },
    growth: {
      title: 'Configuración · EntonGrowth (Meta CAPI y Meta Ads)',
      subtitle:
        'Conecta Meta Conversions API for Business Messaging y Meta Marketing API con sincronización diaria por Cron.',
    },
    webhooks: {
      title: 'Configuración · Webhooks y Automatización',
      subtitle:
        'Configura la entrada de leads con reparto Round-Robin y webhooks de conversión.',
    },
    notifications: {
      title: 'Configuración · Notificaciones y App Instalable (PWA)',
      subtitle:
        'Elige qué leads, alertas SLA, confirmaciones y automatizaciones te notifican en escritorio y por Push móvil.',
    },
    security: {
      title: 'Configuración · Seguridad y Contraseña',
      subtitle:
        'Actualiza tu contraseña con validación fuerte y revoca sesiones abiertas en otros dispositivos.',
    },
    workflows: {
      title: 'Configuración · Flujos de Trabajo (Workflows)',
      subtitle:
        'Automatiza mensajes WhatsApp, plantillas oficiales de Meta, links de seguimiento y tareas por evento del CRM.',
    },
  };

  return (
    <div
      className={`space-y-6 ${
        tab === 'workflows' ? 'max-w-none' : 'max-w-[1440px] mx-auto'
      }`}
    >
      <div>
        <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
          {SECTION_HEADERS[tab].title}
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          {SECTION_HEADERS[tab].subtitle}
        </p>
      </div>

      {/* Selector compacto solo en pantallas pequeñas (< lg); en escritorio la navegación vive en el sidebar contextual */}
      <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 border-b border-slate-800 max-w-full">
        {(isGrowthStandalone
          ? [
              ...(canManage
                ? [
                    {
                      id: 'growth' as const,
                      label: 'Meta CAPI, Ads y Tienda',
                      icon: TrendingUp,
                    },
                    { id: 'team' as const, label: 'Equipo', icon: Users },
                  ]
                : []),
              {
                id: 'notifications' as const,
                label: 'Notificaciones',
                icon: Bell,
              },
              { id: 'security' as const, label: 'Seguridad', icon: KeyRound },
            ]
          : [
              { id: 'pipeline' as const, label: 'Embudo y Etiquetas', icon: Sliders },
              { id: 'team' as const, label: 'Equipo y Privacidad', icon: Users },
              { id: 'fields' as const, label: 'Campos del Rubro', icon: SlidersHorizontal },
              ...(canManage
                ? [
                    {
                      id: 'whatsapp' as const,
                      label: 'WhatsApp',
                      icon: MessageCircle,
                    },
                    {
                      id: 'channels' as const,
                      label: 'Otros Canales',
                      icon: MessageSquare,
                    },
                  ]
                : []),
              ...(canManage && growthEnabled
                ? [{ id: 'growth' as const, label: 'EntonGrowth', icon: TrendingUp }]
                : []),
              ...(canManage
                ? [
                    { id: 'workflows' as const, label: 'Flujos', icon: GitBranch },
                    { id: 'webhooks' as const, label: 'Webhooks', icon: Webhook },
                  ]
                : []),
              {
                id: 'notifications' as const,
                label: 'Notificaciones',
                icon: Bell,
              },
              { id: 'security' as const, label: 'Seguridad', icon: KeyRound },
            ]
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
                tab === item.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: EMBUDO, ETIQUETAS Y CLAVE */}
      {tab === 'pipeline' && (
        <div className="space-y-6">
          <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Etapas del Embudo ({activePipeline?.name || 'Ventas'})
                </h2>
                <p className="text-xs text-slate-400">
                  Define orden, color, probabilidad de cierre (forecast) y tipo de etapa.
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() =>
                    setStagesDraft((prev) => [
                      ...prev,
                      {
                        name: 'Nueva etapa',
                        color: '#6366f1',
                        probability_pct: 40,
                        stage_type: 'open',
                        rotting_days: 3,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Añadir etapa
                </button>
              )}
            </div>

            <div className="space-y-2">
              {stagesDraft.map((stg, idx) => (
                <div
                  key={stg.id || `new-${idx}`}
                  className="grid grid-cols-12 gap-2 items-center p-3 sm:p-2.5 rounded-xl bg-slate-950/70 border border-slate-800"
                >
                  <div className="col-span-2 sm:col-span-1 flex justify-center">
                    <input
                      type="color"
                      disabled={!canManage}
                      value={stg.color}
                      onChange={(e) =>
                        setStagesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, color: e.target.value } : item
                          )
                        )
                      }
                      className="h-7 w-7 rounded bg-transparent cursor-pointer"
                    />
                  </div>
                  <div className="col-span-10 sm:col-span-3">
                    <input
                      disabled={!canManage}
                      value={stg.name}
                      onChange={(e) =>
                        setStagesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, name: e.target.value } : item
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className="block sm:hidden text-[10px] text-slate-500 mb-0.5">
                      Probabilidad %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canManage}
                      title="Probabilidad %"
                      value={stg.probability_pct}
                      onChange={(e) =>
                        setStagesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  probability_pct: Math.min(
                                    100,
                                    Math.max(0, Number(e.target.value) || 0)
                                  ),
                                }
                              : item
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className="block sm:hidden text-[10px] text-slate-500 mb-0.5">
                      Días estancado
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      disabled={!canManage || stg.stage_type !== 'open'}
                      title="Días máx. antes de marcar estancado (0 = sin alerta)"
                      placeholder="Días estanc."
                      value={stg.stage_type === 'open' ? stg.rotting_days : 0}
                      onChange={(e) =>
                        setStagesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  rotting_days: Math.max(
                                    0,
                                    Number(e.target.value) || 0
                                  ),
                                }
                              : item
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 disabled:opacity-40"
                    />
                  </div>
                  <div className="col-span-7 sm:col-span-2">
                    <select
                      disabled={!canManage}
                      value={stg.stage_type}
                      onChange={(e) =>
                        setStagesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  stage_type: e.target.value as StageType,
                                }
                              : item
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                    >
                      <option value="open">Abierta</option>
                      <option value="won">Ganada</option>
                      <option value="lost">Perdida</option>
                    </select>
                  </div>
                  <div className="col-span-5 sm:col-span-2 flex items-center justify-end gap-1">
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => moveStage(idx, -1)}
                          className="p-1 text-slate-400 hover:text-slate-100"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveStage(idx, 1)}
                          className="p-1 text-slate-400 hover:text-slate-100"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStagesDraft((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {stageNotice && (
              <p className="text-xs text-emerald-400">{stageNotice}</p>
            )}
            {stageError && <p className="text-xs text-rose-400">{stageError}</p>}

            {canManage && activePipeline && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saveStagesMutation.isPending}
                  onClick={() => saveStagesMutation.mutate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  <Save className="h-3.5 w-3.5" />
                  Guardar etapas
                </button>
              </div>
            )}
          </section>

          <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
            <div className="flex items-center gap-2">
              <TagIcon className="h-4 w-4 text-indigo-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Etiquetas del Workspace
              </h2>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTagName.trim()) return;
                createTagMutation.mutate();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="color"
                value={newTagColor}
                onChange={(e) => setNewTagColor(e.target.value)}
                className="h-9 w-10 rounded-lg bg-slate-950 border border-slate-800"
              />
              <input
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder="Ej. Clienta VIP, Urgente, Renovación..."
                className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
              <button
                type="submit"
                disabled={createTagMutation.isPending}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Crear
              </button>
            </form>

            <div className="flex flex-wrap gap-2">
              {(tagsData?.tags ?? []).map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium border"
                  style={{
                    borderColor: `${t.color}55`,
                    backgroundColor: `${t.color}18`,
                    color: t.color,
                  }}
                >
                  {t.name}
                  <button
                    type="button"
                    onClick={() => deleteTagMutation.mutate(t.id)}
                    className="opacity-70 hover:opacity-100"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB NOTIFICACIONES Y APP PWA */}
      {tab === 'notifications' && <NotificationPreferencesPanel />}

      {/* TAB 6: SEGURIDAD Y CONTRASEÑA */}
      {tab === 'security' && <ChangePasswordForm />}

      {/* TAB 7: CONFIGURACIÓN DE ENTONGROWTH (Meta CAPI, Meta Ads y Webhook de Tienda Externa) */}
      {tab === 'growth' && growthEnabled && (
        <div className="space-y-6">
          <MetaGrowthConfigPanel canManage={canManage} currency={currency} />

          {canManage && automationData && (
            <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Webhook className="h-4 w-4 text-sky-400" />
                  Webhook de Pedidos de Tienda Externa (Shopify / WooCommerce / Tiendanube / API)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Envía tus pedidos pagados desde cualquier tienda web para medir ventas reales, rentabilidad por SKU y disparar Meta CAPI automáticamente sin depender de un CRM.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">
                      Endpoint POST
                    </p>
                    <code className="text-xs text-indigo-300 break-all">
                      {apiBase}/api/v1/webhooks/growth-orders/{tenantSlug}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'growth-order-url',
                        `${apiBase}/api/v1/webhooks/growth-orders/${tenantSlug}`
                      )
                    }
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedKey === 'growth-order-url' ? 'Copiado' : 'Copiar'}
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">
                      Header: X-Webhook-Secret
                    </p>
                    <code className="text-xs text-emerald-300 break-all">
                      {automationData.automation.lead_webhook_secret}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'growth-order-sec',
                        automationData.automation.lead_webhook_secret
                      )
                    }
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedKey === 'growth-order-sec' ? 'Copiado' : 'Copiar'}
                  </button>
                </div>

                <details className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 text-xs">
                  <summary className="cursor-pointer font-medium text-slate-300">
                    Ver formato JSON esperado del pedido (para Shopify / Make / n8n)
                  </summary>
                  <pre className="mt-2.5 text-[11px] text-slate-300 overflow-x-auto font-mono leading-relaxed">{`{
  "order_id": "ORD-1042",
  "channel": "META",
  "total_amount": 149.90,
  "currency": "${currency}",
  "customer_email": "cliente@correo.com",
  "customer_phone": "+51999888777",
  "items": [
    { "sku": "PANT-NEG-M", "product_name": "Track Pant Negro M", "quantity": 1, "unit_price": 149.90, "unit_cost": 55.00, "shipping_cost": 10.00 }
  ]
}`}</pre>
                </details>
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: EQUIPO COMERCIAL & ROUND-ROBIN */}
      {tab === 'team' && (
        <div className="space-y-5">
          {!isGrowthStandalone && (
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Asignación automática Round-Robin
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Reparte equitativamente cada lead nuevo (de webhooks, WhatsApp o CSV) entre todos los asesores activos.
              </p>
            </div>
            {canManage && automationData && (
              <button
                type="button"
                onClick={() =>
                  saveAutomationMutation.mutate({
                    round_robin_enabled:
                      !automationData.automation.round_robin_enabled,
                  })
                }
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  automationData.automation.round_robin_enabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {automationData.automation.round_robin_enabled
                  ? 'Activo (Reparto automático)'
                  : 'Desactivado (Manual)'}
              </button>
            )}
          </div>
          )}

          {/* Seguridad Anti-Fuga de Cartera (solo aplica a CRM Enton Suite) */}
          {!isGrowthStandalone && canManage && automationData && (
            <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Seguridad Anti-Fuga de Cartera
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-100">
                      Asesores solo ven sus propios registros
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Oculta leads, negocios, chats y búsquedas de otros asesores.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      saveAutomationMutation.mutate({
                        restrict_reps_to_own_records:
                          !automationData.automation.restrict_reps_to_own_records,
                      })
                    }
                    className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                      automationData.automation.restrict_reps_to_own_records
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {automationData.automation.restrict_reps_to_own_records
                      ? 'Activado'
                      : 'Desactivado'}
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-100">
                      Permitir exportar CSV a asesores
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Recomendado desactivado para proteger la base completa.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      saveAutomationMutation.mutate({
                        allow_member_csv_export:
                          !automationData.automation.allow_member_csv_export,
                      })
                    }
                    className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                      automationData.automation.allow_member_csv_export
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {automationData.automation.allow_member_csv_export
                      ? 'Permitido'
                      : 'Bloqueado'}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">
              Asesores y Propietarios ({teamData?.members.length ?? 0})
            </h3>
            {canManage && (
              <button
                type="button"
                onClick={() => setMemberModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Agregar asesor
              </button>
            )}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800/80">
            {(teamData?.members ?? []).map((m) => (
              <div
                key={m.id}
                className="p-4 flex items-center justify-between gap-3 flex-wrap"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-100">
                    {m.name}
                  </p>
                  <p className="text-xs text-slate-400">
                    {m.email} · {m.role === 'CLIENT_OWNER' ? 'Propietario' : 'Asesor'} ({m.role_label})
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      m.active
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    }`}
                  >
                    {m.active ? 'Activo' : 'Inactivo'}
                  </span>
                  {canManage && m.id !== user?.id && (
                    <button
                      type="button"
                      onClick={() =>
                        toggleMemberMutation.mutate({
                          id: m.id,
                          active: !m.active,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                    >
                      {m.active ? 'Desactivar' : 'Activar'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: CAMPOS PERSONALIZADOS DEL RUBRO */}
      {tab === 'fields' && (
        <div className="space-y-5">
          {canManage && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!cfLabel.trim()) return;
                createCustomFieldMutation.mutate();
              }}
              className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-3"
            >
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Nuevo Campo Personalizado
                </h2>
                <p className="text-xs text-slate-400">
                  Adapta las fichas de Contactos y Negocios a tu industria (ej. Tipo de piel, Sede, Distrito, Alergias, ERP actual).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
                  value={cfEntity}
                  onChange={(e) =>
                    setCfEntity(e.target.value as 'contact' | 'deal')
                  }
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="contact">En Contactos / Leads</option>
                  <option value="deal">En Negocios / Ventas</option>
                </select>
                <input
                  required
                  value={cfLabel}
                  onChange={(e) => setCfLabel(e.target.value)}
                  placeholder="Nombre del campo (ej. Sede preferida)"
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
                <select
                  value={cfType}
                  onChange={(e) => setCfType(e.target.value as CustomFieldType)}
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="text">Texto</option>
                  <option value="number">Número</option>
                  <option value="select">Lista desplegable</option>
                  <option value="date">Fecha</option>
                  <option value="boolean">Sí / No</option>
                </select>
              </div>
              {cfType === 'select' && (
                <input
                  value={cfOptionsText}
                  onChange={(e) => setCfOptionsText(e.target.value)}
                  placeholder="Opciones separadas por coma: Miraflores, San Isidro, Surco"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              )}
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfRequired}
                    onChange={(e) => setCfRequired(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950 text-indigo-600"
                  />
                  Campo obligatorio
                </label>
                <button
                  type="submit"
                  disabled={createCustomFieldMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  Crear campo
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800/80">
            {(customFieldsData?.custom_fields ?? []).length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Aún no hay campos personalizados creados para esta empresa.
              </p>
            ) : (
              (customFieldsData?.custom_fields ?? []).map((cf) => (
                <div
                  key={cf.id}
                  className="p-4 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                        {cf.entity_type === 'contact' ? 'Contacto' : 'Negocio'}
                      </span>
                      <p className="text-sm font-semibold text-slate-100">
                        {cf.label}
                      </p>
                      <span className="text-[10px] text-slate-500 font-mono">
                        ({cf.field_type})
                      </span>
                    </div>
                    {cf.options.length > 0 && (
                      <p className="text-[11px] text-slate-400 mt-1">
                        Opciones: {cf.options.join(' · ')}
                      </p>
                    )}
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => deleteCustomFieldMutation.mutate(cf.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB DEDICADO: WHATSAPP BUSINESS (CLOUD API, PLANTILLAS Y TECH PROVIDER) */}
      {tab === 'whatsapp' && (() => {
        const waChannel =
          (channelsData?.channels ?? []).find(
            (c) => c.channel === 'WHATSAPP'
          ) ?? null;
        const waConnected =
          waChannel?.provider === 'WHATSAPP_CLOUD' &&
          waChannel?.status === 'connected';

        return (
          <div className="space-y-5">
            {/* Sub-navegación del módulo WhatsApp Business */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-2 rounded-2xl border border-slate-800 bg-slate-900/70">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setWaSubTab('connection')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    waSubTab === 'connection'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  Conexión Cloud API y Tech Provider
                </button>
                <button
                  type="button"
                  onClick={() => setWaSubTab('templates')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    waSubTab === 'templates'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Plantillas (Crear y Editar)
                </button>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border self-start sm:self-center ${
                  waConnected
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    waConnected ? 'bg-emerald-400' : 'bg-slate-500'
                  }`}
                />
                {waConnected
                  ? waChannel?.display_phone_number || 'Cloud API Conectado'
                  : 'Modo Sandbox / Pendiente'}
              </span>
            </div>

            {waSubTab === 'connection' && (
              <div className="space-y-5">
                {/* Tarjeta de arquitectura preparada para Meta Tech Provider / Embedded Signup */}
                <div className="rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-indigo-950/40 via-slate-900/80 to-emerald-950/25 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                        <Layers className="h-3 w-3" />
                        Arquitectura Meta Tech Provider
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Modo actual: Credenciales Directas (BYO WABA)
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Listo para migrar a Embedded Signup (Tech Provider)
                    </h3>
                    <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
                      Este espacio centraliza el WABA, número oficial, webhooks con firma HMAC-SHA256 y gestión de plantillas por empresa. Cuando actives tu app como Meta Tech Provider, el alta de nuevos clientes pasará a ser con un solo clic vía Embedded Signup sin perder plantillas ni historial.
                    </p>
                  </div>
                  <div className="shrink-0 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setWaSubTab('templates')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition-colors"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                      Gestionar plantillas
                    </button>
                  </div>
                </div>

                <WhatsAppMetaPanel
                  channel={waChannel}
                  tenantSlug={tenantSlug}
                  apiBase={apiBase}
                  canManage={canManage}
                />
              </div>
            )}

            {waSubTab === 'templates' && (
              <WhatsAppTemplatesPanel
                channel={waChannel}
                canManage={canManage}
              />
            )}
          </div>
        );
      })()}

      {/* TAB 3: OTROS CANALES DE BANDEJA & RESPUESTAS RÁPIDAS */}
      {tab === 'channels' && (
        <div className="space-y-6">
          {/* Acceso rápido al módulo dedicado de WhatsApp Business */}
          <div className="p-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <MessageCircle className="h-4 w-4 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  WhatsApp Business ahora tiene su propio apartado
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Administra Meta Cloud API, crea y edita plantillas oficiales y prepara Embedded Signup en el módulo dedicado de WhatsApp Business.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTab('whatsapp')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shrink-0 transition-colors"
            >
              Ir a WhatsApp Business
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Conexión Oficial Real Instagram DM (Meta Messaging API) */}
          <InstagramMetaPanel
            channel={
              (channelsData?.channels ?? []).find(
                (c) => c.channel === 'INSTAGRAM'
              ) ?? null
            }
            tenantSlug={tenantSlug}
            apiBase={apiBase}
            canManage={canManage}
          />

          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Canales de la Bandeja de Entrada
              </h2>
              <p className="text-xs text-slate-400">
                Funciona listo en modo Sandbox y cuando ingreses credenciales reales (WhatsApp Cloud API, Resend Email o Webhook) despachará mensajes en vivo.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(channelsData?.channels ?? []).map((ch) => (
                <div
                  key={ch.id}
                  className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-100">
                        {ch.display_name || ch.channel}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Canal: {ch.channel} · Proveedor: {ch.provider}
                      </p>
                      {ch.external_id && (
                        <p className="text-[11px] text-indigo-300 mt-0.5">
                          ID / Cuenta: {ch.external_id}
                        </p>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        ch.status === 'connected'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : ch.status === 'sandbox'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {ch.status === 'connected'
                        ? 'En vivo'
                        : ch.status === 'sandbox'
                          ? 'Sandbox'
                          : 'Desconectado'}
                    </span>
                  </div>

                  {ch.channel === 'WHATSAPP' && (
                    <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] space-y-1">
                      <p className="text-slate-400">
                        Webhook Meta WhatsApp:{' '}
                        <code className="text-indigo-300 break-all">
                          {apiBase}/api/v1/webhooks/whatsapp/{tenantSlug}
                        </code>
                      </p>
                      <p className="text-slate-400">
                        Verify Token:{' '}
                        <code className="text-emerald-300">
                          {ch.verify_token}
                        </code>
                      </p>
                    </div>
                  )}

                  {canManage && (
                    <button
                      type="button"
                      onClick={() => openChannelEditor(ch)}
                      className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 border border-slate-700"
                    >
                      Configurar proveedor / credenciales
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Respuestas Rápidas (/) */}
          <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Respuestas Rápidas (Atajos `/` en Bandeja)
              </h2>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!qrShortcut.trim() || !qrBody.trim()) return;
                createQuickReplyMutation.mutate();
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  value={qrShortcut}
                  onChange={(e) => setQrShortcut(e.target.value)}
                  placeholder="Atajo (ej. precio)"
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
                <input
                  required
                  value={qrTitle}
                  onChange={(e) => setQrTitle(e.target.value)}
                  placeholder="Título (ej. Lista de precios)"
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
                <select
                  value={qrChannel}
                  onChange={(e) =>
                    setQrChannel(e.target.value as 'ALL' | InboxChannel)
                  }
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                >
                  <option value="ALL">Todos los canales</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="EMAIL">Correo</option>
                  <option value="INSTAGRAM">Instagram</option>
                </select>
              </div>
              <textarea
                required
                rows={2}
                value={qrBody}
                onChange={(e) => setQrBody(e.target.value)}
                placeholder="Mensaje... Puedes usar {{nombre}} y {{empresa}}"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={createQuickReplyMutation.isPending}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  Guardar plantilla
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-800/80 border-t border-slate-800 pt-2">
              {(quickRepliesData?.quick_replies ?? []).map((qr) => (
                <div
                  key={qr.id}
                  className="py-3 flex items-start justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-semibold text-slate-100">
                      <span className="text-indigo-400">/{qr.shortcut}</span> ·{' '}
                      {qr.title}{' '}
                      <span className="text-[10px] text-slate-500">
                        ({qr.channel})
                      </span>
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">{qr.body}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteQuickReplyMutation.mutate(qr.id)}
                    className="p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Retención Automática de Adjuntos R2 (Ahorro de costos a escala) */}
          {canManage && mediaStatsData && (
            <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="h-9 w-9 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 flex items-center justify-center shrink-0">
                    <HardDrive className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Almacenamiento Cloudflare {mediaStatsData.backend === 'r2' ? 'R2' : 'D1'} y Retención Automática
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Controla cuánto tiempo se guardan stickers, fotos y audios de la Bandeja. Los <strong>vouchers de pago</strong>, <strong>logos</strong> y el historial de texto nunca se borran.
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-left sm:text-right">
                  <p className="text-sm font-bold tabular-nums text-slate-100">
                    {(mediaStatsData.total_bytes / (1024 * 1024)).toFixed(2)} MB
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {mediaStatsData.total_files} archivo(s) almacenados
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Purga automática de adjuntos de chat (cron diario 07:00 UTC)
                  </label>
                  <select
                    value={mediaStatsData.media_retention_days}
                    disabled={updateRetentionMutation.isPending}
                    onChange={(e) =>
                      updateRetentionMutation.mutate(Number(e.target.value))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value={90}>90 días (máximo ahorro R2)</option>
                    <option value={180}>180 días · 6 meses (Recomendado)</option>
                    <option value={365}>365 días · 1 año</option>
                    <option value={0}>Conservar siempre (sin purga automática)</option>
                  </select>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px]">
                  {mediaStatsData.by_category.map((cat) => {
                    const labels: Record<string, string> = {
                      inbox_attachment: 'Adjuntos chat',
                      voucher: 'Vouchers',
                      deal_file: 'Archivos negocio',
                      logo: 'Logos',
                    };
                    return (
                      <span
                        key={cat.category}
                        className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 tabular-nums"
                      >
                        {labels[cat.category] ?? cat.category}:{' '}
                        <strong className="text-slate-100">
                          {cat.files_count}
                        </strong>{' '}
                        ({(cat.total_bytes / (1024 * 1024)).toFixed(1)} MB)
                      </span>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {canManage && automationData && (
            <SlaBusinessHoursCard
              automation={automationData.automation}
              timezone={automationData.timezone}
              businessStatus={automationData.business_hours_status}
            />
          )}

          {canManage && <AiPresellerCard canManage={canManage} />}
        </div>
      )}

      {/* TAB 4: WEBHOOKS DE LEADS Y PUENTE ENTON MARKETING */}
      {tab === 'webhooks' && automationData && (
        <div className="space-y-6">
          <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Webhook de Entrada Automática de Leads (Meta / TikTok / n8n / Make / Web)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cada POST válido crea o deduplica el contacto, abre la oportunidad en el embudo y lo asigna por Round-Robin.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">
                    Endpoint POST
                  </p>
                  <code className="text-xs text-indigo-300 break-all">
                    {apiBase}/api/v1/webhooks/leads/{tenantSlug}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'lead-url',
                      `${apiBase}/api/v1/webhooks/leads/${tenantSlug}`
                    )
                  }
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copiedKey === 'lead-url' ? 'Copiado' : 'Copiar'}
                </button>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">
                    Header: X-Webhook-Secret
                  </p>
                  <code className="text-xs text-emerald-300 break-all">
                    {automationData.automation.lead_webhook_secret}
                  </code>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'lead-sec',
                        automationData.automation.lead_webhook_secret
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedKey === 'lead-sec' ? 'Copiado' : 'Copiar'}
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() =>
                        saveAutomationMutation.mutate({
                          regenerate_lead_secret: true,
                        })
                      }
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                      title="Regenerar secreto"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Puente de Conversiones hacia Enton Marketing / CAPI
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cuando una oportunidad pasa a <strong>Venta Ganada</strong>, el CRM envía automáticamente un webhook firmado (HMAC-SHA256) con monto, moneda, `utm_campaign` y hashes SHA-256 de correo/teléfono para atribución real de anuncios.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveAutomationMutation.mutate({
                  conversion_webhook_url: convUrl.trim() || null,
                  conversion_webhook_secret: convSecret.trim() || undefined,
                });
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  URL destino (Enton Growth / n8n / Make)
                </label>
                <input
                  type="url"
                  disabled={!canManage}
                  value={convUrl}
                  onChange={(e) => setConvUrl(e.target.value)}
                  placeholder="https://api-enton.monniagency.com/api/capi/events"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Secreto HMAC saliente{' '}
                  {automationData.automation.has_conversion_secret
                    ? '(configurado — escribe solo para reemplazar)'
                    : '(opcional)'}
                </label>
                <input
                  type="password"
                  disabled={!canManage}
                  value={convSecret}
                  onChange={(e) => setConvSecret(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>

              {autoMsg && (
                <p className="text-xs text-emerald-400">{autoMsg}</p>
              )}

              {canManage && (
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saveAutomationMutation.isPending}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Guardar puente Marketing
                  </button>
                </div>
              )}
            </form>
          </section>
        </div>
      )}

      {/* TAB WORKFLOWS */}
      {tab === 'workflows' && <WorkflowsPanel canManage={canManage} />}

      {/* Modal Agregar Asesor */}
      <Modal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title="Agregar asesor comercial"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMemberMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">Nombre *</label>
            <input
              required
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Correo *</label>
            <input
              type="email"
              required
              value={mEmail}
              onChange={(e) => setMEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Contraseña inicial (mín. 8) *
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={mPwd}
              onChange={(e) => setMPwd(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Rol</label>
              <select
                value={mRole}
                onChange={(e) =>
                  setMRole(e.target.value as 'CLIENT_OWNER' | 'CLIENT_MEMBER')
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="CLIENT_MEMBER">Asesor Comercial</option>
                <option value="CLIENT_OWNER">Propietario / Admin</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Cargo</label>
              <input
                value={mRoleLabel}
                onChange={(e) => setMRoleLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          {mError && <p className="text-xs text-rose-400">{mError}</p>}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setMemberModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMemberMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Crear asesor
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Configurar Canal */}
      <Modal
        open={Boolean(editingChannel)}
        onClose={() => setEditingChannel(null)}
        title={`Configurar canal · ${editingChannel?.channel ?? ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveChannelMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Proveedor
              </label>
              <select
                value={chProvider}
                onChange={(e) =>
                  setChProvider(
                    e.target.value as TenantChannelConfig['provider']
                  )
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="SANDBOX">Sandbox (Pruebas locales)</option>
                <option value="WHATSAPP_CLOUD">WhatsApp Cloud API (Meta)</option>
                <option value="META_MESSAGING">Instagram DM (Meta Messaging API)</option>
                <option value="RESEND_EMAIL">Correo vía Resend API</option>
                <option value="CUSTOM_WEBHOOK">Webhook saliente (n8n/Make)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Estado</label>
              <select
                value={chStatus}
                onChange={(e) =>
                  setChStatus(e.target.value as TenantChannelConfig['status'])
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="sandbox">Sandbox</option>
                <option value="connected">Conectado (En vivo)</option>
                <option value="disconnected">Desconectado</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Nombre visible
            </label>
            <input
              value={chDisplayName}
              onChange={(e) => setChDisplayName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          {chProvider === 'WHATSAPP_CLOUD' && (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Meta Phone Number ID
                </label>
                <input
                  value={chExternalId}
                  onChange={(e) => setChExternalId(e.target.value)}
                  placeholder="Ej. 384910293847102"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Access Token permanente de Meta
                </label>
                <input
                  type="password"
                  value={chAccessToken}
                  onChange={(e) => setChAccessToken(e.target.value)}
                  placeholder="EAA..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </>
          )}

          {chProvider === 'RESEND_EMAIL' && (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Remitente (From Email)
                </label>
                <input
                  value={chFromEmail}
                  onChange={(e) => setChFromEmail(e.target.value)}
                  placeholder="ventas@tuempresa.com"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Resend API Key
                </label>
                <input
                  type="password"
                  value={chApiKey}
                  onChange={(e) => setChApiKey(e.target.value)}
                  placeholder="re_..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            </>
          )}

          {chProvider === 'CUSTOM_WEBHOOK' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                URL de Webhook saliente (n8n / Make / Evolution API)
              </label>
              <input
                type="url"
                value={chOutboundUrl}
                onChange={(e) => setChOutboundUrl(e.target.value)}
                placeholder="https://n8n.tudominio.com/webhook/enviar-mensaje"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setEditingChannel(null)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveChannelMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Guardar canal
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
