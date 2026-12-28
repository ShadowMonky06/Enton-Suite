import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  FileText,
  PauseCircle,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  MetaWhatsAppTemplate,
  MetaWhatsAppTemplateButton,
  TenantChannelConfig,
} from '../../types/api';
import {
  customFieldToken,
  NATIVE_TEMPLATE_VARIABLES,
  TemplateVariableOption,
} from './whatsappTemplateVariables';

interface WhatsAppTemplatesPanelProps {
  channel: TenantChannelConfig | null;
  canManage: boolean;
}

type TemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
type StatusFilter = 'ALL' | 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED';

const LANGUAGE_OPTIONS = [
  { value: 'es', label: 'Español (es)' },
  { value: 'es_PE', label: 'Español · Perú (es_PE)' },
  { value: 'es_MX', label: 'Español · México (es_MX)' },
  { value: 'es_AR', label: 'Español · Argentina (es_AR)' },
  { value: 'es_CO', label: 'Español · Colombia (es_CO)' },
  { value: 'en_US', label: 'Inglés · EE. UU. (en_US)' },
  { value: 'pt_BR', label: 'Portugués · Brasil (pt_BR)' },
];

const CATEGORY_LABELS: Record<TemplateCategory, string> = {
  UTILITY: 'Utilidad',
  MARKETING: 'Marketing',
  AUTHENTICATION: 'Autenticación',
};

function normalizeTemplateName(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+/, '')
    .slice(0, 128);
}

function extractVariables(text: string): number[] {
  const matches = text.match(/\{\{(\d+)\}\}/g) ?? [];
  const nums = matches
    .map((m) => Number(m.replace(/[^\d]/g, '')))
    .filter((n) => Number.isFinite(n) && n >= 1);
  return Array.from(new Set(nums)).sort((a, b) => a - b);
}

function renderPreviewText(text: string, examples: string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_match, rawIdx) => {
    const idx = Number(rawIdx);
    const val = (examples[idx - 1] ?? '').trim();
    return val || `[Variable ${idx}]`;
  });
}

function getStatusBadge(status: string) {
  const normalized = status.toUpperCase();
  if (normalized === 'APPROVED') {
    return {
      label: 'Aprobada',
      icon: CheckCircle2,
      className:
        'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    };
  }
  if (normalized === 'PENDING' || normalized === 'IN_APPEAL') {
    return {
      label: 'En revisión',
      icon: Clock,
      className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    };
  }
  if (normalized === 'REJECTED') {
    return {
      label: 'Rechazada',
      icon: XCircle,
      className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    };
  }
  return {
    label: normalized === 'PAUSED' ? 'Pausada' : normalized,
    icon: PauseCircle,
    className: 'bg-slate-800 text-slate-300 border-slate-700',
  };
}

export const WhatsAppTemplatesPanel: React.FC<WhatsAppTemplatesPanelProps> = ({
  channel,
  canManage,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const hasWaba = Boolean(channel?.waba_id && channel?.has_access_token);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] =
    useState<MetaWhatsAppTemplate | null>(null);
  const [confirmDelete, setConfirmDelete] =
    useState<MetaWhatsAppTemplate | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('es');
  const [category, setCategory] = useState<TemplateCategory>('UTILITY');
  const [headerText, setHeaderText] = useState('');
  const [headerExample, setHeaderExample] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [bodyExamples, setBodyExamples] = useState<string[]>([]);
  const [bodyVarTokens, setBodyVarTokens] = useState<string[]>([]);
  const [headerVarToken, setHeaderVarToken] = useState<string | null>(null);
  const [activeField, setActiveField] = useState<'header' | 'body'>('body');
  const [varMenuOpen, setVarMenuOpen] = useState(false);
  const [varSearch, setVarSearch] = useState('');
  const [footerText, setFooterText] = useState('');
  const [buttons, setButtons] = useState<MetaWhatsAppTemplateButton[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const headerRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const varMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!varMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        varMenuRef.current &&
        !varMenuRef.current.contains(e.target as Node)
      ) {
        setVarMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [varMenuOpen]);

  const { data: customFieldsData } = useQuery({
    queryKey: ['custom-fields-admin'],
    queryFn: () => apiClient.getCustomFields(),
    enabled: hasWaba || modalOpen,
  });

  const variableOptions = useMemo<TemplateVariableOption[]>(() => {
    const customOptions: TemplateVariableOption[] = (
      customFieldsData?.custom_fields ?? []
    )
      .filter((cf) => cf.active)
      .map((cf) => ({
        token: customFieldToken(cf.entity_type, cf.field_key),
        label: cf.label,
        group: cf.entity_type === 'deal' ? 'deal_field' : 'contact_field',
        sample: cf.options[0] || cf.label,
      }));
    return [...NATIVE_TEMPLATE_VARIABLES, ...customOptions];
  }, [customFieldsData?.custom_fields]);

  const variableLabelByToken = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of variableOptions) {
      map.set(opt.token, opt.label);
    }
    return map;
  }, [variableOptions]);

  const groupedVariableOptions = useMemo(() => {
    const q = varSearch.trim().toLowerCase();
    const matches = q
      ? variableOptions.filter(
          (opt) =>
            opt.label.toLowerCase().includes(q) ||
            opt.token.toLowerCase().includes(q)
        )
      : variableOptions;
    return [
      {
        id: 'native' as const,
        title: 'Variables nativas',
        items: matches.filter((o) => o.group === 'native'),
      },
      {
        id: 'contact_field' as const,
        title: 'Campos del contacto',
        items: matches.filter((o) => o.group === 'contact_field'),
      },
      {
        id: 'deal_field' as const,
        title: 'Campos del negocio',
        items: matches.filter((o) => o.group === 'deal_field'),
      },
    ].filter((g) => g.items.length > 0);
  }, [variableOptions, varSearch]);

  const {
    data: templatesData,
    isLoading,
    isFetching,
    error: fetchError,
    refetch,
  } = useQuery({
    queryKey: ['whatsapp-meta-templates-all', channel?.waba_id],
    queryFn: apiClient.getAllWhatsAppMetaTemplates,
    enabled: hasWaba,
    retry: false,
  });

  const templates = templatesData?.templates ?? [];

  const statusCounts = useMemo(() => {
    const counts = {
      ALL: templates.length,
      APPROVED: 0,
      PENDING: 0,
      REJECTED: 0,
      PAUSED: 0,
    };
    for (const tpl of templates) {
      const s = tpl.status.toUpperCase();
      if (s === 'APPROVED') counts.APPROVED += 1;
      else if (s === 'PENDING' || s === 'IN_APPEAL') counts.PENDING += 1;
      else if (s === 'REJECTED') counts.REJECTED += 1;
      else counts.PAUSED += 1;
    }
    return counts;
  }, [templates]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((tpl) => {
      const st = tpl.status.toUpperCase();
      if (statusFilter === 'APPROVED' && st !== 'APPROVED') return false;
      if (
        statusFilter === 'PENDING' &&
        st !== 'PENDING' &&
        st !== 'IN_APPEAL'
      ) {
        return false;
      }
      if (statusFilter === 'REJECTED' && st !== 'REJECTED') return false;
      if (statusFilter === 'PAUSED' && st !== 'PAUSED' && st !== 'DISABLED') {
        return false;
      }
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.body_text.toLowerCase().includes(q) ||
        tpl.category.toLowerCase().includes(q)
      );
    });
  }, [templates, search, statusFilter]);

  const detectedBodyVars = useMemo(() => extractVariables(bodyText), [bodyText]);
  const hasHeaderVar = useMemo(
    () => /\{\{\d+\}\}/.test(headerText),
    [headerText]
  );

  const openCreateModal = () => {
    setEditingTemplate(null);
    setName('');
    setLanguage('es');
    setCategory('UTILITY');
    setHeaderText('');
    setHeaderExample('');
    setHeaderVarToken(null);
    setBodyText('');
    setBodyExamples([]);
    setBodyVarTokens([]);
    setActiveField('body');
    setVarMenuOpen(false);
    setVarSearch('');
    setFooterText('');
    setButtons([]);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (tpl: MetaWhatsAppTemplate) => {
    setEditingTemplate(tpl);
    setName(tpl.name);
    setLanguage(tpl.language || 'es');
    const normalizedCat = tpl.category.toUpperCase();
    setCategory(
      normalizedCat === 'MARKETING' || normalizedCat === 'AUTHENTICATION'
        ? normalizedCat
        : 'UTILITY'
    );
    setHeaderText(tpl.header_text || '');
    setHeaderExample(tpl.header_example || '');
    setHeaderVarToken(tpl.variable_map?.header ?? null);
    setBodyText(tpl.body_text || '');
    setBodyExamples(tpl.body_examples ?? []);
    setBodyVarTokens(tpl.variable_map?.body ?? []);
    setActiveField('body');
    setVarMenuOpen(false);
    setVarSearch('');
    setFooterText(tpl.footer_text || '');
    setButtons(tpl.buttons ?? []);
    setFormError(null);
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const cleanBody = bodyText.trim();
      if (!cleanBody) {
        throw new Error('El cuerpo del mensaje es obligatorio.');
      }

      const missingBodyVar = detectedBodyVars.some(
        (varNum) => !(bodyVarTokens[varNum - 1] ?? '').trim()
      );
      const missingHeaderVar = hasHeaderVar && !(headerVarToken ?? '').trim();
      if (missingBodyVar || missingHeaderVar) {
        throw new Error(
          'Asigna una variable del CRM a cada {{n}} del cuerpo/encabezado.'
        );
      }

      const cleanButtons = buttons
        .filter((b) => b.text.trim().length > 0)
        .map((b) => ({
          type: b.type,
          text: b.text.trim(),
          ...(b.type === 'URL' ? { url: (b.url ?? '').trim() } : {}),
          ...(b.type === 'PHONE_NUMBER'
            ? { phone_number: (b.phone_number ?? '').trim() }
            : {}),
        }));

      const alignedExamples = detectedBodyVars.map(
        (varNum) => (bodyExamples[varNum - 1] ?? '').trim() || `Ejemplo ${varNum}`
      );
      const variableMap = {
        header: hasHeaderVar ? headerVarToken : null,
        body: detectedBodyVars.map((varNum) => bodyVarTokens[varNum - 1] ?? ''),
      };

      if (editingTemplate) {
        return apiClient.updateWhatsAppMetaTemplate(editingTemplate.id, {
          name: editingTemplate.name,
          language: editingTemplate.language,
          category,
          header_text: headerText.trim() || null,
          header_example: hasHeaderVar ? headerExample.trim() || 'Ejemplo' : null,
          body_text: cleanBody,
          body_examples: alignedExamples,
          footer_text: footerText.trim() || null,
          buttons: cleanButtons,
          variable_map: variableMap,
        });
      }

      const normalizedName = normalizeTemplateName(name);
      if (normalizedName.length < 2) {
        throw new Error(
          'Ingresa un nombre válido (solo minúsculas, números y guion bajo).'
        );
      }

      return apiClient.createWhatsAppMetaTemplate({
        name: normalizedName,
        language,
        category,
        header_text: headerText.trim() || null,
        header_example: hasHeaderVar ? headerExample.trim() || 'Ejemplo' : null,
        body_text: cleanBody,
        body_examples: alignedExamples,
        footer_text: footerText.trim() || null,
        buttons: cleanButtons,
        variable_map: variableMap,
      });
    },
    onSuccess: () => {
      setFormError(null);
      setModalOpen(false);
      qc.invalidateQueries({ queryKey: ['whatsapp-meta-templates-all'] });
      qc.invalidateQueries({ queryKey: ['whatsapp-meta-templates'] });
      toast({
        title: editingTemplate
          ? 'Plantilla actualizada en Meta'
          : 'Plantilla enviada a revisión en Meta',
        description: editingTemplate
          ? 'Los cambios se guardaron y Meta puede volver a validar la plantilla.'
          : 'Meta revisará la plantilla (normalmente toma entre 1 y 15 minutos).',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setFormError(err.message);
      toast({
        title: 'Meta rechazó la plantilla',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (tpl: MetaWhatsAppTemplate) =>
      apiClient.deleteWhatsAppMetaTemplate(tpl.name, tpl.id),
    onSuccess: (_res, tpl) => {
      setConfirmDelete(null);
      qc.invalidateQueries({ queryKey: ['whatsapp-meta-templates-all'] });
      qc.invalidateQueries({ queryKey: ['whatsapp-meta-templates'] });
      toast({
        title: 'Plantilla eliminada',
        description: `Se eliminó "${tpl.name}" del WABA en Meta.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo eliminar la plantilla',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const insertVariableOption = (option: TemplateVariableOption) => {
    setVarMenuOpen(false);
    setVarSearch('');

    if (activeField === 'header') {
      const el = headerRef.current;
      setHeaderVarToken(option.token);
      setHeaderExample(option.sample);
      if (/\{\{1\}\}/.test(headerText)) {
        return;
      }
      const start = el?.selectionStart ?? headerText.length;
      const end = el?.selectionEnd ?? headerText.length;
      const tokenStr = '{{1}}';
      const next = `${headerText.slice(0, start)}${tokenStr}${headerText.slice(end)}`;
      setHeaderText(next.slice(0, 60));
      const caret = Math.min(start + tokenStr.length, 60);
      window.requestAnimationFrame(() => {
        if (headerRef.current) {
          headerRef.current.focus();
          headerRef.current.setSelectionRange(caret, caret);
        }
      });
      return;
    }

    const nextIndex =
      detectedBodyVars.length > 0 ? Math.max(...detectedBodyVars) + 1 : 1;
    const tokenStr = `{{${nextIndex}}}`;
    const el = bodyRef.current;
    const start = el?.selectionStart ?? bodyText.length;
    const end = el?.selectionEnd ?? bodyText.length;
    const next = `${bodyText.slice(0, start)}${tokenStr}${bodyText.slice(end)}`;
    setBodyText(next.slice(0, 1024));
    setBodyVarTokens((prev) => {
      const copy = [...prev];
      copy[nextIndex - 1] = option.token;
      return copy;
    });
    setBodyExamples((prev) => {
      const copy = [...prev];
      copy[nextIndex - 1] = option.sample;
      return copy;
    });
    const caret = Math.min(start + tokenStr.length, 1024);
    window.requestAnimationFrame(() => {
      if (bodyRef.current) {
        bodyRef.current.focus();
        bodyRef.current.setSelectionRange(caret, caret);
      }
    });
  };

  const addButton = (type: MetaWhatsAppTemplateButton['type']) => {
    if (buttons.length >= 3) return;
    setButtons((prev) => [
      ...prev,
      {
        type,
        text:
          type === 'URL'
            ? 'Ver más'
            : type === 'PHONE_NUMBER'
              ? 'Llamar ahora'
              : 'Sí, me interesa',
        ...(type === 'URL' ? { url: 'https://' } : {}),
        ...(type === 'PHONE_NUMBER' ? { phone_number: '+51' } : {}),
      },
    ]);
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Estudio de Plantillas Oficiales (Meta WABA)
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Crea, edita, sincroniza y administra tus plantillas aprobadas para abrir conversaciones fuera de la ventana de 24 h, campañas y workflows.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={!hasWaba || isFetching}
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-xs font-medium text-slate-200 transition-colors"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`}
            />
            Sincronizar Meta
          </button>
          {canManage && (
            <button
              type="button"
              disabled={!hasWaba}
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-xs font-semibold text-white transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Crear plantilla
            </button>
          )}
        </div>
      </div>

      {!hasWaba ? (
        <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-xs font-semibold text-amber-200">
              Conecta primero tu WABA ID y Access Token
            </p>
            <p className="text-[11px] text-amber-200/80">
              Para listar, crear y editar plantillas directamente en Meta WhatsApp Cloud API, configura tus credenciales en la pestaña «Conexión y Tech Provider».
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Filtros y buscador */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'ALL', label: 'Todas' },
                  { id: 'APPROVED', label: 'Aprobadas' },
                  { id: 'PENDING', label: 'En revisión' },
                  { id: 'REJECTED', label: 'Rechazadas' },
                  { id: 'PAUSED', label: 'Pausadas' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                    statusFilter === item.id
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-slate-950/70 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {item.label}{' '}
                  <span className="opacity-75">({statusCounts[item.id]})</span>
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-64">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre o texto..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>
          </div>

          {fetchError && (
            <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{(fetchError as Error).message}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Sincronizando plantillas desde Meta Graph API...
            </div>
          ) : filteredTemplates.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 space-y-2">
              <p className="text-xs font-medium text-slate-300">
                {templates.length === 0
                  ? 'Aún no hay plantillas registradas en este WABA.'
                  : 'Ninguna plantilla coincide con los filtros actuales.'}
              </p>
              {canManage && templates.length === 0 && (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Crear tu primera plantilla
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredTemplates.map((tpl) => {
                const badge = getStatusBadge(tpl.status);
                const StatusIcon = badge.icon;
                const canEditInMeta =
                  tpl.status === 'APPROVED' ||
                  tpl.status === 'REJECTED' ||
                  tpl.status === 'PAUSED';

                return (
                  <div
                    key={`${tpl.id}_${tpl.language}`}
                    className="p-4 rounded-xl border border-slate-800 bg-slate-950/60 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-mono font-semibold text-slate-100 truncate">
                            {tpl.name}
                          </p>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.className}`}
                            >
                              <StatusIcon className="h-3 w-3" />
                              {badge.label}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-800 text-slate-300">
                              {CATEGORY_LABELS[
                                tpl.category as TemplateCategory
                              ] ?? tpl.category}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-slate-900 border border-slate-800 text-slate-400">
                              {tpl.language}
                            </span>
                            {tpl.variable_count > 0 && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] bg-indigo-500/15 text-indigo-300">
                                {tpl.variable_count} var
                                {tpl.variable_count > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </div>

                        {canManage && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={!canEditInMeta}
                              title={
                                canEditInMeta
                                  ? 'Editar plantilla en Meta'
                                  : 'Meta solo permite editar plantillas Aprobadas, Rechazadas o Pausadas'
                              }
                              onClick={() => openEditModal(tpl)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[11px] font-medium text-slate-200 transition-colors"
                            >
                              <Pencil className="h-3 w-3" />
                              Editar
                            </button>
                            <button
                              type="button"
                              title="Eliminar plantilla de Meta"
                              onClick={() => setConfirmDelete(tpl)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {tpl.rejected_reason && (
                        <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-200">
                          <strong>Motivo de rechazo Meta:</strong>{' '}
                          {tpl.rejected_reason}
                        </div>
                      )}

                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800/80 space-y-1.5">
                        {tpl.header_text && (
                          <p className="text-[11px] font-semibold text-slate-200">
                            {tpl.header_text}
                          </p>
                        )}
                        <p className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
                          {tpl.body_text || '(Sin cuerpo de texto)'}
                        </p>
                        {tpl.variable_map &&
                          (tpl.variable_map.header ||
                            tpl.variable_map.body.length > 0) && (
                            <div className="pt-1.5 flex flex-wrap gap-1">
                              {tpl.variable_map.header && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-[10px] text-indigo-300">
                                  <span className="font-mono">Enc. {`{{1}}`}</span>
                                  <span>
                                    {variableLabelByToken.get(
                                      tpl.variable_map.header
                                    ) ?? tpl.variable_map.header}
                                  </span>
                                </span>
                              )}
                              {tpl.variable_map.body.map((token, idx) => (
                                <span
                                  key={`${token}_${idx}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-[10px] text-indigo-300"
                                >
                                  <span className="font-mono">{`{{${idx + 1}}}`}</span>
                                  <span>
                                    {variableLabelByToken.get(token) ?? token}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        {tpl.footer_text && (
                          <p className="text-[10px] text-slate-500 pt-1">
                            {tpl.footer_text}
                          </p>
                        )}
                        {tpl.buttons && tpl.buttons.length > 0 && (
                          <div className="pt-2 flex flex-wrap gap-1.5 border-t border-slate-800/80">
                            {tpl.buttons.map((b, i) => (
                              <span
                                key={i}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-medium text-emerald-300"
                              >
                                {b.type === 'URL' && (
                                  <ExternalLink className="h-2.5 w-2.5" />
                                )}
                                {b.type === 'PHONE_NUMBER' && (
                                  <Phone className="h-2.5 w-2.5" />
                                )}
                                {b.text}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal Crear / Editar Plantilla */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingTemplate
            ? `Editar plantilla: ${editingTemplate.name}`
            : 'Nueva plantilla de WhatsApp Business'
        }
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          {editingTemplate && (
            <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-[11px] text-indigo-200">
              En Meta Cloud API el <strong>nombre</strong> y el{' '}
              <strong>idioma</strong> son inmutables. Puedes editar el contenido,
              variables, pie de página, botones y categoría.
            </div>
          )}

          {formError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Columna izquierda: formulario */}
            <div className="lg:col-span-7 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Nombre técnico (snake_case)
                  </label>
                  <input
                    required
                    disabled={Boolean(editingTemplate)}
                    value={name}
                    onChange={(e) =>
                      setName(normalizeTemplateName(e.target.value))
                    }
                    placeholder="ej. recordatorio_cita_24h"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100 disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Idioma
                  </label>
                  <select
                    disabled={Boolean(editingTemplate)}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 disabled:opacity-50"
                  >
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Categoría en Meta
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'UTILITY',
                        label: 'Utilidad',
                        desc: 'Citas, pedidos, avisos',
                      },
                      {
                        id: 'MARKETING',
                        label: 'Marketing',
                        desc: 'Promos y seguimiento',
                      },
                      {
                        id: 'AUTHENTICATION',
                        label: 'Autenticación',
                        desc: 'Códigos OTP',
                      },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`p-2 rounded-xl border text-left transition-colors ${
                        category === cat.id
                          ? 'bg-indigo-600/20 border-indigo-500 text-slate-100'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <p className="text-xs font-semibold">{cat.label}</p>
                      <p className="text-[10px] opacity-75 mt-0.5">
                        {cat.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Encabezado (opcional · máx. 60 caracteres)
                </label>
                <input
                  ref={headerRef}
                  maxLength={60}
                  value={headerText}
                  onFocus={() => setActiveField('header')}
                  onChange={(e) => setHeaderText(e.target.value)}
                  placeholder="Ej. Confirmación de cita"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
                {hasHeaderVar && (
                  <div className="mt-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-mono text-[10px]">
                          {`{{1}}`}
                        </span>
                        <span
                          className={
                            headerVarToken
                              ? 'text-slate-200'
                              : 'text-amber-300'
                          }
                        >
                          {headerVarToken
                            ? variableLabelByToken.get(headerVarToken) ??
                              headerVarToken
                            : 'Sin asignar'}
                        </span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={headerVarToken ?? ''}
                        onChange={(e) => {
                          const token = e.target.value || null;
                          setHeaderVarToken(token);
                          if (token) {
                            const found = variableOptions.find(
                              (o) => o.token === token
                            );
                            if (found) setHeaderExample(found.sample);
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      >
                        <option value="">— Elegir variable —</option>
                        {groupedVariableOptions.map((g) => (
                          <optgroup key={g.id} label={g.title}>
                            {g.items.map((opt) => (
                              <option key={opt.token} value={opt.token}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      <input
                        maxLength={60}
                        value={headerExample}
                        onChange={(e) => setHeaderExample(e.target.value)}
                        placeholder="Ejemplo para Meta (ej. Camila)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label className="text-[11px] font-medium text-slate-300">
                    Cuerpo del mensaje ({bodyText.length}/1024)
                  </label>
                  <div className="relative" ref={varMenuRef}>
                    <button
                      type="button"
                      aria-expanded={varMenuOpen}
                      aria-haspopup="listbox"
                      onClick={() => setVarMenuOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 text-[11px] font-medium text-indigo-300 transition-colors"
                    >
                      <Sparkles className="h-3 w-3" />+ Insertar variable
                      <ChevronDown className="h-3 w-3" />
                    </button>

                    {varMenuOpen && (
                      <div
                        role="listbox"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setVarMenuOpen(false);
                          }
                        }}
                        className="absolute right-0 mt-1.5 w-72 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl z-30 p-1.5 space-y-1.5"
                      >
                        {variableOptions.length > 8 && (
                          <div className="px-1 pt-0.5 pb-1">
                            <input
                              autoFocus
                              value={varSearch}
                              onChange={(e) => setVarSearch(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  setVarMenuOpen(false);
                                }
                              }}
                              placeholder="Buscar variable o campo..."
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-100 placeholder:text-slate-500"
                            />
                          </div>
                        )}

                        <p className="px-2 text-[10px] text-slate-400">
                          Se insertará en:{' '}
                          <strong className="text-slate-200">
                            {activeField === 'header' ? 'Encabezado' : 'Cuerpo'}
                          </strong>
                        </p>

                        {groupedVariableOptions.length === 0 ? (
                          <p className="px-2 py-3 text-center text-[11px] text-slate-500">
                            No hay variables que coincidan.
                          </p>
                        ) : (
                          groupedVariableOptions.map((group) => (
                            <div key={group.id} className="space-y-0.5">
                              <p className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                {group.title}
                              </p>
                              {group.items.map((opt) => (
                                <button
                                  key={opt.token}
                                  type="button"
                                  onClick={() => insertVariableOption(opt)}
                                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-indigo-600/20 flex items-center justify-between gap-2 transition-colors"
                                >
                                  <span className="text-xs text-slate-100 truncate">
                                    {opt.label}
                                  </span>
                                  <span className="text-[10px] text-slate-400 truncate max-w-[100px]">
                                    {opt.sample}
                                  </span>
                                </button>
                              ))}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <textarea
                  ref={bodyRef}
                  required
                  rows={4}
                  maxLength={1024}
                  value={bodyText}
                  onFocus={() => setActiveField('body')}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Hola {{1}}, te escribimos para confirmar..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 leading-relaxed"
                />
              </div>

              {detectedBodyVars.length > 0 && (
                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Variables asignadas y ejemplos para Meta
                  </p>
                  <div className="space-y-2">
                    {detectedBodyVars.map((varNum) => {
                      const mappedToken = bodyVarTokens[varNum - 1] ?? '';
                      return (
                        <div
                          key={varNum}
                          className="p-2 rounded-lg bg-slate-900/70 border border-slate-800/80 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1.5 text-[11px]">
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-mono text-[10px]">
                                {`{{${varNum}}}`}
                              </span>
                              <span className="text-slate-500">→</span>
                              <span
                                className={
                                  mappedToken
                                    ? 'font-medium text-slate-200'
                                    : 'font-medium text-amber-300'
                                }
                              >
                                {mappedToken
                                  ? variableLabelByToken.get(mappedToken) ??
                                    mappedToken
                                  : 'Sin asignar'}
                              </span>
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <select
                              value={mappedToken}
                              onChange={(e) => {
                                const token = e.target.value;
                                setBodyVarTokens((prev) => {
                                  const next = [...prev];
                                  next[varNum - 1] = token;
                                  return next;
                                });
                                const found = variableOptions.find(
                                  (o) => o.token === token
                                );
                                if (found) {
                                  setBodyExamples((prev) => {
                                    const next = [...prev];
                                    if (!(next[varNum - 1] ?? '').trim()) {
                                      next[varNum - 1] = found.sample;
                                    }
                                    return next;
                                  });
                                }
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                            >
                              <option value="">— Elegir variable —</option>
                              {groupedVariableOptions.map((g) => (
                                <optgroup key={g.id} label={g.title}>
                                  {g.items.map((opt) => (
                                    <option key={opt.token} value={opt.token}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                            <input
                              value={bodyExamples[varNum - 1] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBodyExamples((prev) => {
                                  const next = [...prev];
                                  next[varNum - 1] = val;
                                  return next;
                                });
                              }}
                              placeholder={`Valor ejemplo ${varNum}`}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Pie de página (opcional · máx. 60 caracteres)
                </label>
                <input
                  maxLength={60}
                  value={footerText}
                  onChange={(e) => setFooterText(e.target.value)}
                  placeholder="Ej. Responde STOP para dejar de recibir mensajes"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>

              {/* Botones interactivos */}
              <div className="space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <label className="text-[11px] font-medium text-slate-300">
                    Botones interactivos ({buttons.length}/3)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={buttons.length >= 3}
                      onClick={() => addButton('QUICK_REPLY')}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[10px] font-medium text-slate-200"
                    >
                      + Respuesta rápida
                    </button>
                    <button
                      type="button"
                      disabled={buttons.length >= 3}
                      onClick={() => addButton('URL')}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[10px] font-medium text-slate-200"
                    >
                      + Enlace URL
                    </button>
                    <button
                      type="button"
                      disabled={buttons.length >= 3}
                      onClick={() => addButton('PHONE_NUMBER')}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[10px] font-medium text-slate-200"
                    >
                      + Teléfono
                    </button>
                  </div>
                </div>

                {buttons.map((btn, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-indigo-300 uppercase">
                        {btn.type === 'QUICK_REPLY'
                          ? 'Respuesta rápida'
                          : btn.type === 'URL'
                            ? 'Enlace URL'
                            : 'Teléfono'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setButtons((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        maxLength={25}
                        value={btn.text}
                        onChange={(e) =>
                          setButtons((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, text: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Texto del botón (máx. 25)"
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                      {btn.type === 'URL' && (
                        <input
                          value={btn.url ?? ''}
                          onChange={(e) =>
                            setButtons((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, url: e.target.value } : item
                              )
                            )
                          }
                          placeholder="https://tusitio.com"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                        />
                      )}
                      {btn.type === 'PHONE_NUMBER' && (
                        <input
                          value={btn.phone_number ?? ''}
                          onChange={(e) =>
                            setButtons((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, phone_number: e.target.value }
                                  : item
                              )
                            )
                          }
                          placeholder="+51999999999"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Columna derecha: vista previa estilo WhatsApp */}
            <div className="lg:col-span-5">
              <div className="sticky top-2 rounded-2xl border border-slate-800 bg-slate-950/90 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Vista previa en WhatsApp
                  </p>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {CATEGORY_LABELS[category]}
                  </span>
                </div>

                <div className="rounded-xl p-3 bg-emerald-950/35 border border-emerald-500/25 space-y-1.5 shadow-inner">
                  {headerText.trim() && (
                    <p className="text-xs font-bold text-slate-100">
                      {hasHeaderVar
                        ? renderPreviewText(headerText, [headerExample || 'Ejemplo'])
                        : headerText}
                    </p>
                  )}
                  <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {bodyText.trim()
                      ? renderPreviewText(bodyText, bodyExamples)
                      : 'Escribe el cuerpo de tu plantilla para ver la vista previa...'}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-slate-400">
                      {footerText.trim() || ''}
                    </span>
                    <span className="text-[10px] text-slate-500">10:42</span>
                  </div>

                  {buttons.length > 0 && (
                    <div className="pt-2 mt-1 border-t border-emerald-500/20 space-y-1.5">
                      {buttons.map((b, i) => (
                        <div
                          key={i}
                          className="w-full py-1.5 px-3 rounded-lg bg-slate-900/80 border border-slate-800 text-center text-[11px] font-medium text-emerald-300 flex items-center justify-center gap-1.5"
                        >
                          {b.type === 'URL' && (
                            <ExternalLink className="h-3 w-3" />
                          )}
                          {b.type === 'PHONE_NUMBER' && (
                            <Phone className="h-3 w-3" />
                          )}
                          {b.text || 'Botón'}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <p className="text-[10px] text-slate-500 leading-relaxed">
                  Cada <code className="text-slate-300">{`{{n}}`}</code> se llenará automáticamente con la variable asignada al enviar desde Inbox o Workflows.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {saveMutation.isPending
                ? 'Enviando a Meta...'
                : editingTemplate
                  ? 'Guardar cambios en Meta'
                  : 'Crear y enviar a revisión'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Confirmar Eliminación */}
      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Eliminar plantilla de WhatsApp"
        size="md"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            ¿Seguro que deseas eliminar la plantilla{' '}
            <strong className="font-mono text-slate-100">
              {confirmDelete?.name}
            </strong>{' '}
            ({confirmDelete?.language}) de tu cuenta WABA en Meta? Esta acción
            no se puede deshacer y dejará de estar disponible en Inbox y
            Workflows.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={deleteMutation.isPending}
              onClick={() => confirmDelete && deleteMutation.mutate(confirmDelete)}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {deleteMutation.isPending ? 'Eliminando...' : 'Eliminar de Meta'}
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
};
