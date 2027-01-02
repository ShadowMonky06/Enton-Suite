import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  KeyRound,
  Link2,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime } from '../../lib/formatters';
import { MetaWhatsAppTemplate, TenantChannelConfig } from '../../types/api';

declare global {
  interface Window {
    FB?: {
      init: (opts: {
        appId: string;
        autoLogAppEvents: boolean;
        xfbml: boolean;
        version: string;
      }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } }) => void,
        options: Record<string, unknown>
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

function loadFacebookSdk(appId: string, version: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.FB) {
      window.FB.init({
        appId,
        autoLogAppEvents: true,
        xfbml: true,
        version,
      });
      resolve();
      return;
    }

    const existingScript = document.getElementById('facebook-jssdk');
    window.fbAsyncInit = () => {
      try {
        window.FB?.init({
          appId,
          autoLogAppEvents: true,
          xfbml: true,
          version,
        });
        resolve();
      } catch (err) {
        reject(err);
      }
    };

    if (existingScript) {
      return;
    }

    const js = document.createElement('script');
    js.id = 'facebook-jssdk';
    js.src = 'https://connect.facebook.net/en_US/sdk.js';
    js.async = true;
    js.defer = true;
    js.crossOrigin = 'anonymous';
    js.onerror = () => {
      js.remove();
      reject(
        new Error(
          'No se pudo cargar el SDK oficial de Meta. Revisa si hay un bloqueador de anuncios o extensión bloqueando connect.facebook.net.'
        )
      );
    };
    document.head.appendChild(js);
  });
}

interface WhatsAppMetaPanelProps {
  channel: TenantChannelConfig | null;
  tenantSlug: string;
  apiBase: string;
  canManage: boolean;
}

export const WhatsAppMetaPanel: React.FC<WhatsAppMetaPanelProps> = ({
  channel,
  tenantSlug,
  apiBase,
  canManage,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [phoneNumberId, setPhoneNumberId] = useState(channel?.external_id || '');
  const [wabaId, setWabaId] = useState(channel?.waba_id || '');
  const [displayName, setDisplayName] = useState(
    channel?.display_name || 'WhatsApp Business Cloud'
  );
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<MetaWhatsAppTemplate[] | null>(null);
  const [templatesError, setTemplatesError] = useState<string | null>(null);

  const [testPhone, setTestPhone] = useState('');
  const [testMode, setTestMode] = useState<'template' | 'text'>('template');
  const [testTemplateName, setTestTemplateName] = useState('hello_world');
  const [testTemplateLang, setTestTemplateLang] = useState('en_US');
  const [testBody, setTestBody] = useState(
    'Hola, esta es una prueba real desde Enton Suite · WhatsApp Cloud API.'
  );
  const [registerPin, setRegisterPin] = useState('');
  const [activationError, setActivationError] = useState<string | null>(null);
  const [coexistenceMode, setCoexistenceMode] = useState(true);
  const [embeddedBusy, setEmbeddedBusy] = useState(false);
  const [embeddedError, setEmbeddedError] = useState<string | null>(null);
  const sessionIdsRef = useRef<{
    phone_number_id?: string;
    waba_id?: string;
    business_id?: string;
  }>({});

  const { data: embeddedCfg } = useQuery({
    queryKey: ['wa-embedded-signup-config'],
    queryFn: apiClient.getWhatsAppEmbeddedSignupConfig,
    staleTime: 60_000,
    enabled: canManage,
  });

  // Precargar SDK oficial de Meta para que FB.login() se dispare de forma síncrona al clic (evita bloqueo de popup)
  useEffect(() => {
    if (!canManage || !embeddedCfg?.enabled || !embeddedCfg.app_id) return;
    loadFacebookSdk(
      embeddedCfg.app_id,
      embeddedCfg.graph_version || 'v27.0'
    ).catch(() => undefined);
  }, [canManage, embeddedCfg?.enabled, embeddedCfg?.app_id, embeddedCfg?.graph_version]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        !event.origin.endsWith('facebook.com') &&
        !event.origin.endsWith('fbcdn.net')
      ) {
        return;
      }
      try {
        const parsed =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (parsed?.type === 'WA_EMBEDDED_SIGNUP') {
          if (parsed.event === 'FINISH' || parsed.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
            sessionIdsRef.current = {
              phone_number_id: parsed.data?.phone_number_id,
              waba_id: parsed.data?.waba_id,
              business_id: parsed.data?.business_id,
            };
          } else if (parsed.event === 'CANCEL') {
            setEmbeddedBusy(false);
          } else if (parsed.event === 'ERROR') {
            setEmbeddedBusy(false);
            setEmbeddedError(
              parsed.data?.error_message || 'Meta canceló el registro integrado.'
            );
          }
        }
      } catch {
        // Ignorar mensajes no JSON de otras extensiones
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleEmbeddedSignup = async () => {
    if (!embeddedCfg?.app_id || !embeddedCfg?.config_id) return;
    setEmbeddedError(null);
    setEmbeddedBusy(true);
    sessionIdsRef.current = {};

    try {
      await loadFacebookSdk(
        embeddedCfg.app_id,
        embeddedCfg.graph_version || 'v27.0'
      );
      if (!window.FB) {
        throw new Error('SDK de Facebook no disponible en este navegador.');
      }

      const extras: Record<string, unknown> = {
        setup: {},
        sessionInfoVersion: '3',
      };
      if (coexistenceMode) {
        extras.featureType = 'whatsapp_business_app_onboarding';
      }

      window.FB.login(
        (response) => {
          const code = response?.authResponse?.code;
          if (!code) {
            setEmbeddedBusy(false);
            setEmbeddedError(
              'No se recibió autorización de Meta. Intenta nuevamente.'
            );
            return;
          }

          const { phone_number_id, waba_id, business_id } =
            sessionIdsRef.current;
          if (!phone_number_id || !waba_id) {
            setEmbeddedBusy(false);
            setEmbeddedError(
              'Meta devolvió el código OAuth pero faltó phone_number_id o waba_id. Completa el flujo hasta la pantalla final.'
            );
            return;
          }

          apiClient
            .exchangeWhatsAppEmbeddedSignup({
              code,
              phone_number_id,
              waba_id,
              business_id,
            })
            .then((res) => {
              qc.invalidateQueries({ queryKey: ['settings-channels'] });
              toast({
                title: '¡WhatsApp conectado en 1 clic!',
                description: `${res.verified_name || res.display_phone_number || res.phone_number_id} quedó conectado${res.subscribed ? ' y suscrito al webhook global.' : '.'}`,
                variant: 'success',
              });
            })
            .catch((err: Error) => {
              setEmbeddedError(err.message);
              toast({
                title: 'No se pudo completar la conexión con Meta',
                description: err.message,
                variant: 'error',
              });
            })
            .finally(() => setEmbeddedBusy(false));
        },
        {
          config_id: embeddedCfg.config_id,
          response_type: 'code',
          override_default_response_type: true,
          extras,
        }
      );
    } catch (err) {
      setEmbeddedBusy(false);
      setEmbeddedError(
        err instanceof Error ? err.message : 'Error al iniciar Meta Embedded Signup.'
      );
    }
  };

  useEffect(() => {
    setPhoneNumberId(channel?.external_id || '');
    setWabaId(channel?.waba_id || '');
    setDisplayName(channel?.display_name || 'WhatsApp Business Cloud');
  }, [channel?.id, channel?.external_id, channel?.waba_id, channel?.display_name]);

  const webhookUrl = `${apiBase}/api/v1/webhooks/whatsapp/${tenantSlug}`;
  const isConnected =
    channel?.provider === 'WHATSAPP_CLOUD' && channel?.status === 'connected';

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const verifyMutation = useMutation({
    mutationFn: () =>
      apiClient.verifyWhatsAppMeta({
        phone_number_id: phoneNumberId.trim() || undefined,
        waba_id: wabaId.trim() || undefined,
        access_token: accessToken.trim() || undefined,
        app_secret: appSecret.trim() || undefined,
        display_name: displayName.trim() || undefined,
      }),
    onSuccess: (res) => {
      setVerifyError(null);
      setAccessToken('');
      setAppSecret('');
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'WhatsApp Cloud API verificado y conectado',
        description: res.display_phone_number
          ? `Número verificado: ${res.display_phone_number}${
              res.verified_name ? ` (${res.verified_name})` : ''
            }`
          : 'Credenciales validadas y cifradas con AES-256-GCM.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setVerifyError(err.message);
      toast({
        title: 'Meta rechazó la conexión',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      apiClient.patchSettingsChannel('WHATSAPP', {
        provider: 'WHATSAPP_CLOUD',
        display_name: displayName.trim() || 'WhatsApp Business Cloud',
        external_id: phoneNumberId.trim() || null,
        config: {
          waba_id: wabaId.trim(),
          access_token: accessToken.trim() || undefined,
          app_secret: appSecret.trim() || undefined,
        },
      }),
    onSuccess: () => {
      setAccessToken('');
      setAppSecret('');
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'Credenciales guardadas y cifradas',
        description:
          'Ahora puedes hacer clic en "Guardar y Verificar con Meta" para activarlo en vivo.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({ title: 'Error guardando canal', description: err.message, variant: 'error' });
    },
  });

  const switchToSandboxMutation = useMutation({
    mutationFn: () =>
      apiClient.patchSettingsChannel('WHATSAPP', {
        provider: 'SANDBOX',
        status: 'sandbox',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'WhatsApp cambiado a modo Sandbox',
        description: 'Los mensajes ya no se enviarán a Meta hasta reconectar.',
        variant: 'info',
      });
    },
  });

  const regenVerifyMutation = useMutation({
    mutationFn: () =>
      apiClient.patchSettingsChannel('WHATSAPP', {
        regenerate_verify_token: true,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'Verify Token regenerado',
        description: 'Actualízalo también en Meta Developers → Webhooks.',
        variant: 'info',
      });
    },
  });

  const syncTemplatesMutation = useMutation({
    mutationFn: () => apiClient.getWhatsAppMetaTemplates(),
    onSuccess: (res) => {
      setTemplatesError(null);
      setTemplates(res.templates);
      toast({
        title: `${res.templates.length} plantilla(s) aprobada(s) encontrada(s)`,
        description: 'Disponibles de inmediato en la Bandeja de Entrada.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setTemplates(null);
      setTemplatesError(err.message);
      toast({
        title: 'No se pudieron sincronizar plantillas',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const subscribeAppMutation = useMutation({
    mutationFn: () => apiClient.subscribeWhatsAppMetaApp(),
    onSuccess: (res) => {
      setActivationError(null);
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'App suscrita oficialmente al WABA',
        description: `WABA ${res.waba_id} ahora enviará mensajes entrantes a tu Bandeja.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setActivationError(err.message);
      toast({
        title: 'No se pudo suscribir la App al WABA',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const registerPhoneMutation = useMutation({
    mutationFn: () => apiClient.registerWhatsAppMetaPhone(registerPin.trim()),
    onSuccess: () => {
      setActivationError(null);
      setRegisterPin('');
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'Número registrado en WhatsApp Cloud API',
        description: 'El número quedó activo con verificación en dos pasos (PIN).',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setActivationError(err.message);
      toast({
        title: 'Meta rechazó el registro del número',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const testSendMutation = useMutation({
    mutationFn: () =>
      apiClient.testSendWhatsAppMeta({
        to_phone: testPhone.trim(),
        mode: testMode,
        template_name: testMode === 'template' ? testTemplateName.trim() : undefined,
        template_language:
          testMode === 'template' ? testTemplateLang.trim() : undefined,
        body: testMode === 'text' ? testBody.trim() : undefined,
      }),
    onSuccess: (res) => {
      toast({
        title: 'Mensaje de prueba enviado por Meta',
        description: res.external_message_id
          ? `ID Meta: ${res.external_message_id}`
          : 'Revisa tu WhatsApp.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Meta rechazó el envío de prueba',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const qualityBadgeClass =
    channel?.quality_rating === 'GREEN'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : channel?.quality_rating === 'YELLOW'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : channel?.quality_rating === 'RED'
          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
          : 'bg-slate-800 text-slate-300 border-slate-700';

  return (
    <section className="surface-card p-5 rounded-2xl border border-emerald-500/30 bg-slate-900/85 space-y-5">
      {/* Cabecera estado oficial */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">
              Conexión Oficial · Meta WhatsApp Cloud API ({channel?.meta_api_version || 'v27.0'})
            </h2>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                isConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {isConnected ? (
                <>
                  <Wifi className="h-3 w-3" /> En vivo
                </>
              ) : (
                <>
                  <WifiOff className="h-3 w-3" /> Modo Sandbox
                </>
              )}
            </span>
            {channel?.secrets_encrypted && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                <Lock className="h-2.5 w-2.5" /> Tokens cifrados AES-256-GCM
              </span>
            )}
            {channel?.has_app_secret && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                <ShieldCheck className="h-3 w-3" /> Firma X-Hub-Signature-256 activa
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed max-w-3xl">
            Conecta el número oficial de WhatsApp Business de esta empresa directamente con Meta Graph API ({channel?.meta_api_version || 'v27.0'}). Captura automáticamente <code className="text-emerald-300">ctwa_clid</code> y el ID del anuncio en el primer mensaje, valida firma HMAC y respeta la ventana de 24 h.
          </p>
        </div>

        {isConnected && canManage && (
          <button
            type="button"
            disabled={switchToSandboxMutation.isPending}
            onClick={() => switchToSandboxMutation.mutate()}
            className="shrink-0 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-300 hover:text-amber-300 transition-colors"
          >
            Pausar (volver a Sandbox)
          </button>
        )}
      </div>

      {/* Conexión Rápida · Meta Tech Provider (Embedded Signup v3) */}
      {canManage && (
        <div className="p-4 rounded-2xl bg-indigo-500/10 border border-indigo-500/35 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
                Conexión rápida en 1 clic · Meta Tech Provider (Embedded Signup v3)
              </p>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Conecta tu cuenta oficial de WhatsApp Business directamente desde el popup seguro de Meta, sin copiar tokens ni entrar a Meta Developers.
              </p>
            </div>

            <button
              type="button"
              disabled={!embeddedCfg?.enabled || embeddedBusy}
              onClick={handleEmbeddedSignup}
              className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:bg-slate-800 disabled:text-slate-500 text-xs font-semibold text-white transition-colors"
            >
              {embeddedBusy
                ? 'Conectando con Meta...'
                : 'Conectar WhatsApp con Facebook'}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={coexistenceMode}
              onChange={(e) => setCoexistenceMode(e.target.checked)}
              className="rounded border-slate-600"
            />
            <span>
              Conservar mi app de WhatsApp Business en el celular (<em>Coexistence</em>)
            </span>
          </label>

          {embeddedCfg && !embeddedCfg.enabled && (
            <div className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
              Falta completar en Cloudflare Workers:{' '}
              {!embeddedCfg.config_id && <code>META_EMBEDDED_SIGNUP_CONFIG_ID </code>}
              {!embeddedCfg.has_app_secret && <code>META_APP_SECRET </code>}
              {!embeddedCfg.app_id && <code>META_APP_ID</code>}. Mientras tanto puedes seguir usando la conexión manual de abajo.
            </div>
          )}

          {embeddedError && (
            <div className="text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2 flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{embeddedError}</span>
            </div>
          )}
        </div>
      )}

      {/* Resumen verificado si ya se validó con Meta */}
      {(channel?.display_phone_number || channel?.verified_name || channel?.last_webhook_at) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
            <p className="text-[10px] text-slate-400">Número verificado Meta</p>
            <p className="font-mono font-semibold text-emerald-300 mt-0.5">
              {channel?.display_phone_number || channel?.external_id || '—'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
            <p className="text-[10px] text-slate-400">Nombre comercial verificado</p>
            <p className="font-medium text-slate-100 mt-0.5 truncate">
              {channel?.verified_name || channel?.display_name || '—'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
            <p className="text-[10px] text-slate-400">Calidad del número (Meta)</p>
            <span
              className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${qualityBadgeClass}`}
            >
              {channel?.quality_rating || 'Sin evaluar'}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800">
            <p className="text-[10px] text-slate-400">Último webhook recibido</p>
            <p className="text-slate-200 mt-0.5">
              {channel?.last_webhook_at
                ? formatDateTime(channel.last_webhook_at)
                : 'Aún sin eventos'}
            </p>
          </div>
        </div>
      )}

      {/* Visor diagnóstico del último webhook Meta (cero secretos — inspecciona wa_id, @usuario y BSUID) */}
      {channel?.last_webhook_diagnostic && (
        <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="font-semibold text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
              Diagnóstico del último webhook de Meta (sin secretos)
            </p>
            <span className="text-[10px] text-slate-400">
              {formatDateTime(channel.last_webhook_diagnostic.received_at)} ·{' '}
              {channel.last_webhook_diagnostic.raw_messages_count} msg(s) ·{' '}
              {channel.last_webhook_diagnostic.raw_statuses_count} acuse(s)
            </span>
          </div>

          {channel.last_webhook_diagnostic.contact_fields_seen && (
            <>
              <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                <span
                  className={`px-2 py-0.5 rounded-full border ${
                    channel.last_webhook_diagnostic.contact_fields_seen.has_wa_id ||
                    channel.last_webhook_diagnostic.contact_fields_seen.has_from
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  Teléfono (wa_id/from):{' '}
                  {channel.last_webhook_diagnostic.contact_fields_seen.has_wa_id ||
                  channel.last_webhook_diagnostic.contact_fields_seen.has_from
                    ? 'Enviado por Meta'
                    : 'Omitido por privacidad Meta'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full border ${
                    channel.last_webhook_diagnostic.contact_fields_seen.has_username
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  @usuario (profile.username):{' '}
                  {channel.last_webhook_diagnostic.contact_fields_seen.has_username
                    ? 'Enviado'
                    : 'No enviado'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full border ${
                    channel.last_webhook_diagnostic.contact_fields_seen.has_user_id ||
                    channel.last_webhook_diagnostic.contact_fields_seen.has_from_user_id
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  BSUID (user_id):{' '}
                  {channel.last_webhook_diagnostic.contact_fields_seen.has_user_id ||
                  channel.last_webhook_diagnostic.contact_fields_seen.has_from_user_id
                    ? `Presente${
                        channel.last_webhook_diagnostic.contact_fields_seen
                          .sample_country_prefix
                          ? ` (${channel.last_webhook_diagnostic.contact_fields_seen.sample_country_prefix})`
                          : ''
                      }`
                    : 'No presente'}
                </span>
                {channel.last_webhook_diagnostic.msg_types.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    Tipos: {channel.last_webhook_diagnostic.msg_types.join(', ')}
                  </span>
                )}
              </div>

              {!channel.last_webhook_diagnostic.contact_fields_seen.has_wa_id &&
                !channel.last_webhook_diagnostic.contact_fields_seen.has_from &&
                (channel.last_webhook_diagnostic.contact_fields_seen.has_user_id ||
                  channel.last_webhook_diagnostic.contact_fields_seen
                    .has_from_user_id) && (
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Meta omitió el número telefónico en el último mensaje por su política de privacidad BSUID/Usernames (esto ocurre igual con o sin Tech Provider). Enton Suite igual puede responder usando el BSUID y puedes guardar el número manualmente desde el panel Info CRM del chat.
                  </p>
                )}
            </>
          )}
        </div>
      )}

      {/* Advertencia operativa antes de migrar un número activo */}
      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-200">
        <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong>Aviso importante de coexistencia:</strong> si este número hoy atiende clientes en otra plataforma (por ejemplo, <strong>Leadsales</strong>, Kommo, Respond.io) o en la app tradicional de WhatsApp Business, al registrarlo en Cloud API para Enton Suite <strong>esa otra bandeja dejará de recibir mensajes</strong>. Coordina el horario de corte con el cliente antes de registrar el número.
        </p>
      </div>

      {/* PASO 1: Webhook en Meta Developers */}
      <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-semibold text-slate-100">
            Paso 1 · Configura el Webhook en Meta for Developers → WhatsApp → Configuration
          </p>
          <span className="text-[10px] text-slate-400">
            Suscribe el campo: <code className="text-emerald-300">messages</code>
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1">
            <span className="text-[11px] text-slate-400">Callback URL</span>
            <div className="flex items-center gap-1.5">
              <code className="flex-1 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-indigo-300 text-[11px] truncate">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => copyText('wa-url', webhookUrl)}
                className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 inline-flex items-center gap-1 shrink-0"
              >
                <Copy className="h-3 w-3" />
                {copiedKey === 'wa-url' ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-[11px] text-slate-400">Verify Token</span>
            <div className="flex items-center gap-1.5">
              <code className="flex-1 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-emerald-300 text-[11px] truncate">
                {channel?.verify_token || 'Se generará al guardar'}
              </code>
              {channel?.verify_token && (
                <button
                  type="button"
                  onClick={() => copyText('wa-verify', channel.verify_token)}
                  className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 inline-flex items-center gap-1 shrink-0"
                >
                  <Copy className="h-3 w-3" />
                  {copiedKey === 'wa-verify' ? 'Copiado' : 'Copiar'}
                </button>
              )}
              {canManage && channel?.verify_token && (
                <button
                  type="button"
                  disabled={regenVerifyMutation.isPending}
                  onClick={() => regenVerifyMutation.mutate()}
                  title="Regenerar Verify Token"
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* PASO 2: Credenciales cifradas */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          verifyMutation.mutate();
        }}
        className="space-y-3.5"
      >
        <p className="text-xs font-semibold text-slate-100">
          Paso 2 · Credenciales de tu App en Meta Business (se cifran con AES-256-GCM en D1)
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Phone Number ID *
            </label>
            <input
              disabled={!canManage}
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              placeholder="Ej. 384910293847102"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              WhatsApp Business Account ID (WABA ID · para plantillas)
            </label>
            <input
              disabled={!canManage}
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
              placeholder="Ej. 109482710055210"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Access Token permanente (System User) *
              {channel?.has_access_token && (
                <span className="ml-1.5 text-emerald-400 font-medium">
                  · Guardado y cifrado
                </span>
              )}
            </label>
            <input
              type="password"
              disabled={!canManage}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder={
                channel?.has_access_token
                  ? '•••••••••••••••• (dejar vacío para conservar el actual)'
                  : 'EAA...'
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Meta App Secret (recomendado · valida X-Hub-Signature-256)
              {channel?.has_app_secret && (
                <span className="ml-1.5 text-emerald-400 font-medium">
                  · Activo
                </span>
              )}
            </label>
            <input
              type="password"
              disabled={!canManage}
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              placeholder={
                channel?.has_app_secret
                  ? '•••••••••••••••• (dejar vacío para conservar)'
                  : 'App Secret de Configuración básica en Meta'
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        {verifyError && (
          <p
            role="alert"
            className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2"
          >
            {verifyError}
          </p>
        )}

        {canManage && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={verifyMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {verifyMutation.isPending
                ? 'Verificando con Meta...'
                : 'Guardar y Verificar con Meta'}
            </button>

            <button
              type="button"
              disabled={saveDraftMutation.isPending}
              onClick={() => saveDraftMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors"
            >
              Solo guardar sin activar
            </button>

            <button
              type="button"
              disabled={syncTemplatesMutation.isPending}
              onClick={() => syncTemplatesMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-xs font-medium text-indigo-300 transition-colors"
            >
              <FileText className="h-3.5 w-3.5" />
              {syncTemplatesMutation.isPending
                ? 'Consultando Meta...'
                : 'Sincronizar Plantillas Aprobadas'}
            </button>
          </div>
        )}
      </form>

      {/* Plantillas sincronizadas */}
      {templatesError && (
        <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
          {templatesError}
        </p>
      )}
      {templates && (
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-100">
              Plantillas Aprobadas en Meta ({templates.length})
            </p>
            <span className="text-[10px] text-slate-400">
              Listas para reactivar conversaciones fuera de ventana 24 h
            </span>
          </div>
          {templates.length === 0 ? (
            <p className="text-xs text-slate-400">
              Meta no devolvió plantillas en estado APPROVED para este WABA ID.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-300 font-mono truncate">
                      {tpl.name}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">
                      {tpl.language} · {tpl.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-2">
                    {tpl.body_text || 'Sin texto de cuerpo'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PASO 2B: Activar recepción real (subscribed_apps + registro con PIN) */}
      {canManage && (
        <div className="p-4 rounded-xl bg-slate-950/80 border border-emerald-500/25 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-100">
                Paso 2B · Activar recepción de mensajes (obligatorio en Meta)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Sin suscribir la App al WABA (<code className="text-emerald-300">subscribed_apps</code>) y registrar el número con su PIN de 6 dígitos, el webhook aparece en verde en Meta pero no entra ningún mensaje.
              </p>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  channel?.waba_subscribed
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {channel?.waba_subscribed
                  ? '✓ App suscrita al WABA'
                  : 'Pendiente: subscribed_apps'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  channel?.phone_registered
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                {channel?.phone_registered
                  ? '✓ Número registrado'
                  : 'PIN pendiente (si es número nuevo)'}
              </span>
            </div>
          </div>

          {!channel?.has_access_token && (
            <p className="text-[11px] text-amber-300">
              Primero guarda tus credenciales en el Paso 2 arriba para habilitar estos dos botones.
            </p>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between gap-2.5">
              <div className="text-[11px] text-slate-300">
                <strong className="text-slate-100">1. Suscribir App al WABA</strong>
                <p className="text-slate-400 mt-0.5">
                  Ejecuta <code className="text-indigo-300">POST /{'{waba_id}'}/subscribed_apps</code> para habilitar la entrega de mensajes entrantes hacia Enton Suite.
                </p>
              </div>
              <button
                type="button"
                disabled={
                  subscribeAppMutation.isPending ||
                  !channel?.has_access_token ||
                  !channel?.waba_id
                }
                onClick={() => subscribeAppMutation.mutate()}
                className="self-start inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white transition-colors"
              >
                <Link2 className="h-3.5 w-3.5" />
                {subscribeAppMutation.isPending
                  ? 'Suscribiendo...'
                  : channel?.waba_subscribed
                    ? 'Re-suscribir App al WABA'
                    : 'Suscribir App al WABA'}
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
              <div className="text-[11px] text-slate-300">
                <strong className="text-slate-100">2. Registrar número con PIN (6 dígitos)</strong>
                <p className="text-slate-400 mt-0.5">
                  Ejecuta <code className="text-indigo-300">POST /{'{phone_id}'}/register</code>. El PIN se envía directo a Meta y <strong>nunca</strong> se guarda en Enton Suite.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  disabled={!channel?.has_access_token}
                  value={registerPin}
                  onChange={(e) =>
                    setRegisterPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="PIN de 6 dígitos (elige uno propio)"
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={
                    registerPhoneMutation.isPending ||
                    !channel?.has_access_token ||
                    registerPin.length !== 6
                  }
                  onClick={() => registerPhoneMutation.mutate()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white shrink-0 transition-colors"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {registerPhoneMutation.isPending
                    ? 'Registrando...'
                    : 'Registrar número'}
                </button>
              </div>
            </div>
          </div>

          {activationError && (
            <p
              role="alert"
              className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2"
            >
              {activationError}
            </p>
          )}
        </div>
      )}

      {/* PASO 3: Envío de prueba en vivo */}
      {canManage && channel?.has_access_token && (
        <div className="pt-4 border-t border-slate-800 space-y-3">
          <p className="text-xs font-semibold text-slate-100">
            Paso 3 · Enviar mensaje de prueba real a tu WhatsApp
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Número destino (con código país)
              </label>
              <input
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="Ej. +51999111222"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Tipo de prueba
              </label>
              <select
                value={testMode}
                onChange={(e) =>
                  setTestMode(e.target.value as 'template' | 'text')
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="template">Plantilla (hello_world)</option>
                <option value="text">Texto libre (requiere ventana 24 h)</option>
              </select>
            </div>

            {testMode === 'template' ? (
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Plantilla
                  </label>
                  <input
                    value={testTemplateName}
                    onChange={(e) => setTestTemplateName(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Idioma
                  </label>
                  <input
                    value={testTemplateLang}
                    onChange={(e) => setTestTemplateLang(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Texto
                </label>
                <input
                  value={testBody}
                  onChange={(e) => setTestBody(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            )}

            <button
              type="button"
              disabled={testSendMutation.isPending || !testPhone.trim()}
              onClick={() => testSendMutation.mutate()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              <Send className="h-3.5 w-3.5" />
              {testSendMutation.isPending ? 'Enviando...' : 'Enviar prueba'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
