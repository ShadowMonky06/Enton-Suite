import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  Bot,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Flame,
  Globe,
  Handshake,
  Image as ImageIcon,
  Inbox as InboxIcon,
  Instagram,
  Lock,
  Mail,
  MessageCircle,
  Mic,
  Moon,
  MoreVertical,
  Paperclip,
  Pause,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShoppingBag,
  SmilePlus,
  Sparkles,
  Tag as TagIcon,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  Wand2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { VoiceNotePlayer } from '../../components/inbox/VoiceNotePlayer';
import { CustomFieldsSection } from '../../components/ui/CustomFieldsSection';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../context/AuthContext';
import { useInboxRealtime } from '../../context/InboxRealtimeContext';
import { useToast } from '../../context/ToastContext';
import { apiClient, ApiError } from '../../lib/apiClient';
import {
  formatDateTime,
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
  getInitials,
  LIFECYCLE_META,
  SOURCE_LABELS,
} from '../../lib/formatters';
import { getTenantEnabledModules } from '../../lib/modules';
import {
  computeDurationSecondsFromOpusPackets,
  extractOpusFromSegment,
  formatVoiceDuration,
  muxOpusPacketsToOgg,
  normalizeWaveformBars,
  pickPreferredVoiceMime,
  PreferredVoiceFormat,
} from '../../lib/voice-recorder';
import {
  ConversationDetail,
  ConversationStatus,
  InboxChannel,
  InboxMessage,
  LifecycleStage,
  MediaFileSummary,
  MessageReaction,
  MessageReplySnapshot,
  MetaWhatsAppTemplate,
  QuickReply,
  WonSalePayload,
} from '../../types/api';
import {
  WonOfferSaleModal,
  WonSalePaymentExtras,
} from '../profitability/WonOfferSaleModal';
import { InboxStockHelperCard } from './InboxStockHelperCard';

function formatWindowRemaining(minutes: number): string {
  if (minutes <= 0) return 'Expirada';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs > 0) return `${hrs} h ${mins} min`;
  return `${mins} min`;
}

function renderMetaTemplatePreview(
  tpl: MetaWhatsAppTemplate | null,
  params: string[],
  fallbackName: string
): string {
  if (!tpl?.body_text) {
    return `[Plantilla Meta: ${fallbackName}]${
      params.filter(Boolean).length > 0 ? ` · ${params.filter(Boolean).join(' | ')}` : ''
    }`;
  }
  return tpl.body_text.replace(/\{\{(\d+)\}\}/g, (_, idxStr) => {
    const idx = Number(idxStr) - 1;
    return params[idx]?.trim() || `{{${idxStr}}}`;
  });
}

const CHANNEL_META: Record<
  InboxChannel,
  {
    label: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  WHATSAPP: {
    label: 'WhatsApp',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    icon: MessageCircle,
  },
  EMAIL: {
    label: 'Correo',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    icon: Mail,
  },
  INSTAGRAM: {
    label: 'Instagram',
    badge: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
    icon: Instagram,
  },
  WEBCHAT: {
    label: 'Webchat',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    icon: Globe,
  },
};

const QUICK_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '🔥'];

function parseMessageMetadata(raw?: string | null): {
  reply_to: MessageReplySnapshot | null;
  reactions: MessageReaction[];
  ai_preseller: boolean;
  ai_turn: number | null;
} {
  if (!raw) {
    return { reply_to: null, reactions: [], ai_preseller: false, ai_turn: null };
  }
  try {
    const parsed = JSON.parse(raw) as {
      reply_to?: MessageReplySnapshot | null;
      reactions?: MessageReaction[];
      ai_preseller?: boolean;
      turn?: number;
    };
    return {
      reply_to:
        parsed.reply_to && typeof parsed.reply_to.body === 'string'
          ? parsed.reply_to
          : null,
      reactions: Array.isArray(parsed.reactions) ? parsed.reactions : [],
      ai_preseller: Boolean(parsed.ai_preseller),
      ai_turn: typeof parsed.turn === 'number' ? parsed.turn : null,
    };
  } catch {
    return { reply_to: null, reactions: [], ai_preseller: false, ai_turn: null };
  }
}

function interpolateTemplate(
  body: string,
  contactFirstName?: string,
  companyName?: string | null
): string {
  return body
    .replace(/\{\{nombre\}\}/gi, contactFirstName || 'cliente')
    .replace(/\{\{empresa\}\}/gi, companyName || 'tu empresa');
}

const DeliveryIcon: React.FC<{ msg: InboxMessage }> = ({ msg }) => {
  if (msg.direction !== 'outbound') return null;
  if (msg.delivery_status === 'failed') {
    return (
      <span
        className="inline-flex items-center gap-0.5 text-rose-400"
        title={msg.error_message || 'Error al enviar'}
      >
        <AlertCircle className="h-3 w-3" />
      </span>
    );
  }
  if (msg.delivery_status === 'read') {
    return <CheckCheck className="h-3 w-3 text-sky-300" />;
  }
  if (msg.delivery_status === 'delivered') {
    return <CheckCheck className="h-3 w-3 text-slate-300" />;
  }
  return <Check className="h-3 w-3 text-slate-300" />;
};

export const InboxPage: React.FC = () => {
  const qc = useQueryClient();
  const { activeTenant, user } = useAuth();
  const inboxRealtime = useInboxRealtime();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const currency = activeTenant?.currency || 'USD';
  const canManageSla =
    user?.role === 'AGENCY_ADMIN' || user?.role === 'CLIENT_OWNER';

  const [statusFilter, setStatusFilter] = useState<ConversationStatus | 'all'>(
    'open'
  );
  const [assignedFilter, setAssignedFilter] = useState<
    'all' | 'me' | 'unassigned'
  >('all');
  const [channelFilter, setChannelFilter] = useState<InboxChannel | 'ALL'>(
    'ALL'
  );
  const [slaFilter, setSlaFilter] = useState<'all' | 'waiting' | 'breach'>(
    'all'
  );
  const [search, setSearch] = useState('');

  // Fase 24: Modal rápido para enviar enlace /confirm/:token al cliente
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [confirmSummaryInput, setConfirmSummaryInput] = useState('');
  const [confirmAmountInput, setConfirmAmountInput] = useState('');
  const [confirmDealId, setConfirmDealId] = useState('');
  const [confirmSendToChat, setConfirmSendToChat] = useState(true);
  const [lastCreatedConfirmUrl, setLastCreatedConfirmUrl] = useState<
    string | null
  >(null);

  const [selectedConvId, setSelectedConvId] = useState<string | null>(
    () => searchParams.get('conv') || searchParams.get('conversation') || null
  );
  // Navegación responsiva (< lg: Lista | Chat full-screen | CRM full-screen; en lg: 2 cols + toggle CRM; en xl: 3 cols)
  const [mobilePane, setMobilePane] = useState<'list' | 'chat' | 'crm'>(() =>
    searchParams.get('conv') || searchParams.get('conversation')
      ? 'chat'
      : 'list'
  );
  const [showLgCrm, setShowLgCrm] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [mobileHeaderMenuOpen, setMobileHeaderMenuOpen] = useState(false);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Composer state
  const [composerMode, setComposerMode] = useState<'outbound' | 'internal_note'>(
    'outbound'
  );
  const [draftBody, setDraftBody] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [pendingAttachment, setPendingAttachment] =
    useState<MediaFileSummary | null>(null);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  // Fase 20: Responder citando, reacciones emoji, notas de voz y edición rápida en Info CRM
  const [replyTarget, setReplyTarget] = useState<{
    id: string;
    body: string;
    senderLabel: string;
  } | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(
    null
  );
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'paused'>(
    'idle'
  );
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceLiveBars, setVoiceLiveBars] = useState<number[]>([]);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voicePreviewWaveform, setVoicePreviewWaveform] = useState<number[]>(
    []
  );
  const [voicePreviewDuration, setVoicePreviewDuration] = useState(0);
  const [sendingVoice, setSendingVoice] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceRecordStreamRef = useRef<MediaStream | null>(null);
  const voiceFormatRef = useRef<PreferredVoiceFormat | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceOpusPacketsRef = useRef<Uint8Array[]>([]);
  const voiceOpusHeadRef = useRef<Uint8Array | null>(null);
  const voiceFallbackBlobRef = useRef<Blob | null>(null);
  const voicePreviewBlobRef = useRef<Blob | null>(null);
  const voicePreviewUrlRef = useRef<string | null>(null);
  const voiceLevelsRef = useRef<number[]>([]);
  const voiceAudioCtxRef = useRef<AudioContext | null>(null);
  const voiceAnalyserRef = useRef<AnalyserNode | null>(null);
  const voiceLevelTimerRef = useRef<number | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceStopActionRef = useRef<'pause' | 'send' | 'discard'>('discard');
  const voiceSecondsRef = useRef(0);

  const [editingContactInline, setEditingContactInline] = useState(false);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editWaUser, setEditWaUser] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editInterest, setEditInterest] = useState('');
  const [aiTone, setAiTone] = useState<'friendly' | 'closing' | 'followup'>(
    'friendly'
  );
  const [showAiToneBar, setShowAiToneBar] = useState(false);

  // Modals
  const [newConvOpen, setNewConvOpen] = useState(false);
  const [newContactId, setNewContactId] = useState('');
  const [newChannel, setNewChannel] = useState<InboxChannel>('WHATSAPP');
  const [newSubject, setNewSubject] = useState('');

  const [simModalOpen, setSimModalOpen] = useState(false);
  const [simText, setSimText] = useState('');

  const [quickDealOpen, setQuickDealOpen] = useState(false);
  const [quickDealTitle, setQuickDealTitle] = useState('');
  const [quickDealAmount, setQuickDealAmount] = useState('');

  // Cierre directo con Oferta + Variantes + Voucher desde el chat
  const [pendingInboxWon, setPendingInboxWon] = useState<{
    dealId: string | null;
    dealTitle: string;
    stageId: string;
  } | null>(null);
  const profitabilityEnabled = getTenantEnabledModules(activeTenant).has(
    'profitability'
  );

  const { data: workspaceConfig } = useQuery({
    queryKey: ['workspace-config'],
    queryFn: apiClient.getWorkspaceConfig,
  });

  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [manualTemplateName, setManualTemplateName] = useState('hello_world');
  const [manualTemplateLang, setManualTemplateLang] = useState('en_US');
  const [templateParams, setTemplateParams] = useState<string[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [listLimit, setListLimit] = useState(50);
  const [msgLimit, setMsgLimit] = useState(80);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inboxVersionRef = useRef<number | null>(null);
  const activeConvUpdatedRef = useRef<string | null>(null);
  const lastMsgCreatedAtRef = useRef<string | null>(null);

  useEffect(() => {
    const convParam =
      searchParams.get('conv') || searchParams.get('conversation');
    const draftParam = searchParams.get('draft');
    if (convParam && convParam !== selectedConvId) {
      setSelectedConvId(convParam);
      setMobilePane('chat');
      setShowLgCrm(false);
    } else if (convParam) {
      setMobilePane('chat');
    }
    if (draftParam) {
      setComposerMode('outbound');
      setDraftBody(draftParam);
      const next = new URLSearchParams(searchParams);
      next.delete('draft');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, selectedConvId, setSearchParams]);

  useEffect(() => {
    setListLimit(50);
  }, [statusFilter, assignedFilter, channelFilter, slaFilter, search]);

  useEffect(() => {
    setMsgLimit(80);
    activeConvUpdatedRef.current = null;
    lastMsgCreatedAtRef.current = null;
  }, [selectedConvId]);

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: [
      'inbox-conversations',
      {
        status: statusFilter,
        assigned: assignedFilter,
        channel: channelFilter,
        sla: slaFilter,
        q: search,
        limit: listLimit,
      },
    ],
    queryFn: () =>
      apiClient.getConversations({
        status: statusFilter,
        assigned: assignedFilter,
        channel: channelFilter,
        sla: slaFilter,
        q: search || undefined,
        limit: listLimit,
      }),
  });

  useEffect(() => {
    if (typeof listData?.inbox_version === 'number') {
      inboxVersionRef.current = listData.inbox_version;
    }
    if (typeof listData?.unread_total === 'number') {
      qc.setQueryData(['inbox-unread-count', activeTenant?.id], {
        unread_total: listData.unread_total,
        open_count: 0,
      });
    }
  }, [listData?.inbox_version, listData?.unread_total, activeTenant?.id, qc]);

  const conversations = listData?.conversations ?? [];

  // Auto-seleccionar primera conversación si no hay ninguna seleccionada
  useEffect(() => {
    const paramConv = searchParams.get('conv');
    if (paramConv && paramConv !== selectedConvId) {
      setSelectedConvId(paramConv);
      return;
    }
    if (!selectedConvId && conversations.length > 0) {
      setSelectedConvId(conversations[0].id);
    }
  }, [conversations, selectedConvId, searchParams]);

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['inbox-conversation', selectedConvId, msgLimit],
    queryFn: () => apiClient.getConversationDetail(selectedConvId!, msgLimit),
    enabled: Boolean(selectedConvId),
  });

  useEffect(() => {
    if (detail?.conversation?.updated_at) {
      activeConvUpdatedRef.current = detail.conversation.updated_at;
    }
    const msgs = detail?.messages ?? [];
    if (msgs.length > 0) {
      lastMsgCreatedAtRef.current = msgs[msgs.length - 1].created_at;
    }
  }, [detail?.conversation?.updated_at, detail?.messages]);

  // Suscripción push WebSocket en tiempo real (<100 ms vía Cloudflare Durable Object)
  // con coalescencia de ráfagas (350 ms) para evitar refrescos redundantes en campañas.
  useEffect(() => {
    let listRefreshTimer: number | null = null;
    let deltaInFlight = false;

    const scheduleListRefresh = () => {
      if (listRefreshTimer !== null) return;
      listRefreshTimer = window.setTimeout(() => {
        listRefreshTimer = null;
        qc.invalidateQueries({ queryKey: ['inbox-conversations'] });
      }, 350);
    };

    const fetchActiveDelta = async () => {
      if (!selectedConvId || deltaInFlight) return;
      deltaInFlight = true;
      try {
        const delta = await apiClient.getConversationDelta(
          selectedConvId,
          lastMsgCreatedAtRef.current
        );
        if (delta.conversation?.updated_at) {
          activeConvUpdatedRef.current = delta.conversation.updated_at;
        }
        qc.setQueryData<ConversationDetail>(
          ['inbox-conversation', selectedConvId, msgLimit],
          (prev) => {
            if (!prev) return prev;
            const statusMap = new Map(
              delta.status_updates.map((s) => [s.id, s])
            );
            const existingIds = new Set(prev.messages.map((m) => m.id));
            const updatedExisting = prev.messages.map((m) => {
              const st = statusMap.get(m.id);
              return st
                ? {
                    ...m,
                    delivery_status: st.delivery_status,
                    error_message: st.error_message ?? m.error_message,
                    metadata_json:
                      st.metadata_json !== undefined
                        ? st.metadata_json
                        : m.metadata_json,
                  }
                : m;
            });
            const appended = delta.new_messages.filter(
              (m) => !existingIds.has(m.id)
            );
            const mergedMessages = [...updatedExisting, ...appended];
            if (mergedMessages.length > 0) {
              lastMsgCreatedAtRef.current =
                mergedMessages[mergedMessages.length - 1].created_at;
            }
            return {
              ...prev,
              conversation: {
                ...prev.conversation,
                ...delta.conversation,
              },
              messages: mergedMessages,
              whatsapp_window:
                delta.whatsapp_window !== undefined
                  ? delta.whatsapp_window
                  : prev.whatsapp_window,
            };
          }
        );
      } catch {
        // Silencioso: si falla un delta puntual, el siguiente evento o reconexión lo sincroniza
      } finally {
        deltaInFlight = false;
      }
    };

    const unsubscribe = inboxRealtime.subscribe((ev) => {
      scheduleListRefresh();
      if (
        selectedConvId &&
        ev.conversation_id === selectedConvId &&
        (ev.type === 'message_inbound' ||
          ev.type === 'message_outbound' ||
          ev.type === 'status_update' ||
          ev.type === 'conversation_updated')
      ) {
        void fetchActiveDelta();
      }
    });

    return () => {
      unsubscribe();
      if (listRefreshTimer !== null) {
        window.clearTimeout(listRefreshTimer);
      }
    };
  }, [inboxRealtime, selectedConvId, msgLimit, qc]);

  // Pulso O(1) de respaldo: SOLO corre cuando WebSocket no está en vivo (`fallback`).
  // Cuando WebSocket está conectado (`live`), hay 0 polling periódico (ahorra ~70% de requests).
  useEffect(() => {
    if (inboxRealtime.status === 'live') return;

    let cancelled = false;
    let inFlight = false;

    const runPulse = async () => {
      if (cancelled || inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      try {
        const pulse = await apiClient.getInboxPulse({
          since_version: inboxVersionRef.current,
          conv_id: selectedConvId,
          since_conv_updated: activeConvUpdatedRef.current,
        });
        if (cancelled) return;

        inboxVersionRef.current = pulse.version;
        if (!pulse.changed) return;

        if (typeof pulse.unread_total === 'number') {
          qc.setQueryData(['inbox-unread-count', activeTenant?.id], {
            unread_total: pulse.unread_total,
            open_count: 0,
          });
        }

        // Refrescar la lista de conversaciones solo cuando hubo un evento real
        qc.invalidateQueries({ queryKey: ['inbox-conversations'] });

        // Si el chat abierto cambió, traer SOLO el delta (mensajes nuevos + acuses de entrega)
        if (pulse.conv_changed && selectedConvId) {
          const delta = await apiClient.getConversationDelta(
            selectedConvId,
            lastMsgCreatedAtRef.current
          );
          if (cancelled) return;

          if (delta.conversation?.updated_at) {
            activeConvUpdatedRef.current = delta.conversation.updated_at;
          }

          qc.setQueryData<ConversationDetail>(
            ['inbox-conversation', selectedConvId, msgLimit],
            (prev) => {
              if (!prev) return prev;
              const statusMap = new Map(
                delta.status_updates.map((s) => [s.id, s])
              );
              const existingIds = new Set(prev.messages.map((m) => m.id));
              const updatedExisting = prev.messages.map((m) => {
                const st = statusMap.get(m.id);
                return st
                  ? {
                      ...m,
                      delivery_status: st.delivery_status,
                      error_message: st.error_message ?? m.error_message,
                      metadata_json:
                        st.metadata_json !== undefined
                          ? st.metadata_json
                          : m.metadata_json,
                    }
                  : m;
              });
              const appended = delta.new_messages.filter(
                (m) => !existingIds.has(m.id)
              );
              const mergedMessages = [...updatedExisting, ...appended];
              if (mergedMessages.length > 0) {
                lastMsgCreatedAtRef.current =
                  mergedMessages[mergedMessages.length - 1].created_at;
              }
              return {
                ...prev,
                conversation: {
                  ...prev.conversation,
                  ...delta.conversation,
                },
                messages: mergedMessages,
                whatsapp_window:
                  delta.whatsapp_window !== undefined
                    ? delta.whatsapp_window
                    : prev.whatsapp_window,
              };
            }
          );
        }
      } catch {
        // Silencioso: el siguiente pulso reintentará sin interrumpir al asesor
      } finally {
        inFlight = false;
      }
    };

    const timer = window.setInterval(runPulse, 12_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runPulse();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [inboxRealtime.status, selectedConvId, msgLimit, activeTenant?.id, qc]);

  const { data: teamData } = useQuery({
    queryKey: ['team-active'],
    queryFn: () => apiClient.getTeam(false),
  });

  const { data: quickRepliesData } = useQuery({
    queryKey: ['quick-replies'],
    queryFn: apiClient.getQuickReplies,
  });

  const { data: allTagsData } = useQuery({
    queryKey: ['tags'],
    queryFn: apiClient.getTags,
    staleTime: 60_000,
  });

  const { data: channelsSummary } = useQuery({
    queryKey: ['settings-channels'],
    queryFn: apiClient.getSettingsChannels,
    staleTime: 60_000,
  });

  const { data: waTemplatesData, isLoading: waTemplatesLoading } = useQuery({
    queryKey: ['inbox-wa-templates'],
    queryFn: apiClient.getInboxWhatsAppTemplates,
    enabled: templateModalOpen,
    staleTime: 60_000,
  });

  const whatsappChannelCfg = (channelsSummary?.channels ?? []).find(
    (ch) => ch.channel === 'WHATSAPP'
  );
  const whatsappLiveConnected =
    whatsappChannelCfg?.provider === 'WHATSAPP_CLOUD' &&
    whatsappChannelCfg?.status === 'connected';

  const { data: contactsData } = useQuery({
    queryKey: ['contacts-options'],
    queryFn: () => apiClient.getContacts({ page_size: 100 }),
    enabled: newConvOpen,
  });

  useEffect(() => {
    if (detail?.conversation.subject) {
      setDraftSubject(detail.conversation.subject);
    } else {
      setDraftSubject('');
    }
  }, [detail?.conversation.id, detail?.conversation.subject]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.messages.length, selectedConvId]);

  const invalidateInbox = () => {
    qc.invalidateQueries({ queryKey: ['inbox-conversations'] });
    qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
    qc.invalidateQueries({ queryKey: ['inbox-unread-count'] });
  };

  const checkSlaReassignMutation = useMutation({
    mutationFn: apiClient.checkInboxSlaReassign,
    onSuccess: (res) => {
      invalidateInbox();
      if (res.reassigned_count > 0) {
        toast({
          title: `${res.reassigned_count} chat(s) reasignado(s) por SLA`,
          description:
            'Se rotaron al siguiente asesor activo y se dejó nota interna.',
          variant: 'success',
        });
      } else {
        toast({
          title: 'Sin chats para reasignar',
          description:
            res.skipped_reason === 'disabled'
              ? 'Activa la reasignación automática en Ajustes → Canales → SLA.'
              : res.skipped_reason === 'outside_business_hours'
                ? 'Actualmente estás fuera de horario laboral.'
                : 'Ningún chat asignado supera el umbral de reasignación.',
          variant: 'info',
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: 'Error verificando SLA',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const createConfirmationMutation = useMutation({
    mutationFn: () => {
      if (!selectedConvId || !detail) {
        throw new Error('Selecciona una conversación activa.');
      }
      return apiClient.createOrderConfirmation({
        conversation_id: selectedConvId,
        contact_id: detail.crm_context.contact.id,
        deal_id: confirmDealId || detail.conversation.deal_id || null,
        order_summary_text: confirmSummaryInput.trim(),
        expected_amount_cents: Math.max(
          0,
          Math.round((Number(confirmAmountInput) || 0) * 100)
        ),
        send_to_conversation: confirmSendToChat,
      });
    },
    onSuccess: (res) => {
      setLastCreatedConfirmUrl(res.public_url);
      navigator.clipboard.writeText(res.public_url).catch(() => undefined);
      invalidateInbox();
      if (res.sent_message) {
        toast({
          title: 'Enlace de confirmación enviado al cliente',
          description:
            'También se copió al portapapeles. Verás los datos y voucher aquí en cuanto confirme.',
          variant: 'success',
        });
        setConfirmModalOpen(false);
      } else if (res.message_skipped_reason === 'WINDOW_EXPIRED') {
        toast({
          title: 'Enlace creado y copiado (ventana 24h cerrada)',
          description:
            'Pega el enlace en una Plantilla Meta o compártelo manualmente.',
          variant: 'info',
        });
      } else {
        toast({
          title: 'Enlace de confirmación copiado',
          description: 'Listo para enviar al cliente.',
          variant: 'success',
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo generar el enlace',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const applyConfirmPaymentMutation = useMutation({
    mutationFn: (payload: { confirmationId: string; dealId?: string }) =>
      apiClient.applyOrderConfirmationPayment(payload.confirmationId, {
        deal_id: payload.dealId,
      }),
    onSuccess: () => {
      invalidateInbox();
      qc.invalidateQueries({ queryKey: ['profitability-fulfillment'] });
      toast({
        title: 'Abono validado y registrado en Caja',
        description: 'El voucher quedó contabilizado en el negocio.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo validar el abono',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      apiClient.sendMessage(selectedConvId!, {
        body: draftBody,
        direction: composerMode,
        attachment_media_id: pendingAttachment?.id ?? null,
        reply_to_message_id:
          composerMode === 'outbound' ? replyTarget?.id ?? null : null,
        subject:
          detail?.conversation.channel === 'EMAIL' && draftSubject.trim()
            ? draftSubject.trim()
            : null,
      }),
    onSuccess: (res) => {
      setSendError(null);
      setDraftBody('');
      if (composerInputRef.current) {
        composerInputRef.current.style.height = 'auto';
      }
      setPendingAttachment(null);
      setReplyTarget(null);
      setShowQuickReplies(false);
      setMobileActionsOpen(false);
      invalidateInbox();
      if (res.message.delivery_status === 'failed' && res.message.error_message) {
        toast({
          title: 'Error de entrega en el proveedor',
          description: res.message.error_message,
          variant: 'error',
        });
      }
    },
    onError: (err: Error) => {
      setSendError(err.message);
      toast({
        title: 'No se pudo enviar el mensaje',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const reactMutation = useMutation({
    mutationFn: (payload: { messageId: string; emoji: string }) =>
      apiClient.reactToMessage(selectedConvId!, payload.messageId, payload.emoji),
    onSuccess: () => {
      setReactionPickerMsgId(null);
      qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo enviar la reacción',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const suggestReplyMutation = useMutation({
    mutationFn: (tone: 'friendly' | 'closing' | 'followup') =>
      apiClient.suggestConversationReply(selectedConvId!, { tone }),
    onSuccess: (res) => {
      setComposerMode('outbound');
      setDraftBody(res.suggestion);
      setShowAiToneBar(false);
      setMobileActionsOpen(false);
      window.setTimeout(() => {
        if (composerInputRef.current) {
          composerInputRef.current.focus();
          composerInputRef.current.style.height = 'auto';
          composerInputRef.current.style.height = `${Math.min(
            composerInputRef.current.scrollHeight,
            112
          )}px`;
        }
      }, 20);
      toast({
        title:
          res.source === 'workers_ai'
            ? 'Borrador IA generado con stock y ofertas reales'
            : 'Borrador sugerido listo para revisar',
        description: 'Revisa el texto y presiona Enviar cuando gustes.',
        variant: 'info',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo generar la sugerencia',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const quickEditContactMutation = useMutation({
    mutationFn: (contactId: string) =>
      apiClient.patchContact(contactId, {
        first_name: editFirstName.trim(),
        last_name: editLastName.trim(),
        phone: editPhone.trim() || null,
        whatsapp_username: editWaUser.trim() || null,
        city: editCity.trim() || null,
        interest: editInterest.trim() || null,
      }),
    onSuccess: () => {
      setEditingContactInline(false);
      invalidateInbox();
      qc.invalidateQueries({ queryKey: ['contacts'] });
      toast({
        title: 'Contacto actualizado',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo actualizar el contacto',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const assignTagMutation = useMutation({
    mutationFn: (payload: { tagId: string; contactId: string }) =>
      apiClient.assignTag({
        tag_id: payload.tagId,
        entity_type: 'contact',
        entity_id: payload.contactId,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
    },
  });

  const unassignTagMutation = useMutation({
    mutationFn: (payload: { tagId: string; contactId: string }) =>
      apiClient.unassignTag({
        tag_id: payload.tagId,
        entity_type: 'contact',
        entity_id: payload.contactId,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
    },
  });

  const stopVoiceTimers = () => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceLevelTimerRef.current !== null) {
      window.clearInterval(voiceLevelTimerRef.current);
      voiceLevelTimerRef.current = null;
    }
  };

  const revokeVoicePreviewUrl = () => {
    if (voicePreviewUrlRef.current) {
      URL.revokeObjectURL(voicePreviewUrlRef.current);
      voicePreviewUrlRef.current = null;
    }
    setVoicePreviewUrl(null);
  };

  const cleanupVoiceSession = () => {
    stopVoiceTimers();
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      voiceStopActionRef.current = 'discard';
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    if (voiceAudioCtxRef.current) {
      void voiceAudioCtxRef.current.close().catch(() => undefined);
      voiceAudioCtxRef.current = null;
      voiceAnalyserRef.current = null;
    }
    if (voiceStreamRef.current) {
      for (const tr of voiceStreamRef.current.getTracks()) {
        tr.stop();
      }
      voiceStreamRef.current = null;
    }
    voiceRecordStreamRef.current = null;
    voiceChunksRef.current = [];
    voiceOpusPacketsRef.current = [];
    voiceOpusHeadRef.current = null;
    voiceFallbackBlobRef.current = null;
    voicePreviewBlobRef.current = null;
    voiceLevelsRef.current = [];
    voiceFormatRef.current = null;
    voiceSecondsRef.current = 0;
    revokeVoicePreviewUrl();
    setVoiceState('idle');
    setVoiceSeconds(0);
    setVoiceLiveBars([]);
    setVoicePreviewWaveform([]);
    setVoicePreviewDuration(0);
  };

  useEffect(() => {
    return () => {
      cleanupVoiceSession();
    };
  }, []);

  useEffect(() => {
    setReplyTarget(null);
    setReactionPickerMsgId(null);
    setEditingContactInline(false);
    cleanupVoiceSession();
  }, [selectedConvId]);

  const uploadAndSendVoiceBlob = async (
    blob: Blob,
    fmt: PreferredVoiceFormat
  ) => {
    if (!selectedConvId) return;
    setSendingVoice(true);
    try {
      const voiceFile = new File(
        [blob],
        `nota-voz-${Date.now()}.${fmt.ext}`,
        { type: fmt.uploadMime }
      );
      const { file: uploaded } = await apiClient.uploadMedia({
        file: voiceFile,
        category: 'inbox_attachment',
        entity_type: 'conversation',
        entity_id: selectedConvId,
      });
      const res = await apiClient.sendMessage(selectedConvId, {
        body: '',
        direction: 'outbound',
        attachment_media_id: uploaded.id,
        reply_to_message_id: replyTarget?.id ?? null,
      });
      setReplyTarget(null);
      invalidateInbox();
      if (
        res.message.delivery_status === 'failed' &&
        res.message.error_message
      ) {
        toast({
          title: 'Meta rechazó la nota de voz',
          description: res.message.error_message,
          variant: 'error',
        });
      }
    } catch (err) {
      toast({
        title: 'No se pudo enviar la nota de voz',
        description:
          err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    } finally {
      setSendingVoice(false);
    }
  };

  const startVoiceSegment = async (isResume: boolean) => {
    if (!selectedConvId || sendingVoice) return;
    const fmt = voiceFormatRef.current ?? pickPreferredVoiceMime();
    if (!fmt) {
      toast({
        title: 'Formato de audio no soportado',
        description:
          'Puedes adjuntar un archivo .ogg, .m4a o .mp3 con el botón Adjuntar.',
        variant: 'error',
      });
      return;
    }
    voiceFormatRef.current = fmt;

    try {
      // Reutilizar el stream abierto al reanudar tras pausa (cero re-prompt de permisos)
      let stream = voiceStreamRef.current;
      const hasLiveTrack = Boolean(
        stream?.getAudioTracks().some((t) => t.readyState === 'live')
      );
      if (!stream || !hasLiveTrack) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        voiceStreamRef.current = stream;
      }

      // Mezcla forzada a MONO 1 canal (Meta WhatsApp exige Opus Mono -ac 1; micrófonos Windows suelen dar estéreo 2 canales)
      // + analizador en vivo para la forma de onda animada
      if (!voiceAnalyserRef.current || !voiceRecordStreamRef.current) {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = voiceAudioCtxRef.current ?? new AudioCtx();
            if (audioCtx.state === 'suspended') {
              await audioCtx.resume().catch(() => undefined);
            }
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);

            // Downmix explícito L+R -> 1 canal Mono para pasar escrutinio mediaEngine de Meta
            const monoDest = audioCtx.createMediaStreamDestination();
            monoDest.channelCount = 1;
            monoDest.channelCountMode = 'explicit';
            monoDest.channelInterpretation = 'speakers';
            source.connect(monoDest);

            voiceAudioCtxRef.current = audioCtx;
            voiceAnalyserRef.current = analyser;
            voiceRecordStreamRef.current =
              monoDest.stream.getAudioTracks().length > 0
                ? monoDest.stream
                : stream;
          } else {
            voiceRecordStreamRef.current = stream;
          }
        } catch {
          voiceRecordStreamRef.current = stream;
        }
      }

      if (!isResume) {
        voiceOpusPacketsRef.current = [];
        voiceOpusHeadRef.current = null;
        voiceFallbackBlobRef.current = null;
        voiceLevelsRef.current = [];
        voiceSecondsRef.current = 0;
        setVoiceSeconds(0);
        setVoiceLiveBars([]);
      }
      revokeVoicePreviewUrl();
      voicePreviewBlobRef.current = null;
      voiceChunksRef.current = [];
      voiceStopActionRef.current = 'pause';

      const targetStream = voiceRecordStreamRef.current ?? stream;
      const recorder = new MediaRecorder(targetStream, {
        mimeType: fmt.mimeType,
        audioBitsPerSecond: 32000,
      });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stopVoiceTimers();
        const action = voiceStopActionRef.current;
        const chunks = [...voiceChunksRef.current];
        voiceChunksRef.current = [];
        mediaRecorderRef.current = null;

        if (action === 'discard') {
          cleanupVoiceSession();
          return;
        }

        try {
          if (chunks.length > 0) {
            const rawSegment = new Blob(chunks, { type: fmt.mimeType });
            if (fmt.supportsMultiSegment) {
              const { packets, opusHead } = await extractOpusFromSegment(
                rawSegment,
                fmt.container === 'ogg' ? 'ogg' : 'webm'
              );
              if (opusHead && !voiceOpusHeadRef.current) {
                voiceOpusHeadRef.current = opusHead;
              }
              if (packets.length > 0) {
                voiceOpusPacketsRef.current.push(...packets);
              }
            } else {
              voiceFallbackBlobRef.current = rawSegment;
            }
          }

          let assembledBlob: Blob | null = null;
          let computedDur = voiceSecondsRef.current;

          if (fmt.supportsMultiSegment) {
            if (voiceOpusPacketsRef.current.length > 0) {
              assembledBlob = muxOpusPacketsToOgg(
                voiceOpusPacketsRef.current,
                voiceOpusHeadRef.current
              );
              const opusDur = computeDurationSecondsFromOpusPackets(
                voiceOpusPacketsRef.current
              );
              if (opusDur > 0) computedDur = opusDur;
            }
          } else {
            assembledBlob = voiceFallbackBlobRef.current;
          }

          if (!assembledBlob) {
            if (action === 'send') {
              cleanupVoiceSession();
              toast({
                title: 'Grabación demasiado corta',
                description:
                  'Graba al menos 1 segundo para generar la nota de voz.',
                variant: 'info',
              });
            } else {
              setVoiceState('paused');
            }
            return;
          }

          if (action === 'send') {
            const blobToSend = assembledBlob;
            const fmtToSend = fmt;
            cleanupVoiceSession();
            await uploadAndSendVoiceBlob(blobToSend, fmtToSend);
            return;
          }

          // Modo PAUSA con vista previa lista para escuchar o continuar grabando
          voicePreviewBlobRef.current = assembledBlob;
          revokeVoicePreviewUrl();
          const previewUrl = URL.createObjectURL(assembledBlob);
          voicePreviewUrlRef.current = previewUrl;
          setVoicePreviewUrl(previewUrl);
          setVoicePreviewWaveform(
            normalizeWaveformBars(voiceLevelsRef.current, 24)
          );
          setVoicePreviewDuration(Math.max(1, Math.round(computedDur)));
          setVoiceState('paused');
        } catch (err) {
          toast({
            title: 'Error procesando el audio',
            description:
              err instanceof Error ? err.message : 'Intenta grabar nuevamente.',
            variant: 'error',
          });
          cleanupVoiceSession();
        }
      };

      recorder.start(200);
      setVoiceState('recording');

      voiceTimerRef.current = window.setInterval(() => {
        voiceSecondsRef.current += 1;
        setVoiceSeconds(voiceSecondsRef.current);
      }, 1000);

      const timeData = new Uint8Array(128);
      voiceLevelTimerRef.current = window.setInterval(() => {
        let level = 0.25;
        if (voiceAnalyserRef.current) {
          voiceAnalyserRef.current.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          level = Math.max(0.14, Math.min(1, rms * 4.2));
        }
        voiceLevelsRef.current.push(level);
        setVoiceLiveBars((prev) => [...prev.slice(-19), level]);
      }, 110);
    } catch {
      cleanupVoiceSession();
      toast({
        title: 'Permiso de micrófono denegado',
        description:
          'Habilita el micrófono en el navegador para grabar notas de voz.',
        variant: 'error',
      });
    }
  };

  const handleStartVoiceRecording = async () => {
    if (!selectedConvId || voiceState !== 'idle' || sendingVoice) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast({
        title: 'Micrófono no disponible',
        description:
          'Tu navegador no soporta grabación de audio en este contexto.',
        variant: 'error',
      });
      return;
    }
    await startVoiceSegment(false);
  };

  const handlePauseVoiceRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      voiceStopActionRef.current = 'pause';
      rec.stop();
    }
  };

  const handleResumeVoiceRecording = async () => {
    if (voiceState !== 'paused' || sendingVoice) return;
    await startVoiceSegment(true);
  };

  const handleDiscardVoiceRecording = () => {
    cleanupVoiceSession();
  };

  const handleSendVoiceRecording = async () => {
    if (sendingVoice) return;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      voiceStopActionRef.current = 'send';
      rec.stop();
      return;
    }
    const blob = voicePreviewBlobRef.current;
    const fmt = voiceFormatRef.current;
    if (blob && fmt) {
      cleanupVoiceSession();
      await uploadAndSendVoiceBlob(blob, fmt);
    } else {
      cleanupVoiceSession();
    }
  };

  const handleUploadInboxAttachment = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedConvId) return;
    setUploadingAttachment(true);
    try {
      const { file: uploaded } = await apiClient.uploadMedia({
        file,
        category: 'inbox_attachment',
        entity_type: 'conversation',
        entity_id: selectedConvId,
      });
      setPendingAttachment(uploaded);
      toast({
        title: 'Adjunto listo para enviar',
        description: uploaded.filename,
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'No se pudo subir el adjunto',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    } finally {
      setUploadingAttachment(false);
    }
  };

  const sendTemplateMutation = useMutation({
    mutationFn: () => {
      const picked = (waTemplatesData?.templates ?? []).find(
        (t) => t.id === selectedTemplateId
      );
      const name = picked ? picked.name : manualTemplateName.trim();
      const language = picked ? picked.language : manualTemplateLang.trim() || 'es';
      const cleanedParams = picked
        ? templateParams.slice(0, picked.variable_count)
        : templateParams.filter((p) => p.trim().length > 0);
      const renderedBody = renderMetaTemplatePreview(
        picked ?? null,
        cleanedParams,
        name
      );

      return apiClient.sendMessage(selectedConvId!, {
        direction: 'outbound',
        message_type: 'template',
        template_name: name,
        template_language: language,
        template_params: cleanedParams,
        body: renderedBody,
      });
    },
    onSuccess: (res) => {
      setTemplateModalOpen(false);
      setSendError(null);
      invalidateInbox();
      if (res.message.delivery_status === 'failed') {
        toast({
          title: 'Meta rechazó la plantilla',
          description: res.message.error_message || 'Revisa el nombre o idioma.',
          variant: 'error',
        });
      } else {
        toast({
          title: 'Plantilla Meta enviada',
          description:
            res.mode === 'live'
              ? 'Enviada por WhatsApp Cloud API.'
              : 'Registrada en modo Sandbox.',
          variant: 'success',
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: 'Error enviando plantilla',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const openTemplateModal = () => {
    setSendError(null);
    const first = waTemplatesData?.templates?.[0];
    if (first) {
      setSelectedTemplateId(first.id);
      const defaults = Array.from({ length: first.variable_count }, (_, idx) =>
        idx === 0 ? detail?.crm_context.contact.first_name || '' : ''
      );
      setTemplateParams(defaults);
    } else {
      setSelectedTemplateId('');
      setTemplateParams([]);
    }
    setTemplateModalOpen(true);
  };

  const { data: aiPresellerData } = useQuery({
    queryKey: ['settings-ai-preseller'],
    queryFn: apiClient.getAiPresellerConfig,
    staleTime: 60_000,
  });

  const patchConvMutation = useMutation({
    mutationFn: (patch: Parameters<typeof apiClient.patchConversation>[1]) =>
      apiClient.patchConversation(selectedConvId!, patch),
    onSuccess: invalidateInbox,
  });

  const toggleAiPresellerMutation = useMutation({
    mutationFn: (paused: boolean) =>
      apiClient.toggleConversationAiPreseller(selectedConvId!, paused),
    onSuccess: (res) => {
      invalidateInbox();
      toast({
        title: res.ai_preseller_paused
          ? 'Pre-vendedor IA pausado en este chat'
          : 'Pre-vendedor IA reactivado en este chat',
        variant: 'success',
      });
    },
  });

  const openConvMutation = useMutation({
    mutationFn: () =>
      apiClient.openConversation({
        contact_id: newContactId,
        channel: newChannel,
        subject: newChannel === 'EMAIL' ? newSubject || 'Seguimiento' : null,
      }),
    onSuccess: (res) => {
      setNewConvOpen(false);
      setNewContactId('');
      setNewSubject('');
      setSelectedConvId(res.id);
      setSearchParams({ conv: res.id });
      qc.invalidateQueries({ queryKey: ['inbox-conversations'] });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: () => apiClient.simulateInboundMessage(selectedConvId!, simText),
    onSuccess: () => {
      setSimModalOpen(false);
      setSimText('');
      invalidateInbox();
    },
  });

  const moveDealMutation = useMutation({
    mutationFn: async ({
      dealId,
      stageId,
      wonSale,
      payment,
      dealTitleForCreate,
    }: {
      dealId: string | null;
      stageId: string;
      wonSale?: WonSalePayload;
      payment?: WonSalePaymentExtras;
      dealTitleForCreate?: string;
    }) => {
      let targetDealId = dealId;
      if (!targetDealId && detail) {
        const created = await apiClient.createDeal({
          title:
            dealTitleForCreate ||
            `Venta WhatsApp · ${detail.crm_context.contact.first_name}`,
          primary_contact_id: detail.crm_context.contact.id,
          company_id: detail.crm_context.contact.company_id ?? null,
          amount_cents: 0,
          source: detail.crm_context.contact.source,
        });
        targetDealId = created.deal.id;
      }
      const res = await apiClient.moveDeal(targetDealId!, {
        stage_id: stageId,
        position: 0,
        won_sale: wonSale,
      });
      if (payment?.recordPayment && payment.amount_cents > 0) {
        await apiClient.addDealPayment(targetDealId!, {
          amount_cents: payment.amount_cents,
          payment_method: payment.payment_method,
          reference_code: payment.reference_code,
          voucher_media_id: payment.voucher_media_id,
          notes: 'Registrado al cerrar venta desde Bandeja WhatsApp',
        });
      }
      return res;
    },
    onSuccess: (_res, vars) => {
      setPendingInboxWon(null);
      qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['growth-capi'] });
      qc.invalidateQueries({ queryKey: ['growth-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-overview'] });
      qc.invalidateQueries({ queryKey: ['profitability-products'] });
      qc.invalidateQueries({ queryKey: ['profitability-fulfillment'] });
      if (vars.wonSale) {
        toast({
          title: 'Venta cerrada y stock descontado',
          description: vars.payment?.recordPayment
            ? 'Oferta, variantes y pago/voucher registrados desde el chat.'
            : 'Oferta y variantes registradas desde el chat.',
          variant: 'success',
        });
      }
    },
    onError: (err, vars) => {
      if (
        err instanceof ApiError &&
        (err.body as { code?: string } | undefined)?.code ===
          'OFFER_REQUIRED_ON_WON' &&
        detail
      ) {
        const dl = detail.crm_context.deals.find((d) => d.id === vars.dealId);
        setPendingInboxWon({
          dealId: vars.dealId,
          dealTitle:
            dl?.title || `Venta · ${detail.crm_context.contact.first_name}`,
          stageId: vars.stageId,
        });
        return;
      }
      toast({
        title: 'No se pudo actualizar la oportunidad',
        description: err instanceof Error ? err.message : 'Intenta nuevamente.',
        variant: 'error',
      });
    },
  });

  const updateLifecycleMutation = useMutation({
    mutationFn: ({
      contactId,
      stage,
    }: {
      contactId: string;
      stage: LifecycleStage;
    }) => apiClient.patchContact(contactId, { lifecycle_stage: stage }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
    },
  });

  const createQuickDealMutation = useMutation({
    mutationFn: () =>
      apiClient.createDeal({
        title: quickDealTitle,
        primary_contact_id: detail!.crm_context.contact.id,
        company_id: detail!.crm_context.contact.company_id ?? null,
        amount_cents: Math.round((Number(quickDealAmount) || 0) * 100),
        source: detail!.crm_context.contact.source,
      }),
    onSuccess: () => {
      setQuickDealOpen(false);
      setQuickDealTitle('');
      setQuickDealAmount('');
      qc.invalidateQueries({ queryKey: ['inbox-conversation', selectedConvId] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });

  const activeConv = detail?.conversation ?? null;
  const activeChannelMeta = activeConv
    ? CHANNEL_META[activeConv.channel]
    : null;
  const quickReplies = (quickRepliesData?.quick_replies ?? []).filter(
    (qr) =>
      !activeConv || qr.channel === 'ALL' || qr.channel === activeConv.channel
  );

  const handlePickQuickReply = (qr: QuickReply) => {
    const interpolated = interpolateTemplate(
      qr.body,
      detail?.crm_context.contact.first_name,
      detail?.crm_context.company?.name
    );
    setDraftBody(interpolated);
    setShowQuickReplies(false);
  };

  const handleSelectConversation = (id: string) => {
    setSelectedConvId(id);
    setMobilePane('chat');
    setMobileActionsOpen(false);
    setMobileHeaderMenuOpen(false);
    setShowQuickReplies(false);
    setSearchParams({ conv: id });
  };

  return (
    <div className="h-[calc(100dvh-9.5rem)] lg:h-[calc(100dvh-5.75rem)] flex flex-col gap-2.5 lg:gap-3">
      {/* Cabecera compacta (en móvil solo visible en Lista; al abrir chat es pantalla completa tipo app nativa) */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold text-slate-100 flex items-center gap-2">
            <span className="truncate">
              <span className="sm:hidden">Bandeja</span>
              <span className="hidden sm:inline">Bandeja de Entrada Omnicanal</span>
            </span>
            {(listData?.unread_total ?? 0) > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0">
                {listData?.unread_total} sin leer
              </span>
            )}
          </h1>
          <p className="hidden lg:block text-xs text-slate-400">
            Responde a leads B2C (WhatsApp/Instagram/Webchat) y B2B (Correo/WhatsApp) sin salir del CRM.
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Indicador de WebSocket Tiempo Real + Toggle Sonido */}
          <span
            title={
              inboxRealtime.status === 'live'
                ? 'Conectado por WebSocket en tiempo real (<100 ms, sin polling)'
                : inboxRealtime.status === 'connecting'
                  ? 'Conectando canal en tiempo real...'
                  : 'Modo sincronización por pulso inteligente'
            }
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium ${
              inboxRealtime.status === 'live'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : inboxRealtime.status === 'connecting'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
          >
            <Wifi className="h-3 w-3 shrink-0" />
            {inboxRealtime.status === 'live'
              ? 'Tiempo real'
              : inboxRealtime.status === 'connecting'
                ? 'Conectando'
                : 'Pulso'}
          </span>

          <button
            type="button"
            onClick={inboxRealtime.toggleSound}
            aria-label={
              inboxRealtime.soundEnabled
                ? 'Silenciar sonido de mensajes entrantes'
                : 'Activar sonido de mensajes entrantes'
            }
            title={
              inboxRealtime.soundEnabled
                ? 'Sonido activo al llegar mensajes (clic para silenciar)'
                : 'Sonido silenciado (clic para activar)'
            }
            className={`h-8 w-8 sm:h-9 sm:w-9 inline-flex items-center justify-center rounded-xl border transition-colors ${
              inboxRealtime.soundEnabled
                ? 'bg-slate-900 border-slate-700 text-emerald-400 hover:bg-slate-800'
                : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
            }`}
          >
            {inboxRealtime.soundEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </button>

          <Link
            to="/settings/whatsapp"
            className={`hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-[11px] font-medium transition-colors ${
              whatsappLiveConnected
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300'
            }`}
            title="Gestionar conexión oficial Meta WhatsApp Cloud API"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            {whatsappLiveConnected
              ? `WhatsApp Cloud · ${
                  whatsappChannelCfg?.display_phone_number || 'En vivo'
                }`
              : 'Conectar WhatsApp Cloud'}
          </Link>
          <button
            type="button"
            onClick={() => setNewConvOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shadow-sm"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Nueva conversación</span>
            <span className="sm:hidden">Nuevo</span>
          </button>
        </div>
      </div>

      {/* Layout responsivo: Lista o Pantalla Completa Nativa en móvil (< lg) · 2 cols en lg · 3 cols en xl */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* COLUMNA 1: Lista de conversaciones */}
        <div
          className={`${
            mobilePane === 'list' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-4 xl:col-span-3 flex-col min-h-0 rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden`}
        >
          <div className="p-3 border-b border-slate-800 space-y-2.5">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar chat, teléfono, empresa..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Tabs estado */}
            <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {(
                [
                  { id: 'open', label: 'Abiertas' },
                  { id: 'pending', label: 'Pend.' },
                  { id: 'resolved', label: 'Resueltas' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`py-1 rounded-lg text-[11px] font-medium transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Filtros asignación + canal */}
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={assignedFilter}
                onChange={(e) =>
                  setAssignedFilter(
                    e.target.value as 'all' | 'me' | 'unassigned'
                  )
                }
                className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
              >
                <option value="all">Todo el equipo</option>
                <option value="me">Mis chats</option>
                <option value="unassigned">Sin asignar</option>
              </select>
              <select
                value={channelFilter}
                onChange={(e) =>
                  setChannelFilter(e.target.value as InboxChannel | 'ALL')
                }
                className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
              >
                <option value="ALL">Todos canales</option>
                <option value="WHATSAPP">WhatsApp</option>
                <option value="EMAIL">Correo</option>
                <option value="INSTAGRAM">Instagram</option>
                <option value="WEBCHAT">Webchat</option>
              </select>
            </div>

            {/* Fase 24: Semáforo SLA rápido + aviso fuera de horario */}
            <div className="flex items-center gap-1 flex-wrap">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  {
                    id: 'waiting',
                    label: `Sin resp.${listData?.sla_summary?.waiting_count ? ` (${listData.sla_summary.waiting_count})` : ''}`,
                  },
                  {
                    id: 'breach',
                    label: `SLA venc.${listData?.sla_summary?.breach_count ? ` (${listData.sla_summary.breach_count})` : ''}`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSlaFilter(f.id)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-colors ${
                    slaFilter === f.id
                      ? f.id === 'breach'
                        ? 'bg-rose-600 border-rose-500 text-white'
                        : 'bg-indigo-600 border-indigo-500 text-white'
                      : f.id === 'breach' &&
                          (listData?.sla_summary?.breach_count ?? 0) > 0
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}

              {canManageSla &&
                listData?.sla_config?.sla_auto_reassign_enabled &&
                (listData?.sla_summary?.breach_count ?? 0) > 0 && (
                  <button
                    type="button"
                    disabled={checkSlaReassignMutation.isPending}
                    onClick={() => checkSlaReassignMutation.mutate()}
                    title="Reasignar chats vencidos al siguiente asesor activo"
                    className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[10px] font-semibold text-amber-300"
                  >
                    <RefreshCw
                      className={`h-2.5 w-2.5 ${checkSlaReassignMutation.isPending ? 'animate-spin' : ''}`}
                    />
                    Rotar SLA
                  </button>
                )}
            </div>

            {listData?.business_hours_status?.enabled &&
              !listData.business_hours_status.is_open && (
                <div className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-300 flex items-center gap-1.5">
                  <Moon className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    Fuera de horario ({listData.business_hours_status.local_time})
                    {listData.sla_config?.off_hours_auto_reply_enabled
                      ? ' · Auto-respuesta ON'
                      : ''}
                  </span>
                </div>
              )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
            {listLoading ? (
              <p className="p-6 text-center text-xs text-slate-500">
                Cargando chats...
              </p>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                <InboxIcon className="h-6 w-6 mx-auto mb-2 opacity-50" />
                Sin conversaciones en esta vista.
              </div>
            ) : (
              conversations.map((cv) => {
                const isSelected = cv.id === selectedConvId;
                const chMeta = CHANNEL_META[cv.channel];
                const ChIcon = chMeta.icon;
                return (
                  <button
                    key={cv.id}
                    type="button"
                    onClick={() => handleSelectConversation(cv.id)}
                    className={`w-full p-3 text-left transition-colors flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-indigo-500/15 border-l-2 border-l-indigo-500'
                        : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="h-9 w-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-semibold text-slate-200 shrink-0">
                      {getInitials(cv.contact_name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="text-xs font-semibold text-slate-100 truncate">
                          {cv.contact_name}
                        </p>
                        {cv.unread_count > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500 text-white leading-none shrink-0">
                            {cv.unread_count}
                          </span>
                        )}
                      </div>
                      {cv.company_name && (
                        <p className="text-[10px] text-indigo-300 truncate">
                          {cv.company_name}
                        </p>
                      )}
                      {cv.channel === 'WHATSAPP' &&
                        (() => {
                          const waDisp = getContactWhatsAppDisplay(
                            {
                              phone: cv.contact_phone,
                              whatsapp_username: cv.contact_whatsapp_username,
                              whatsapp_bsuid: cv.contact_whatsapp_bsuid,
                            },
                            currency
                          );
                          return waDisp.canOpenWhatsApp ? (
                            <p className="text-[10px] text-emerald-400 truncate tabular-nums">
                              {waDisp.label}
                            </p>
                          ) : null;
                        })()}
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {cv.last_message_preview || 'Sin mensajes'}
                      </p>
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-slate-500">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${chMeta.badge}`}
                          >
                            <ChIcon className="h-2.5 w-2.5" />
                            {chMeta.label}
                          </span>
                          {cv.sla_state &&
                            cv.sla_state !== 'none' &&
                            cv.waiting_minutes != null && (
                              <span
                                title={
                                  cv.sla_state === 'breach'
                                    ? 'SLA vencido: sin respuesta del equipo'
                                    : cv.sla_state === 'warning'
                                      ? 'Alerta SLA: responder pronto'
                                      : 'Esperando respuesta'
                                }
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border font-semibold tabular-nums ${
                                  cv.sla_state === 'breach'
                                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                    : cv.sla_state === 'warning'
                                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                      : 'bg-slate-900 border-slate-700 text-slate-300'
                                }`}
                              >
                                {cv.sla_state === 'breach' ? (
                                  <Flame className="h-2.5 w-2.5" />
                                ) : (
                                  <Clock className="h-2.5 w-2.5" />
                                )}
                                {cv.waiting_minutes < 60
                                  ? `${cv.waiting_minutes}m`
                                  : `${Math.floor(cv.waiting_minutes / 60)}h`}
                              </span>
                            )}
                        </div>
                        <span className="truncate">
                          {formatDateTime(cv.last_message_at)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
            {listData?.has_more && (
              <div className="p-2.5 text-center">
                <button
                  type="button"
                  onClick={() => setListLimit((prev) => Math.min(prev + 50, 100))}
                  className="w-full py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-medium text-indigo-300 transition-colors"
                >
                  Cargar más conversaciones
                </button>
              </div>
            )}
          </div>
        </div>

        {/* COLUMNA 2: Hilo de conversación + Compositor (en móvil < lg ocupa pantalla completa nativa 100dvh) */}
        <div
          className={`${
            mobilePane === 'chat'
              ? 'fixed inset-0 z-40 flex bg-slate-950 rounded-none border-0'
              : 'hidden'
          } ${showLgCrm ? 'lg:hidden' : 'lg:flex'} xl:flex lg:static lg:z-auto lg:col-span-8 xl:col-span-6 flex-col min-h-0 lg:rounded-2xl lg:border lg:border-slate-800 lg:bg-slate-900/70 overflow-hidden`}
        >
          {!selectedConvId ? (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-500 p-6 text-center">
              <InboxIcon className="h-10 w-10 mb-3 opacity-40" />
              <p className="text-sm font-medium text-slate-300">
                Selecciona una conversación
              </p>
              <p className="text-xs text-slate-500 mt-1">
                O inicia un nuevo chat con cualquier contacto desde el botón superior.
              </p>
            </div>
          ) : detailLoading || !detail || !activeConv ? (
            <div className="flex-1 flex flex-col">
              <div className="lg:hidden h-14 px-2.5 border-b border-slate-800 flex items-center gap-2 bg-slate-900/95 shrink-0">
                <button
                  type="button"
                  onClick={() => setMobilePane('list')}
                  aria-label="Volver a chats"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-full text-slate-200 hover:bg-slate-800"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <span className="text-sm font-semibold text-slate-200">
                  Cargando conversación...
                </span>
              </div>
              <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
                Cargando hilo de mensajes...
              </div>
            </div>
          ) : (
            <>
              {/* Header hilo: 1 sola fila compacta tipo app móvil (56px) + controles completos en escritorio */}
              <div className="relative h-14 lg:h-auto px-2 sm:px-4 lg:py-3 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/95 lg:bg-slate-950/50 shrink-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileActionsOpen(false);
                      setMobileHeaderMenuOpen(false);
                      setMobilePane('list');
                    }}
                    aria-label="Volver a lista de chats"
                    className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-full text-slate-200 hover:bg-slate-800 active:scale-95 transition-transform shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>

                  {/* Avatar + Nombre (en móvil tocar abre Info CRM como en WhatsApp) */}
                  <button
                    type="button"
                    onClick={() => {
                      if (window.innerWidth < 1024) {
                        setMobileHeaderMenuOpen(false);
                        setMobileActionsOpen(false);
                        setMobilePane('crm');
                      }
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left lg:cursor-default"
                  >
                    <div className="relative h-9 w-9 rounded-full bg-indigo-600/20 border border-indigo-500/35 text-indigo-300 text-xs font-bold flex items-center justify-center shrink-0 lg:hidden">
                      {getInitials(
                        `${detail.crm_context.contact.first_name} ${detail.crm_context.contact.last_name}`
                      )}
                      {activeChannelMeta && (
                        <span
                          className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center"
                          title={activeChannelMeta.label}
                        >
                          <activeChannelMeta.icon className="h-2.5 w-2.5 text-emerald-400" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-sm font-semibold text-slate-100 truncate">
                          {detail.crm_context.contact.first_name}{' '}
                          {detail.crm_context.contact.last_name}
                        </h2>
                        {activeChannelMeta && (
                          <span
                            className={`hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${activeChannelMeta.badge}`}
                          >
                            <activeChannelMeta.icon className="h-3 w-3" />
                            {activeChannelMeta.label}
                          </span>
                        )}
                        <span className="hidden lg:inline-flex px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-400 border border-slate-700 shrink-0">
                          {detail.channel_status.status === 'connected'
                            ? 'En vivo'
                            : 'Modo Sandbox'}
                        </span>
                      </div>

                      {/* Subtítulo compacto móvil (identificador WhatsApp / canal + ventana 24h) */}
                      <p className="lg:hidden text-[11px] text-slate-400 truncate leading-tight mt-0.5">
                        {(() => {
                          const waDisp =
                            activeConv.channel === 'WHATSAPP'
                              ? getContactWhatsAppDisplay(
                                  detail.crm_context.contact,
                                  currency
                                )
                              : null;
                          const head =
                            waDisp && waDisp.canOpenWhatsApp
                              ? waDisp.label
                              : activeChannelMeta?.label;
                          const tail =
                            activeConv.status === 'resolved'
                              ? ' · Resuelta'
                              : activeConv.channel === 'WHATSAPP' &&
                                  detail.whatsapp_window?.is_open
                                ? ` · 24h (${formatWindowRemaining(detail.whatsapp_window.remaining_minutes)})`
                                : activeConv.channel === 'WHATSAPP' &&
                                    detail.whatsapp_window?.requires_template
                                  ? ' · Requiere plantilla Meta'
                                  : detail.channel_status.status === 'connected'
                                    ? ' · En vivo'
                                    : ' · Sandbox';
                          return `${head ?? ''}${tail}`;
                        })()}
                      </p>

                      {activeConv.channel === 'WHATSAPP' &&
                        (() => {
                          const waDisp = getContactWhatsAppDisplay(
                            detail.crm_context.contact,
                            currency
                          );
                          if (!waDisp.canOpenWhatsApp) return null;
                          return (
                            <p
                              title={waDisp.title}
                              className="hidden lg:block text-[11px] text-emerald-400 truncate mt-0.5 tabular-nums"
                            >
                              {waDisp.label}
                              {waDisp.secondary ? ` · ${waDisp.secondary}` : ''}
                            </p>
                          );
                        })()}

                      {activeConv.subject && (
                        <p className="hidden lg:block text-[11px] text-slate-400 truncate mt-0.5">
                          Asunto: {activeConv.subject}
                        </p>
                      )}
                    </div>
                  </button>
                </div>

                {/* Acciones rápidas móviles (iconos limpios 36×36px estilo app nativa) */}
                <div className="flex lg:hidden items-center gap-0.5 shrink-0">
                  {(aiPresellerData?.config.enabled ||
                    Number(activeConv.ai_preseller_turns_used ?? 0) > 0) && (
                    <button
                      type="button"
                      disabled={toggleAiPresellerMutation.isPending}
                      onClick={() =>
                        toggleAiPresellerMutation.mutate(
                          Number(activeConv.ai_preseller_paused ?? 0) !== 1
                        )
                      }
                      aria-label={
                        Number(activeConv.ai_preseller_paused ?? 0) === 1
                          ? 'Reactivar Pre-vendedor IA'
                          : 'Pausar Pre-vendedor IA'
                      }
                      title={
                        Number(activeConv.ai_preseller_paused ?? 0) === 1
                          ? 'Pre-vendedor IA pausado · Toca para reactivar'
                          : 'Pre-vendedor IA activo · Toca para pausar'
                      }
                      className={`h-9 w-9 inline-flex items-center justify-center rounded-full transition-colors ${
                        Number(activeConv.ai_preseller_paused ?? 0) === 1
                          ? 'text-slate-400 hover:bg-slate-800/80'
                          : 'text-indigo-400 bg-indigo-500/15 hover:bg-indigo-500/25'
                      }`}
                    >
                      <Bot className="h-[18px] w-[18px]" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      patchConvMutation.mutate({
                        status:
                          activeConv.status === 'resolved' ? 'open' : 'resolved',
                      })
                    }
                    aria-label={
                      activeConv.status === 'resolved'
                        ? 'Reabrir conversación'
                        : 'Resolver conversación'
                    }
                    title={
                      activeConv.status === 'resolved'
                        ? 'Reabrir conversación'
                        : 'Resolver conversación'
                    }
                    className={`h-9 w-9 inline-flex items-center justify-center rounded-full transition-colors ${
                      activeConv.status === 'resolved'
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-emerald-400 hover:bg-emerald-500/15'
                    }`}
                  >
                    {activeConv.status === 'resolved' ? (
                      <RotateCcw className="h-4 w-4" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMobileHeaderMenuOpen(false);
                      setMobileActionsOpen(false);
                      setMobilePane('crm');
                    }}
                    aria-label="Ver ficha CRM del contacto"
                    title="Ver ficha CRM del contacto"
                    className="h-9 w-9 inline-flex items-center justify-center rounded-full text-sky-400 hover:bg-sky-500/15"
                  >
                    <UserRound className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setMobileHeaderMenuOpen((prev) => !prev)
                    }
                    aria-label="Más opciones del chat"
                    aria-expanded={mobileHeaderMenuOpen}
                    className="h-9 w-9 inline-flex items-center justify-center rounded-full text-slate-300 hover:bg-slate-800"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                </div>

                {/* Menú desplegable móvil (⋮) para asignar asesor / estado sin ocupar espacio permanente */}
                {mobileHeaderMenuOpen && (
                  <div className="lg:hidden absolute top-full right-2.5 mt-1.5 w-64 rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl p-3 space-y-2.5 z-30">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                        Asesor asignado
                      </label>
                      <select
                        value={activeConv.assigned_to_user_id ?? ''}
                        onChange={(e) => {
                          patchConvMutation.mutate({
                            assigned_to_user_id: e.target.value || null,
                          });
                          setMobileHeaderMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                      >
                        <option value="">Sin asignar</option>
                        {(teamData?.members ?? []).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        patchConvMutation.mutate({
                          status:
                            activeConv.status === 'resolved' ? 'open' : 'resolved',
                        });
                        setMobileHeaderMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200"
                    >
                      {activeConv.status === 'resolved' ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reabrir conversación
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          Marcar como resuelta
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Controles de escritorio (lg+) */}
                <div className="hidden lg:flex items-center gap-2 shrink-0">
                  <select
                    value={activeConv.assigned_to_user_id ?? ''}
                    onChange={(e) =>
                      patchConvMutation.mutate({
                        assigned_to_user_id: e.target.value || null,
                      })
                    }
                    className="min-w-0 max-w-[160px] px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                    title="Asignar asesor"
                  >
                    <option value="">Sin asignar</option>
                    {(teamData?.members ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowLgCrm(true)}
                    className="hidden lg:inline-flex xl:hidden items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-sky-300"
                  >
                    <UserRound className="h-3.5 w-3.5" />
                    Info CRM
                  </button>

                  {(aiPresellerData?.config.enabled ||
                    Number(activeConv.ai_preseller_turns_used ?? 0) > 0) && (
                    <button
                      type="button"
                      disabled={toggleAiPresellerMutation.isPending}
                      onClick={() =>
                        toggleAiPresellerMutation.mutate(
                          Number(activeConv.ai_preseller_paused ?? 0) !== 1
                        )
                      }
                      title={
                        Number(activeConv.ai_preseller_paused ?? 0) === 1
                          ? 'Pre-vendedor IA pausado (humano a cargo). Clic para reactivar.'
                          : 'Pre-vendedor IA activo en este chat. Clic para pausar.'
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                        Number(activeConv.ai_preseller_paused ?? 0) === 1
                          ? 'bg-slate-800/90 text-slate-300 border-slate-700 hover:bg-slate-700'
                          : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35 hover:bg-indigo-500/25'
                      }`}
                    >
                      <Bot className="h-3.5 w-3.5" />
                      {Number(activeConv.ai_preseller_paused ?? 0) === 1
                        ? 'IA Pausada'
                        : `IA Activa${
                            Number(activeConv.ai_preseller_turns_used ?? 0) > 0
                              ? ` (${activeConv.ai_preseller_turns_used})`
                              : ''
                          }`}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      patchConvMutation.mutate({
                        status:
                          activeConv.status === 'resolved' ? 'open' : 'resolved',
                      })
                    }
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                      activeConv.status === 'resolved'
                        ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                    }`}
                  >
                    {activeConv.status === 'resolved' ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reabrir
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Resolver
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Mensajes (ocupa ~80% de la pantalla en celular) */}
              <div
                onClick={() => {
                  if (mobileActionsOpen) setMobileActionsOpen(false);
                  if (mobileHeaderMenuOpen) setMobileHeaderMenuOpen(false);
                }}
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 sm:p-4 space-y-2.5 sm:space-y-3 bg-slate-950/35"
              >
                {detail.has_more_messages && (
                  <div className="text-center pb-2">
                    <button
                      type="button"
                      onClick={() => setMsgLimit((prev) => Math.min(prev + 80, 200))}
                      className="px-3 py-1 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 transition-colors"
                    >
                      Cargar mensajes anteriores
                    </button>
                  </div>
                )}
                {detail.messages.map((m) => {
                  if (m.direction === 'internal_note') {
                    return (
                      <div
                        key={m.id}
                        className="mx-auto max-w-[85%] p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] text-amber-400/90 mb-1">
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <Lock className="h-3 w-3" />
                            Nota interna · {m.sender_user_name || 'Equipo'}
                          </span>
                          <span>{formatDateTime(m.created_at)}</span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">
                          {m.body}
                        </p>
                      </div>
                    );
                  }

                  const isOutbound = m.direction === 'outbound';
                  const trimmedBody = (m.body || '').trim();
                  const isAutoAttachmentLabel =
                    Boolean(m.attachment) &&
                    (trimmedBody === '' ||
                      trimmedBody === '[Sticker]' ||
                      trimmedBody === '[Imagen recibida]' ||
                      trimmedBody === '[Video recibido]' ||
                      trimmedBody === '[Nota de voz]' ||
                      trimmedBody === '[Audio recibido]' ||
                      trimmedBody === '[Documento recibido]' ||
                      trimmedBody.startsWith('[Adjunto: ') ||
                      trimmedBody.startsWith('[Documento: '));
                  const displayBody = isAutoAttachmentLabel ? '' : trimmedBody;
                  const isSticker =
                    Boolean(m.attachment) &&
                    m.attachment?.content_type === 'image/webp' &&
                    displayBody === '';
                  const msgMeta = parseMessageMetadata(m.metadata_json);
                  const reactionGroups = msgMeta.reactions.reduce<
                    Array<{ emoji: string; count: number }>
                  >((acc, r) => {
                    const hit = acc.find((g) => g.emoji === r.emoji);
                    if (hit) hit.count++;
                    else acc.push({ emoji: r.emoji, count: 1 });
                    return acc;
                  }, []);
                  const replySnippet =
                    displayBody ||
                    (m.attachment?.content_type.startsWith('audio/')
                      ? 'Nota de voz'
                      : m.attachment?.content_type.startsWith('image/')
                        ? 'Imagen'
                        : m.attachment?.filename || m.body || 'Mensaje');

                  return (
                    <div
                      key={m.id}
                      className={`group flex flex-col relative ${
                        isOutbound ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={
                          isSticker
                            ? 'max-w-[82%] p-1 text-xs'
                            : `max-w-[82%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed shadow-sm ${
                                isOutbound
                                  ? 'bg-indigo-600 text-white rounded-br-sm'
                                  : 'bg-slate-800/90 text-slate-100 border border-slate-700/80 rounded-bl-sm'
                              }`
                        }
                      >
                        {msgMeta.ai_preseller && (
                          <div className="mb-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/20 text-[10px] font-semibold text-indigo-100">
                            <Bot className="h-3 w-3" />
                            Pre-vendedor IA
                            {msgMeta.ai_turn ? ` · Turno ${msgMeta.ai_turn}` : ''}
                          </div>
                        )}
                        {msgMeta.reply_to && (
                          <div
                            className={`mb-2 px-2.5 py-1.5 rounded-xl border-l-2 text-[11px] ${
                              isOutbound
                                ? 'bg-black/20 border-white/60 text-indigo-100'
                                : 'bg-slate-950/60 border-indigo-400 text-slate-300'
                            }`}
                          >
                            <p className="text-[10px] font-semibold opacity-80">
                              {msgMeta.reply_to.sender_type === 'agent'
                                ? msgMeta.reply_to.sender_name || 'Asesor'
                                : detail.crm_context.contact.first_name}
                            </p>
                            <p className="line-clamp-2 opacity-90">
                              {msgMeta.reply_to.body}
                            </p>
                          </div>
                        )}
                        {m.subject && activeConv.channel === 'EMAIL' && (
                          <p className="text-[10px] font-semibold opacity-80 mb-1 pb-1 border-b border-white/15">
                            {m.subject}
                          </p>
                        )}
                        {m.attachment && (
                          <div className={displayBody ? 'mb-2' : ''}>
                            {isSticker ? (
                              <a
                                href={m.attachment.signed_url}
                                target="_blank"
                                rel="noreferrer"
                                className="block"
                              >
                                <img
                                  src={m.attachment.signed_url}
                                  alt="Sticker"
                                  className="h-32 w-32 object-contain drop-shadow-sm"
                                />
                              </a>
                            ) : m.attachment.content_type.startsWith('image/') ? (
                              <a
                                href={m.attachment.signed_url}
                                target="_blank"
                                rel="noreferrer"
                                className="block overflow-hidden rounded-xl border border-white/15 bg-black/20"
                              >
                                <img
                                  src={m.attachment.signed_url}
                                  alt={m.attachment.filename}
                                  className="max-h-60 w-auto object-contain"
                                />
                              </a>
                            ) : m.attachment.content_type.startsWith('video/') ? (
                              <video
                                controls
                                playsInline
                                preload="metadata"
                                src={m.attachment.signed_url}
                                className="max-h-60 max-w-full rounded-xl bg-black"
                              />
                            ) : m.attachment.content_type.startsWith('audio/') ? (
                              <VoiceNotePlayer
                                src={m.attachment.signed_url}
                                variant={isOutbound ? 'outbound' : 'inbound'}
                              />
                            ) : (
                              <a
                                href={`${m.attachment.signed_url}${m.attachment.signed_url.includes('?') ? '&' : '?'}download=1`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-2 px-2.5 py-2 rounded-xl bg-black/25 hover:bg-black/35 border border-white/15 text-[11px] font-medium"
                              >
                                <FileText className="h-4 w-4 shrink-0" />
                                <span className="truncate max-w-[200px]">
                                  {m.attachment.filename}
                                </span>
                              </a>
                            )}
                          </div>
                        )}
                        {displayBody && (
                          <p className="whitespace-pre-wrap">{displayBody}</p>
                        )}
                        {m.delivery_status === 'failed' && m.error_message && (
                          <p
                            className={`mt-2 text-[10px] leading-snug px-2.5 py-1.5 rounded-lg border ${
                              isOutbound
                                ? 'bg-black/30 border-rose-300/45 text-white'
                                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            <span className="font-semibold">Error de envío:</span>{' '}
                            {m.error_message}
                          </p>
                        )}
                      </div>
                      {/* Reacciones agregadas al mensaje */}
                      {reactionGroups.length > 0 && (
                        <div className="-mt-1.5 mb-0.5 flex items-center gap-1 px-1.5 z-10">
                          {reactionGroups.map((g) => (
                            <button
                              key={g.emoji}
                              type="button"
                              onClick={() =>
                                reactMutation.mutate({
                                  messageId: m.id,
                                  emoji: g.emoji,
                                })
                              }
                              title="Clic para reaccionar o quitar tu reacción"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-[11px] shadow-sm hover:border-indigo-500/60"
                            >
                              <span>{g.emoji}</span>
                              {g.count > 1 && (
                                <span className="text-[10px] text-slate-300 font-semibold">
                                  {g.count}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Selector rápido de reacción emoji */}
                      {reactionPickerMsgId === m.id && (
                        <div className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-900 border border-slate-700 shadow-xl z-20">
                          {QUICK_REACTION_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() =>
                                reactMutation.mutate({
                                  messageId: m.id,
                                  emoji: em,
                                })
                              }
                              className="h-7 w-7 rounded-full hover:bg-slate-800 text-sm flex items-center justify-center transition-transform hover:scale-110"
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setReactionPickerMsgId(null)}
                            aria-label="Cerrar selector de reacciones"
                            className="h-6 w-6 rounded-full text-slate-400 hover:text-slate-200 flex items-center justify-center"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      )}

                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 px-1">
                        <span>
                          {isOutbound
                            ? m.sender_user_name || 'Asesor'
                            : detail.crm_context.contact.first_name}
                        </span>
                        <span>·</span>
                        <span>{formatDateTime(m.created_at)}</span>
                        <DeliveryIcon msg={m} />
                        <button
                          type="button"
                          onClick={() => {
                            setComposerMode('outbound');
                            setReplyTarget({
                              id: m.id,
                              body: replySnippet.slice(0, 120),
                              senderLabel: isOutbound
                                ? m.sender_user_name || 'Asesor'
                                : detail.crm_context.contact.first_name,
                            });
                            composerInputRef.current?.focus();
                          }}
                          title="Responder citando este mensaje"
                          aria-label="Responder citando este mensaje"
                          className="ml-1 p-0.5 rounded text-slate-400 hover:text-indigo-400 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        >
                          <Reply className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setReactionPickerMsgId((prev) =>
                              prev === m.id ? null : m.id
                            )
                          }
                          title="Reaccionar con emoji"
                          aria-label="Reaccionar con emoji"
                          className="p-0.5 rounded text-slate-400 hover:text-amber-400 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        >
                          <SmilePlus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Compositor de respuesta: 1 sola fila compacta tipo app nativa en móvil + barra completa en escritorio */}
              <div className="px-2.5 py-2 pb-safe lg:p-3 border-t border-slate-800 bg-slate-900/95 relative shrink-0">
                {showQuickReplies && (
                  <div className="absolute bottom-full left-2.5 right-2.5 lg:left-3 lg:right-3 mb-2 rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl p-2 max-h-56 overflow-y-auto z-30">
                    <div className="flex items-center justify-between px-2 py-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Respuestas rápidas (toca para insertar)
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowQuickReplies(false)}
                        className="p-0.5 text-slate-400 hover:text-slate-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {quickReplies.length === 0 ? (
                      <p className="px-2 py-3 text-xs text-slate-500">
                        Sin plantillas creadas aún. Configúralas en Configuración → Canales.
                      </p>
                    ) : (
                      quickReplies.map((qr) => (
                        <button
                          key={qr.id}
                          type="button"
                          onClick={() => handlePickQuickReply(qr)}
                          className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-slate-800 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-indigo-300">
                              /{qr.shortcut}
                            </span>
                            <span className="text-[11px] text-slate-400 truncate">
                              {qr.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 truncate mt-0.5">
                            {qr.body}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {/* Bandeja flotante '+' en móvil (Adjuntar, Plantilla Meta, Respuestas rápidas, Nota interna) */}
                {mobileActionsOpen && (
                  <div className="lg:hidden absolute bottom-full left-2.5 right-2.5 mb-2 rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl p-2.5 z-30">
                    <div className="grid grid-cols-2 gap-2">
                      <label
                        className={`flex items-center gap-2 p-2.5 rounded-xl bg-slate-950/90 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-100 ${
                          uploadingAttachment
                            ? 'opacity-60 pointer-events-none'
                            : 'cursor-pointer'
                        }`}
                      >
                        <span className="h-7 w-7 rounded-lg bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
                          <Paperclip className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">
                          {uploadingAttachment ? 'Subiendo...' : 'Adjuntar'}
                        </span>
                        <input
                          type="file"
                          accept="image/*,video/mp4,video/3gpp,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,audio/*"
                          disabled={uploadingAttachment}
                          onChange={(e) => {
                            setMobileActionsOpen(false);
                            handleUploadInboxAttachment(e);
                          }}
                          className="hidden"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setMobileActionsOpen(false);
                          setShowQuickReplies((prev) => !prev);
                        }}
                        className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950/90 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-100 text-left"
                      >
                        <span className="h-7 w-7 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                          <Zap className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">Resp. rápidas</span>
                      </button>

                      <button
                        type="button"
                        disabled={suggestReplyMutation.isPending}
                        onClick={() => {
                          setMobileActionsOpen(false);
                          suggestReplyMutation.mutate(aiTone);
                        }}
                        className="flex items-center gap-2 p-2.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-xs font-medium text-indigo-200 text-left disabled:opacity-60"
                      >
                        <span className="h-7 w-7 rounded-lg bg-indigo-500/25 text-indigo-300 flex items-center justify-center shrink-0">
                          <Wand2 className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">
                          {suggestReplyMutation.isPending
                            ? 'Pensando IA...'
                            : 'Sugerir con IA'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMobileActionsOpen(false);
                          const firstDeal = detail.crm_context.deals[0];
                          setConfirmDealId(
                            detail.conversation.deal_id ?? firstDeal?.id ?? ''
                          );
                          setConfirmSummaryInput(
                            firstDeal?.title ||
                              detail.crm_context.contact.interest ||
                              ''
                          );
                          setConfirmAmountInput(
                            firstDeal?.amount_cents
                              ? (firstDeal.amount_cents / 100).toFixed(2)
                              : ''
                          );
                          setConfirmSendToChat(
                            !detail.whatsapp_window?.requires_template
                          );
                          setLastCreatedConfirmUrl(null);
                          setConfirmModalOpen(true);
                        }}
                        className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-medium text-emerald-200 text-left"
                      >
                        <span className="h-7 w-7 rounded-lg bg-emerald-500/25 text-emerald-300 flex items-center justify-center shrink-0">
                          <ClipboardCheck className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">Confirmar envío</span>
                      </button>

                      {activeConv.channel === 'WHATSAPP' && (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileActionsOpen(false);
                            openTemplateModal();
                          }}
                          className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950/90 hover:bg-slate-800 border border-emerald-500/30 text-xs font-medium text-emerald-300 text-left"
                        >
                          <span className="h-7 w-7 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                            <FileText className="h-3.5 w-3.5" />
                          </span>
                          <span className="truncate">Plantilla Meta</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setComposerMode((prev) =>
                            prev === 'internal_note' ? 'outbound' : 'internal_note'
                          );
                          setMobileActionsOpen(false);
                        }}
                        className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs font-medium text-left ${
                          composerMode === 'internal_note'
                            ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                            : 'bg-slate-950/90 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        <span
                          className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 ${
                            composerMode === 'internal_note'
                              ? 'bg-indigo-500/20 text-indigo-300'
                              : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          <Lock className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">
                          {composerMode === 'internal_note'
                            ? 'Modo Responder'
                            : 'Nota interna'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Barra de herramientas completa en escritorio (lg+) */}
                <div className="hidden lg:flex items-center justify-between gap-2 mb-2 flex-wrap">
                  <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5">
                    <button
                      type="button"
                      onClick={() => setComposerMode('outbound')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        composerMode === 'outbound'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Responder al lead
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('internal_note')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        composerMode === 'internal_note'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Lock className="h-3 w-3" />
                      Nota interna
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <label
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 border border-slate-700 ${
                        uploadingAttachment
                          ? 'opacity-60 pointer-events-none'
                          : 'cursor-pointer'
                      }`}
                      title="Adjuntar imagen, PDF o documento"
                    >
                      <Paperclip className="h-3 w-3 text-sky-400" />
                      {uploadingAttachment ? 'Subiendo...' : 'Adjuntar'}
                      <input
                        type="file"
                        accept="image/*,video/mp4,video/3gpp,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,audio/*"
                        disabled={uploadingAttachment}
                        onChange={handleUploadInboxAttachment}
                        className="hidden"
                      />
                    </label>
                    {activeConv.channel === 'WHATSAPP' && (
                      <button
                        type="button"
                        onClick={openTemplateModal}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] text-emerald-300 border border-emerald-500/30 font-medium"
                      >
                        <FileText className="h-3 w-3" />
                        Plantilla Meta
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowQuickReplies((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 border border-slate-700"
                    >
                      <Zap className="h-3 w-3 text-amber-400" />
                      Respuestas rápidas
                    </button>
                    <button
                      type="button"
                      disabled={
                        suggestReplyMutation.isPending ||
                        Boolean(detail.whatsapp_window?.requires_template)
                      }
                      onClick={() => setShowAiToneBar((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-[11px] text-indigo-300 border border-indigo-500/35 font-semibold disabled:opacity-50"
                      title="Generar respuesta comercial con IA usando stock y ofertas reales"
                    >
                      <Wand2 className="h-3 w-3" />
                      {suggestReplyMutation.isPending
                        ? 'Redactando IA...'
                        : 'Sugerir IA'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const firstDeal = detail.crm_context.deals[0];
                        setConfirmDealId(
                          detail.conversation.deal_id ?? firstDeal?.id ?? ''
                        );
                        setConfirmSummaryInput(
                          firstDeal?.title ||
                            detail.crm_context.contact.interest ||
                            ''
                        );
                        setConfirmAmountInput(
                          firstDeal?.amount_cents
                            ? (firstDeal.amount_cents / 100).toFixed(2)
                            : ''
                        );
                        setConfirmSendToChat(
                          !detail.whatsapp_window?.requires_template
                        );
                        setLastCreatedConfirmUrl(null);
                        setConfirmModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] text-emerald-300 border border-emerald-500/35 font-semibold"
                      title="Enviar enlace /confirm/:token para que el cliente confirme DNI, dirección/agencia y suba su voucher"
                    >
                      <ClipboardCheck className="h-3 w-3" />
                      Confirmar envío
                    </button>
                    {detail.channel_status.status !== 'connected' && (
                      <button
                        type="button"
                        onClick={() => setSimModalOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 text-[11px] text-slate-400 hover:text-slate-200 border border-slate-800"
                        title="Simular mensaje entrante del lead en modo Sandbox"
                      >
                        <Sparkles className="h-3 w-3 text-indigo-400" />
                        Simular lead
                      </button>
                    )}
                  </div>
                </div>

                {/* Selector rápido de tono para Sugerencia IA (1 clic) */}
                {showAiToneBar && (
                  <div className="mb-2 p-2 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-between gap-2 flex-wrap text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-indigo-200 font-semibold">
                      <Wand2 className="h-3.5 w-3.5 text-indigo-400" />
                      Estilo de respuesta IA (con stock y precios reales):
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(
                        [
                          { id: 'friendly', label: 'Amable' },
                          { id: 'closing', label: 'Cerrar pedido' },
                          { id: 'followup', label: 'Seguimiento' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={suggestReplyMutation.isPending}
                          onClick={() => {
                            setAiTone(opt.id);
                            suggestReplyMutation.mutate(opt.id);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition-colors disabled:opacity-50"
                        >
                          {opt.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setShowAiToneBar(false)}
                        aria-label="Cerrar selector de tono IA"
                        className="p-1 text-indigo-300 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Aviso compacto móvil solo cuando está en modo Nota Interna */}
                {composerMode === 'internal_note' && (
                  <div className="lg:hidden mb-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-between gap-2 text-[11px] text-amber-200">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Lock className="h-3 w-3" />
                      Nota interna (solo equipo)
                    </span>
                    <button
                      type="button"
                      onClick={() => setComposerMode('outbound')}
                      className="text-[10px] font-semibold underline text-amber-100"
                    >
                      Responder al lead
                    </button>
                  </div>
                )}

                {/* Indicador oficial de Ventana de 24 horas de Meta WhatsApp (en móvil solo muestra banner si está CERRADA) */}
                {activeConv.channel === 'WHATSAPP' &&
                  detail.whatsapp_window &&
                  composerMode === 'outbound' && (
                    <div
                      className={`${
                        detail.whatsapp_window.requires_template
                          ? 'flex'
                          : 'hidden lg:flex'
                      } mb-2 px-3 py-1.5 lg:py-2 rounded-xl border text-[11px] items-center justify-between gap-2 flex-wrap ${
                        detail.whatsapp_window.requires_template
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                          : detail.whatsapp_window.is_open
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                            : 'bg-slate-950/70 border-slate-800 text-slate-400'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        {detail.whatsapp_window.requires_template
                          ? 'Ventana 24 h cerrada · envía una plantilla Meta.'
                          : detail.whatsapp_window.is_open
                            ? `Ventana de 24 h abierta · quedan ${formatWindowRemaining(
                                detail.whatsapp_window.remaining_minutes
                              )}`
                            : 'Sin mensaje entrante en 24 h (en vivo requerirá plantilla Meta; activo en Sandbox).'}
                      </span>
                      {detail.whatsapp_window.requires_template && (
                        <button
                          type="button"
                          onClick={openTemplateModal}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-semibold border border-amber-400/40 shrink-0"
                        >
                          Plantilla Meta
                        </button>
                      )}
                    </div>
                  )}

                {sendError && (
                  <p
                    role="alert"
                    className="mb-1.5 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5"
                  >
                    {sendError}
                  </p>
                )}

                {replyTarget && composerMode === 'outbound' && (
                  <div className="mb-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 border-l-2 border-l-indigo-400 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold text-indigo-300">
                        Respondiendo a {replyTarget.senderLabel}
                      </p>
                      <p className="text-slate-300 truncate">
                        {replyTarget.body}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTarget(null)}
                      aria-label="Cancelar respuesta citada"
                      className="p-0.5 rounded hover:bg-indigo-500/20 text-indigo-300 shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {pendingAttachment && (
                  <div className="mb-1.5 px-3 py-1.5 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-between gap-2 text-[11px] text-sky-200">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      <span className="truncate font-medium">
                        {pendingAttachment.filename}
                      </span>
                      <span className="text-sky-300/70 shrink-0">
                        ({(pendingAttachment.size_bytes / 1024).toFixed(1)} KB)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingAttachment(null)}
                      aria-label="Quitar adjunto"
                      className="p-0.5 rounded hover:bg-sky-500/20 text-sky-300 shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {activeConv.channel === 'EMAIL' &&
                  composerMode === 'outbound' && (
                    <input
                      value={draftSubject}
                      onChange={(e) => setDraftSubject(e.target.value)}
                      placeholder="Asunto del correo..."
                      className="w-full mb-1.5 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
                    />
                  )}

                {voiceState === 'recording' ? (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-rose-500/10 border border-rose-500/35">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={handleDiscardVoiceRecording}
                        aria-label="Eliminar nota de voz"
                        title="Eliminar grabación"
                        className="h-8 w-8 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-rose-400 inline-flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>

                      <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                      <span className="text-xs font-bold tabular-nums text-rose-400 shrink-0">
                        {formatVoiceDuration(voiceSeconds)}
                      </span>

                      {/* Forma de onda en vivo mientras hablas */}
                      <div
                        aria-hidden="true"
                        className="flex-1 h-7 flex items-center gap-[2.5px] overflow-hidden px-1"
                      >
                        {(voiceLiveBars.length > 0
                          ? voiceLiveBars
                          : Array.from({ length: 16 }, () => 0.18)
                        ).map((lvl, idx) => (
                          <span
                            key={idx}
                            style={{
                              height: `${Math.round(Math.max(0.18, Math.min(1, lvl)) * 100)}%`,
                            }}
                            className="flex-1 max-w-[4px] rounded-full bg-rose-400/85 transition-all duration-100"
                          />
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handlePauseVoiceRecording}
                        aria-label="Pausar grabación para escuchar"
                        title="Pausar y escuchar antes de enviar"
                        className="h-9 px-2.5 sm:px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-rose-500/40 text-xs font-semibold text-rose-300 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Pause className="h-3.5 w-3.5 fill-current" />
                        <span className="hidden sm:inline">Pausar</span>
                      </button>
                      <button
                        type="button"
                        disabled={sendingVoice}
                        onClick={handleSendVoiceRecording}
                        aria-label="Enviar nota de voz"
                        title="Enviar nota de voz ahora"
                        className="h-9 w-9 sm:w-auto sm:px-3.5 rounded-full sm:rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Enviar</span>
                      </button>
                    </div>
                  </div>
                ) : voiceState === 'paused' ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-950/90 border border-emerald-500/35">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={handleDiscardVoiceRecording}
                        aria-label="Descartar nota de voz"
                        title="Eliminar audio"
                        className="h-8 w-8 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-700 text-rose-400 inline-flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>

                      {voicePreviewUrl ? (
                        <div className="flex-1 min-w-0">
                          <VoiceNotePlayer
                            src={voicePreviewUrl}
                            variant="preview"
                            waveform={voicePreviewWaveform}
                            initialDurationSec={voicePreviewDuration}
                            compact
                          />
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          Preparando vista previa ({formatVoiceDuration(voiceSeconds)})...
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-1.5 shrink-0">
                      {voiceFormatRef.current?.supportsMultiSegment && (
                        <button
                          type="button"
                          disabled={sendingVoice}
                          onClick={handleResumeVoiceRecording}
                          aria-label="Seguir grabando nota de voz"
                          title="Seguir grabando desde donde pausaste"
                          className="h-9 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-semibold text-rose-300 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Mic className="h-3.5 w-3.5" />
                          Seguir grabando
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={sendingVoice || !voicePreviewUrl}
                        onClick={handleSendVoiceRecording}
                        aria-label="Enviar nota de voz"
                        className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {sendingVoice ? 'Enviando...' : 'Enviar'}
                      </button>
                    </div>
                  </div>
                ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!draftBody.trim() && !pendingAttachment) return;
                    if (
                      composerMode === 'outbound' &&
                      detail.whatsapp_window?.requires_template
                    ) {
                      openTemplateModal();
                      return;
                    }
                    sendMutation.mutate();
                  }}
                  className="flex items-end gap-1.5 lg:gap-2"
                >
                  {/* Botón '+' nativo móvil para adjuntar / plantillas / respuestas rápidas / nota */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowQuickReplies(false);
                      setMobileActionsOpen((prev) => !prev);
                    }}
                    aria-label="Más acciones de mensaje"
                    aria-expanded={mobileActionsOpen}
                    className={`lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-full border shrink-0 transition-all active:scale-95 ${
                      mobileActionsOpen
                        ? 'bg-indigo-600 border-indigo-500 text-white rotate-45'
                        : 'bg-slate-950 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Plus className="h-4 w-4" />
                  </button>

                  <textarea
                    ref={composerInputRef}
                    rows={1}
                    disabled={
                      sendingVoice ||
                      (composerMode === 'outbound' &&
                        Boolean(detail.whatsapp_window?.requires_template))
                    }
                    value={draftBody}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftBody(val);
                      if (sendError) setSendError(null);
                      if (val === '/') setShowQuickReplies(true);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (
                          (draftBody.trim() || pendingAttachment) &&
                          !(
                            composerMode === 'outbound' &&
                            detail.whatsapp_window?.requires_template
                          )
                        ) {
                          sendMutation.mutate();
                        }
                      }
                    }}
                    placeholder={
                      sendingVoice
                        ? 'Enviando nota de voz...'
                        : composerMode === 'internal_note'
                          ? 'Nota interna para tu equipo...'
                          : detail.whatsapp_window?.requires_template
                            ? 'Usa Plantilla Meta...'
                            : pendingAttachment
                              ? 'Comentario opcional...'
                              : 'Escribe un mensaje...'
                    }
                    className={`min-w-0 flex-1 min-h-[40px] max-h-28 px-3.5 py-2 rounded-2xl lg:rounded-xl border text-sm lg:text-xs leading-snug resize-none focus:outline-none disabled:opacity-60 ${
                      composerMode === 'internal_note'
                        ? 'bg-amber-500/5 border-amber-500/30 text-amber-100 placeholder:text-amber-200/40 focus:border-amber-400'
                        : 'bg-slate-950 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-indigo-500'
                    }`}
                  />

                  {/* Botón Micrófono nativo (visible cuando no hay texto ni adjunto pendiente) */}
                  {composerMode === 'outbound' &&
                    !draftBody.trim() &&
                    !pendingAttachment &&
                    !detail.whatsapp_window?.requires_template && (
                      <button
                        type="button"
                        disabled={sendingVoice}
                        onClick={handleStartVoiceRecording}
                        aria-label="Grabar nota de voz"
                        title="Grabar y enviar nota de voz"
                        className="h-10 w-10 lg:h-9 lg:w-9 rounded-full lg:rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center justify-center shrink-0 disabled:opacity-50 active:scale-95 transition-all"
                      >
                        <Mic className="h-4 w-4" />
                      </button>
                    )}

                  {(draftBody.trim() ||
                    pendingAttachment ||
                    composerMode === 'internal_note' ||
                    detail.whatsapp_window?.requires_template) && (
                    <button
                      type="submit"
                      aria-label="Enviar mensaje"
                      disabled={
                        sendMutation.isPending ||
                        (!draftBody.trim() && !pendingAttachment) ||
                        (composerMode === 'outbound' &&
                          Boolean(detail.whatsapp_window?.requires_template))
                      }
                      className={`h-10 w-10 lg:h-auto lg:w-auto lg:px-4 lg:py-2.5 rounded-full lg:rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45 active:scale-95 transition-all ${
                        composerMode === 'internal_note'
                          ? 'bg-amber-600 hover:bg-amber-500'
                          : 'bg-indigo-600 hover:bg-indigo-500'
                      }`}
                    >
                      <Send className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                      <span className="hidden lg:inline">Enviar</span>
                    </button>
                  )}
                </form>
                )}
              </div>
            </>
          )}
        </div>

        {/* COLUMNA 3: Panel lateral Contexto CRM en vivo (pantalla completa con barra atrás en móvil < lg) */}
        <div
          className={`${
            mobilePane === 'crm'
              ? 'fixed inset-0 z-40 flex bg-slate-950 rounded-none border-0'
              : 'hidden'
          } ${showLgCrm ? 'lg:flex lg:col-span-8' : 'lg:hidden'} xl:flex lg:static lg:z-auto xl:col-span-3 flex-col min-h-0 lg:rounded-2xl lg:border lg:border-slate-800 lg:bg-slate-900/70 overflow-hidden`}
        >
          {/* Barra superior móvil (< lg) para volver directo al chat */}
          <div className="lg:hidden h-14 px-2.5 border-b border-slate-800 bg-slate-900/95 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobilePane('chat')}
              aria-label="Volver a la conversación"
              className="h-9 w-9 inline-flex items-center justify-center rounded-full text-slate-200 hover:bg-slate-800 shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold text-slate-100 truncate">
              Información del Contacto
            </span>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe space-y-4">
          {showLgCrm && (
            <div className="hidden lg:flex xl:hidden items-center justify-between pb-2 border-b border-slate-800">
              <span className="text-xs font-semibold text-slate-200">
                Contexto CRM del Contacto
              </span>
              <button
                type="button"
                onClick={() => setShowLgCrm(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-300"
              >
                <ArrowLeft className="h-3 w-3" />
                Volver al chat
              </button>
            </div>
          )}
          {!detail ? (
            <p className="text-xs text-slate-500 text-center py-8">
              Contexto CRM del lead seleccionado.
            </p>
          ) : (
            <>
              {/* Ficha Contacto */}
              <div className="space-y-2.5 pb-4 border-b border-slate-800">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      to={`/contacts/${detail.crm_context.contact.id}`}
                      className="text-sm font-bold text-slate-100 hover:text-indigo-400 flex items-center gap-1.5"
                    >
                      <UserRound className="h-4 w-4 text-sky-400 shrink-0" />
                      <span className="truncate">
                        {detail.crm_context.contact.first_name}{' '}
                        {detail.crm_context.contact.last_name}
                      </span>
                    </Link>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Origen: {SOURCE_LABELS[detail.crm_context.contact.source]}
                    </p>
                    {(detail.crm_context.contact.ctwa_clid ||
                      detail.crm_context.contact.ctwa_ad_id) && (
                      <div className="mt-1.5 px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[10px] text-emerald-300 space-y-0.5">
                        <p className="font-semibold">
                          Anuncio Meta WhatsApp (CTWA)
                        </p>
                        {detail.crm_context.contact.ctwa_headline && (
                          <p className="text-emerald-200/90 truncate">
                            {detail.crm_context.contact.ctwa_headline}
                          </p>
                        )}
                        {detail.crm_context.contact.ctwa_ad_id && (
                          <p className="font-mono text-[9px] text-emerald-300/80">
                            Ad ID: {detail.crm_context.contact.ctwa_ad_id}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <select
                    value={detail.crm_context.contact.lifecycle_stage}
                    onChange={(e) =>
                      updateLifecycleMutation.mutate({
                        contactId: detail.crm_context.contact.id,
                        stage: e.target.value as LifecycleStage,
                      })
                    }
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-transparent cursor-pointer ${
                      LIFECYCLE_META[detail.crm_context.contact.lifecycle_stage]
                        .className
                    }`}
                  >
                    <option value="lead" className="bg-slate-900 text-slate-100">
                      Lead
                    </option>
                    <option
                      value="qualified"
                      className="bg-slate-900 text-slate-100"
                    >
                      Calificado
                    </option>
                    <option
                      value="customer"
                      className="bg-slate-900 text-slate-100"
                    >
                      Cliente
                    </option>
                    <option
                      value="inactive"
                      className="bg-slate-900 text-slate-100"
                    >
                      Inactivo
                    </option>
                  </select>
                </div>

                {detail.crm_context.contact.interest && (
                  <p className="text-xs text-indigo-300 bg-indigo-500/10 border border-indigo-500/20 rounded-xl px-2.5 py-2">
                    Interés: {detail.crm_context.contact.interest}
                  </p>
                )}

                <div className="space-y-1 text-xs text-slate-300">
                  {(() => {
                    const waDisp = getContactWhatsAppDisplay(
                      detail.crm_context.contact,
                      currency
                    );
                    if (!waDisp.canOpenWhatsApp) return null;
                    return (
                      <div className="space-y-0.5">
                        <p className="truncate tabular-nums text-emerald-300 font-medium">
                          {waDisp.kind === 'phone'
                            ? `WhatsApp: ${waDisp.label}`
                            : waDisp.kind === 'username'
                              ? `Usuario WA: ${waDisp.label}`
                              : `Usuario WA: ${waDisp.label}`}
                        </p>
                        {waDisp.secondary && (
                          <p className="truncate text-[11px] text-slate-400">
                            Usuario WA: {waDisp.secondary}
                          </p>
                        )}
                        {waDisp.kind === 'bsuid' && waDisp.fullBsuid && (
                          <p className="truncate text-[10px] font-mono text-slate-500">
                            BSUID: {waDisp.fullBsuid}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  {detail.crm_context.contact.email && (
                    <p className="truncate">
                      Email: {detail.crm_context.contact.email}
                    </p>
                  )}
                  {detail.crm_context.contact.city && (
                    <p className="text-slate-400">
                      Ciudad: {detail.crm_context.contact.city}
                    </p>
                  )}
                </div>

                {/* Botón de edición rápida inline sin salir del chat */}
                {!editingContactInline ? (
                  <button
                    type="button"
                    onClick={() => {
                      const ct = detail.crm_context.contact;
                      setEditFirstName(ct.first_name || '');
                      setEditLastName(ct.last_name || '');
                      setEditPhone(ct.phone || '');
                      setEditWaUser(
                        ct.whatsapp_username ? `@${ct.whatsapp_username}` : ''
                      );
                      setEditCity(ct.city || '');
                      setEditInterest(ct.interest || '');
                      setEditingContactInline(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:text-indigo-300"
                  >
                    <Pencil className="h-3 w-3" />
                    Editar datos del contacto
                  </button>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!editFirstName.trim()) return;
                      quickEditContactMutation.mutate(
                        detail.crm_context.contact.id
                      );
                    }}
                    className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2 text-xs"
                  >
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        required
                        value={editFirstName}
                        onChange={(e) => setEditFirstName(e.target.value)}
                        placeholder="Nombre *"
                        className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                      <input
                        value={editLastName}
                        onChange={(e) => setEditLastName(e.target.value)}
                        placeholder="Apellido"
                        className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                    <input
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="WhatsApp (+51 987 654 321)"
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        value={editWaUser}
                        onChange={(e) => setEditWaUser(e.target.value)}
                        placeholder="@usuario WA"
                        className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                      <input
                        value={editCity}
                        onChange={(e) => setEditCity(e.target.value)}
                        placeholder="Ciudad"
                        className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                      />
                    </div>
                    <input
                      value={editInterest}
                      onChange={(e) => setEditInterest(e.target.value)}
                      placeholder="Producto / interés"
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                    />
                    <div className="flex justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingContactInline(false)}
                        className="px-2.5 py-1 rounded-lg text-[11px] text-slate-400 hover:bg-slate-800"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={quickEditContactMutation.isPending}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white"
                      >
                        Guardar
                      </button>
                    </div>
                  </form>
                )}

                {/* Etiquetas del contacto (asignar / quitar en 1 clic) */}
                {(() => {
                  const assignedTags = detail.crm_context.tags ?? [];
                  const assignedIds = new Set(assignedTags.map((t) => t.id));
                  const availableTags = (allTagsData?.tags ?? []).filter(
                    (t) => !assignedIds.has(t.id)
                  );
                  if (assignedTags.length === 0 && availableTags.length === 0) {
                    return null;
                  }
                  return (
                    <div className="pt-1 space-y-1.5">
                      <div className="flex items-center gap-1 flex-wrap">
                        {assignedTags.map((t) => (
                          <span
                            key={t.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border"
                            style={{
                              borderColor: `${t.color}55`,
                              backgroundColor: `${t.color}20`,
                              color: t.color,
                            }}
                          >
                            <TagIcon className="h-2.5 w-2.5" />
                            {t.name}
                            <button
                              type="button"
                              onClick={() =>
                                unassignTagMutation.mutate({
                                  tagId: t.id,
                                  contactId: detail.crm_context.contact.id,
                                })
                              }
                              aria-label={`Quitar etiqueta ${t.name}`}
                              className="hover:opacity-75"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                      {availableTags.length > 0 && (
                        <select
                          value=""
                          onChange={(e) => {
                            const tagId = e.target.value;
                            if (!tagId) return;
                            assignTagMutation.mutate({
                              tagId,
                              contactId: detail.crm_context.contact.id,
                            });
                          }}
                          className="w-full px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                        >
                          <option value="">+ Agregar etiqueta...</option>
                          {availableTags.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })()}
              </div>

              <CustomFieldsSection
                entityType="contact"
                entityId={detail.crm_context.contact.id}
                initialValues={detail.crm_context.contact.custom_fields}
                invalidateKeys={[['inbox-detail', selectedConvId]]}
              />

              {/* Empresa asociada (B2B / Híbrido) */}
              {detail.crm_context.company && (
                <div className="pb-4 border-b border-slate-800">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                    Empresa (B2B)
                  </p>
                  <Link
                    to={`/companies/${detail.crm_context.company.id}`}
                    className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40"
                  >
                    <Building2 className="h-4 w-4 text-indigo-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-100 truncate">
                        {detail.crm_context.company.name}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {detail.crm_context.company.industry}
                      </p>
                    </div>
                  </Link>
                </div>
              )}

              {/* Stock rápido por variante (solo cuando Rentabilidad está activo) */}
              {profitabilityEnabled && (
                <InboxStockHelperCard
                  currency={currency}
                  onInsertText={(text) => {
                    setComposerMode('outbound');
                    setDraftBody((prev) =>
                      prev.trim() ? `${prev.trim()}\n${text}` : text
                    );
                    setMobilePane('chat');
                    setShowLgCrm(false);
                    toast({
                      title: 'Texto insertado en el compositor',
                      variant: 'info',
                    });
                  }}
                />
              )}

              {/* Fase 24: Auto-Confirmaciones de Envío y Vouchers del Cliente */}
              {(detail.order_confirmations?.length ?? 0) > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <ClipboardCheck className="h-3 w-3 text-emerald-400" />
                      Confirmaciones y Vouchers ({detail.order_confirmations!.length})
                    </p>
                  </div>
                  <div className="space-y-2">
                    {detail.order_confirmations!.slice(0, 3).map((conf) => {
                      const openOrLatestDeal =
                        conf.deal_id || detail.crm_context.deals[0]?.id;
                      return (
                        <div
                          key={conf.id}
                          className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold border ${
                                conf.status === 'confirmed'
                                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                              }`}
                            >
                              {conf.status === 'confirmed'
                                ? 'Confirmado ✅'
                                : 'Pendiente'}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const url = `${window.location.origin}${conf.confirm_path}`;
                                navigator.clipboard
                                  .writeText(url)
                                  .catch(() => undefined);
                                toast({
                                  title: 'Enlace copiado',
                                  variant: 'success',
                                });
                              }}
                              className="inline-flex items-center gap-1 text-[10px] text-indigo-400 hover:underline"
                            >
                              <Copy className="h-2.5 w-2.5" />
                              Link
                            </button>
                          </div>

                          {conf.status === 'confirmed' ? (
                            <div className="space-y-1 text-slate-300">
                              <p className="font-semibold text-slate-100 truncate">
                                {conf.customer_full_name} · DNI{' '}
                                {conf.customer_document_id}
                              </p>
                              <p className="text-[10px] text-slate-400">
                                <strong>{conf.courier_name}</strong> ·{' '}
                                {conf.shipping_address}
                                {conf.district ? `, ${conf.district}` : ''}
                                {conf.city ? ` (${conf.city})` : ''}
                              </p>
                              {conf.selected_variant_notes && (
                                <p className="text-[10px] text-indigo-300">
                                  Tallas/Detalle: {conf.selected_variant_notes}
                                </p>
                              )}
                              {conf.paid_amount_cents > 0 && (
                                <p className="text-[10px] text-emerald-300 font-semibold tabular-nums">
                                  Reportó pago:{' '}
                                  {formatMoneyFromCents(
                                    conf.paid_amount_cents,
                                    conf.currency || currency
                                  )}
                                  {conf.payment_reference_code
                                    ? ` · Op: ${conf.payment_reference_code}`
                                    : ''}
                                </p>
                              )}
                              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                                {conf.voucher?.signed_url && (
                                  <a
                                    href={conf.voucher.signed_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[10px] font-semibold text-emerald-200"
                                  >
                                    <ImageIcon className="h-3 w-3" />
                                    Ver voucher
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                )}
                                {conf.paid_amount_cents > 0 &&
                                  !conf.payment_applied_id &&
                                  openOrLatestDeal && (
                                    <button
                                      type="button"
                                      disabled={
                                        applyConfirmPaymentMutation.isPending
                                      }
                                      onClick={() =>
                                        applyConfirmPaymentMutation.mutate({
                                          confirmationId: conf.id,
                                          dealId: openOrLatestDeal,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[10px] font-semibold text-white"
                                    >
                                      <Banknote className="h-3 w-3" />
                                      Validar en Caja
                                    </button>
                                  )}
                                {conf.payment_applied_id && (
                                  <span className="text-[10px] text-emerald-400 font-medium">
                                    ✓ Abono en Caja
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <p className="text-[10px] text-slate-400">
                              Esperando que el cliente complete DNI, dirección y voucher.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Oportunidades con cambio rápido de etapa */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Oportunidades ({detail.crm_context.deals.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickDealTitle(
                        detail.crm_context.contact.interest
                          ? `Venta: ${detail.crm_context.contact.interest}`
                          : ''
                      );
                      setQuickDealOpen(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:underline"
                  >
                    <Plus className="h-3 w-3" />
                    Crear
                  </button>
                </div>

                {profitabilityEnabled &&
                  (workspaceConfig?.active_offers_count ?? 0) > 0 && (() => {
                    const wonStage = detail.crm_context.stages.find(
                      (s) => s.stage_type === 'won'
                    );
                    if (!wonStage) return null;
                    const openDeal =
                      detail.crm_context.deals.find((d) => d.status === 'open') ??
                      null;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingInboxWon({
                            dealId: openDeal?.id ?? null,
                            dealTitle:
                              openDeal?.title ||
                              `Venta · ${detail.crm_context.contact.first_name}`,
                            stageId: wonStage.id,
                          })
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 transition-colors"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        Cerrar venta con oferta aquí
                      </button>
                    );
                  })()}

                {detail.crm_context.deals.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Sin oportunidades activas todavía.
                  </p>
                ) : (
                  detail.crm_context.deals.map((dl) => (
                    <div
                      key={dl.id}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          to={`/deals/${dl.id}`}
                          className="text-xs font-semibold text-slate-100 hover:text-indigo-400 flex items-center gap-1.5 leading-snug"
                        >
                          <Handshake className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                          <span className="line-clamp-2">{dl.title}</span>
                        </Link>
                      </div>
                      <p className="text-xs font-bold text-emerald-400">
                        {formatMoneyFromCents(dl.amount_cents, dl.currency)}
                      </p>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-1">
                          Mover etapa desde el chat:
                        </label>
                        <select
                          value={dl.stage_id}
                          onChange={(e) => {
                            const nextStageId = e.target.value;
                            const targetStg = detail.crm_context.stages.find(
                              (s) => s.id === nextStageId
                            );
                            if (
                              targetStg?.stage_type === 'won' &&
                              workspaceConfig?.require_offer_on_won_active &&
                              Number(dl.offer_sales_count ?? 0) === 0
                            ) {
                              setPendingInboxWon({
                                dealId: dl.id,
                                dealTitle: dl.title,
                                stageId: nextStageId,
                              });
                              return;
                            }
                            moveDealMutation.mutate({
                              dealId: dl.id,
                              stageId: nextStageId,
                            });
                          }}
                          className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-100"
                        >
                          {detail.crm_context.stages.map((stg) => (
                            <option key={stg.id} value={stg.id}>
                              {stg.name} ({stg.probability_pct}%)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
          </div>
        </div>
      </div>

      {/* Modal Iniciar Conversación */}
      <Modal
        open={newConvOpen}
        onClose={() => setNewConvOpen(false)}
        title="Iniciar nueva conversación"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newContactId) return;
            openConvMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Contacto / Lead *
            </label>
            <select
              required
              value={newContactId}
              onChange={(e) => setNewContactId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            >
              <option value="">Seleccionar contacto...</option>
              {(contactsData?.contacts ?? []).map((ct) => {
                const waDisp = getContactWhatsAppDisplay(ct, currency);
                const suffix = waDisp.canOpenWhatsApp
                  ? `(${waDisp.label})`
                  : ct.email
                    ? `(${ct.email})`
                    : '';
                return (
                  <option key={ct.id} value={ct.id}>
                    {ct.first_name} {ct.last_name} {suffix}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Canal</label>
            <select
              value={newChannel}
              onChange={(e) => setNewChannel(e.target.value as InboxChannel)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            >
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">Correo Electrónico</option>
              <option value="INSTAGRAM">Instagram DM</option>
              <option value="WEBCHAT">Webchat</option>
            </select>
          </div>
          {newChannel === 'EMAIL' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Asunto</label>
              <input
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                placeholder="Ej. Propuesta comercial / Seguimiento"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setNewConvOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={openConvMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Abrir chat
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Simular mensaje entrante (Sandbox) */}
      <Modal
        open={simModalOpen}
        onClose={() => setSimModalOpen(false)}
        title="Simular mensaje entrante del lead (Sandbox)"
        subtitle="Prueba el flujo completo de entrada, contador de no leídos y respuesta sin credenciales externas."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!simText.trim()) return;
            simulateMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <textarea
            required
            rows={3}
            value={simText}
            onChange={(e) => setSimText(e.target.value)}
            placeholder="Ej. Hola, sí me interesa! ¿Me pasas el número de cuenta para transferir?"
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSimModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={simulateMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Inyectar mensaje entrante
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Crear Oportunidad rápida desde Inbox */}
      <Modal
        open={quickDealOpen}
        onClose={() => setQuickDealOpen(false)}
        title="Crear oportunidad desde el chat"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createQuickDealMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Título / Producto o servicio *
            </label>
            <input
              required
              value={quickDealTitle}
              onChange={(e) => setQuickDealTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Monto ({currency})
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={quickDealAmount}
              onChange={(e) => setQuickDealAmount(e.target.value)}
              placeholder="150"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setQuickDealOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createQuickDealMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Guardar oportunidad
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Enviar Plantilla Aprobada de Meta WhatsApp */}
      <Modal
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        title="Enviar Plantilla Aprobada de Meta WhatsApp"
        subtitle="Obligatorio para iniciar chats o responder cuando venció la ventana de 24 horas."
        size="md"
      >
        {(() => {
          const availableTemplates = waTemplatesData?.templates ?? [];
          const pickedTpl =
            availableTemplates.find((t) => t.id === selectedTemplateId) ?? null;

          return (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendTemplateMutation.mutate();
              }}
              className="space-y-4"
            >
              {waTemplatesLoading ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  Consultando plantillas aprobadas en Meta...
                </p>
              ) : availableTemplates.length > 0 ? (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Plantilla aprobada ({availableTemplates.length})
                  </label>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedTemplateId(id);
                      const next = availableTemplates.find((t) => t.id === id);
                      if (next) {
                        const contact = detail?.crm_context.contact;
                        const firstDeal = detail?.crm_context.deals?.[0];
                        const mappedBody = next.variable_map?.body;
                        if (mappedBody && mappedBody.length > 0) {
                          const normalizeCf = (raw: string) =>
                            raw
                              .trim()
                              .toLowerCase()
                              .replace(/[^a-z0-9_]/g, '_');
                          const contactCustom: Record<string, unknown> = {};
                          for (const [k, v] of Object.entries(
                            contact?.custom_fields ?? {}
                          )) {
                            contactCustom[normalizeCf(k)] = v;
                          }
                          const dealCustom: Record<string, unknown> = {};
                          for (const [k, v] of Object.entries(
                            firstDeal?.custom_fields ?? {}
                          )) {
                            dealCustom[normalizeCf(k)] = v;
                          }
                          const resolveToken = (token: string): string => {
                            const t = token.trim().toLowerCase();
                            if (t === 'nombre') {
                              return contact?.first_name || '';
                            }
                            if (t === 'cliente') {
                              return `${contact?.first_name || ''} ${contact?.last_name || ''}`.trim();
                            }
                            if (t === 'empresa') {
                              return activeTenant?.name || '';
                            }
                            if (t === 'ciudad') {
                              return contact?.city || '';
                            }
                            if (t.startsWith('cf_contact_')) {
                              const key = t.slice('cf_contact_'.length);
                              const val = contactCustom[key];
                              return val !== null && val !== undefined
                                ? String(val)
                                : '';
                            }
                            if (t.startsWith('cf_deal_')) {
                              const key = t.slice('cf_deal_'.length);
                              const val = dealCustom[key];
                              return val !== null && val !== undefined
                                ? String(val)
                                : '';
                            }
                            return '';
                          };
                          setTemplateParams(
                            Array.from(
                              { length: next.variable_count },
                              (_, idx) =>
                                mappedBody[idx]
                                  ? resolveToken(mappedBody[idx])
                                  : ''
                            )
                          );
                        } else {
                          setTemplateParams(
                            Array.from(
                              { length: next.variable_count },
                              (_, idx) =>
                                idx === 0 ? contact?.first_name || '' : ''
                            )
                          );
                        }
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="">-- Ingresar nombre manualmente --</option>
                    {availableTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name} ({tpl.language} · {tpl.category})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-400">
                  {waTemplatesData?.error ||
                    waTemplatesData?.hint ||
                    'Puedes escribir directamente el nombre exacto de una plantilla aprobada en tu cuenta Meta (ej. hello_world).'}
                </div>
              )}

              {!pickedTpl && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Nombre de plantilla *
                    </label>
                    <input
                      required
                      value={manualTemplateName}
                      onChange={(e) => setManualTemplateName(e.target.value)}
                      placeholder="hello_world"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Código de idioma *
                    </label>
                    <input
                      required
                      value={manualTemplateLang}
                      onChange={(e) => setManualTemplateLang(e.target.value)}
                      placeholder="es / en_US"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                    />
                  </div>
                </div>
              )}

              {pickedTpl && pickedTpl.variable_count > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-300">
                    Variables de la plantilla
                  </p>
                  {Array.from({ length: pickedTpl.variable_count }).map(
                    (_, idx) => (
                      <div key={idx}>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Parámetro {`{{${idx + 1}}}`}
                        </label>
                        <input
                          required
                          value={templateParams[idx] ?? ''}
                          onChange={(e) => {
                            const next = [...templateParams];
                            next[idx] = e.target.value;
                            setTemplateParams(next);
                          }}
                          placeholder={`Valor para {{${idx + 1}}}`}
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                        />
                      </div>
                    )
                  )}
                </div>
              )}

              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                  Vista previa
                </p>
                <p className="text-xs text-slate-100 whitespace-pre-wrap">
                  {renderMetaTemplatePreview(
                    pickedTpl,
                    templateParams,
                    manualTemplateName
                  )}
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setTemplateModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    sendTemplateMutation.isPending ||
                    (!pickedTpl && !manualTemplateName.trim())
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white"
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendTemplateMutation.isPending
                    ? 'Enviando...'
                    : 'Enviar plantilla'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      <Modal
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title="Enviar Auto-Confirmación de Envío + Voucher"
        subtitle="El cliente confirma su DNI, dirección/agencia (Shalom/Olva/Delivery) y sube su captura de Yape/Plin sin errores de tipeo."
        size="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createConfirmationMutation.mutate();
          }}
          className="space-y-3.5"
        >
          {detail && detail.crm_context.deals.length > 0 && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Vincular a oportunidad / pedido (auto-rellena el Rótulo QR)
              </label>
              <select
                value={confirmDealId}
                onChange={(e) => {
                  setConfirmDealId(e.target.value);
                  const found = detail.crm_context.deals.find(
                    (d) => d.id === e.target.value
                  );
                  if (found) {
                    setConfirmSummaryInput(found.title);
                    if (found.amount_cents) {
                      setConfirmAmountInput(
                        (found.amount_cents / 100).toFixed(2)
                      );
                    }
                  }
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="">Sin vincular todavía (lead previo a cierre)</option>
                {detail.crm_context.deals.map((dl) => (
                  <option key={dl.id} value={dl.id}>
                    {dl.title} · {formatMoneyFromCents(dl.amount_cents, dl.currency)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">
                Resumen visible para el cliente (opcional)
              </label>
              <input
                type="text"
                value={confirmSummaryInput}
                onChange={(e) => setConfirmSummaryInput(e.target.value)}
                placeholder="Ej. Pack 3×100 Track Pants"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Total ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={confirmAmountInput}
                onChange={(e) => setConfirmAmountInput(e.target.value)}
                placeholder="100.00"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmSendToChat}
              onChange={(e) => setConfirmSendToChat(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-emerald-500"
            />
            Enviar enlace automáticamente al chat ahora mismo
          </label>

          {lastCreatedConfirmUrl && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs space-y-1">
              <p className="font-semibold text-emerald-300">
                Enlace generado y copiado:
              </p>
              <code className="block text-[11px] text-slate-200 break-all">
                {lastCreatedConfirmUrl}
              </code>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setConfirmModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cerrar
            </button>
            <button
              type="submit"
              disabled={createConfirmationMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {createConfirmationMutation.isPending
                ? 'Generando...'
                : confirmSendToChat
                  ? 'Generar y enviar al chat'
                  : 'Generar y copiar enlace'}
            </button>
          </div>
        </form>
      </Modal>

      <WonOfferSaleModal
        open={Boolean(pendingInboxWon)}
        onClose={() => setPendingInboxWon(null)}
        dealTitle={pendingInboxWon?.dealTitle ?? ''}
        currency={currency}
        submitting={moveDealMutation.isPending}
        showPaymentCapture
        onInsertSummaryToChat={(summaryText) => {
          setComposerMode('outbound');
          setDraftBody(summaryText);
          toast({
            title: 'Resumen pegado en el compositor',
            description: 'Puedes enviarlo por WhatsApp al cliente.',
            variant: 'info',
          });
        }}
        onConfirm={(wonSale, payment) => {
          if (!pendingInboxWon) return;
          moveDealMutation.mutate({
            dealId: pendingInboxWon.dealId,
            stageId: pendingInboxWon.stageId,
            dealTitleForCreate: pendingInboxWon.dealTitle,
            wonSale,
            payment,
          });
        }}
      />
    </div>
  );
};

