import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Download,
  Laptop,
  MessageSquare,
  Send,
  Smartphone,
  Trophy,
  Volume2,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { isGrowthStandaloneTenant } from '../../lib/modules';
import {
  canPromptPwaInstall,
  getCurrentPushSubscription,
  isRunningAsInstalledPwa,
  isWebPushSupported,
  onPwaInstallAvailabilityChange,
  subscribeCurrentDeviceToPush,
  triggerPwaInstall,
  unsubscribeCurrentDeviceFromPush,
} from '../../lib/pushNotifications';
import {
  InboxNotificationScope,
  UserNotificationPreferences,
} from '../../types/api';

const INBOX_SCOPE_OPTIONS: Array<{
  value: InboxNotificationScope;
  title: string;
  description: string;
  recommended?: boolean;
}> = [
  {
    value: 'assigned_only',
    title: 'Solo leads que me hablan a mí',
    description:
      'Te avisa únicamente cuando escribe un cliente cuyas conversaciones están asignadas a tu usuario.',
  },
  {
    value: 'assigned_and_unassigned',
    title: 'Mis leads + chats nuevos sin asignar',
    description:
      'Recibes avisos de tus propios chats y también cuando entra un lead nuevo sin asesor asignado.',
    recommended: true,
  },
  {
    value: 'all',
    title: 'Todos los leads en general',
    description:
      'Recibe notificaciones de cualquier conversación del negocio (respetando la privacidad anti-fuga si aplica).',
  },
  {
    value: 'none',
    title: 'Silenciar avisos de chats',
    description:
      'No te notificará por mensajes entrantes de la bandeja; seguirás viendo solo tus alertas importantes activas.',
  },
];

export const NotificationPreferencesPanel: React.FC = () => {
  const { activeTenant } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const isGrowthStandalone = isGrowthStandaloneTenant(activeTenant);

  const [browserSubEndpoint, setBrowserSubEndpoint] = useState<string | null>(
    null
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [pwaPromptReady, setPwaPromptReady] = useState(() =>
    canPromptPwaInstall()
  );
  const [installedPwa, setInstalledPwa] = useState(() =>
    isRunningAsInstalledPwa()
  );

  const pushSupported = isWebPushSupported();
  const notificationPermission =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'default';

  const { data, isLoading } = useQuery({
    queryKey: ['notification-preferences', activeTenant?.id],
    queryFn: apiClient.getNotificationPreferences,
    enabled: Boolean(activeTenant?.id),
  });

  useEffect(() => {
    void getCurrentPushSubscription().then((sub) => {
      setBrowserSubEndpoint(sub?.endpoint ?? null);
    });
    return onPwaInstallAvailabilityChange(() => {
      setPwaPromptReady(canPromptPwaInstall());
      setInstalledPwa(isRunningAsInstalledPwa());
    });
  }, []);

  const updatePrefsMutation = useMutation({
    mutationFn: (patch: Partial<UserNotificationPreferences>) =>
      apiClient.patchNotificationPreferences(patch),
    onSuccess: () => {
      qc.invalidateQueries({
        queryKey: ['notification-preferences', activeTenant?.id],
      });
      qc.invalidateQueries({
        queryKey: ['user-notifications', activeTenant?.id],
      });
      toast({
        title: 'Preferencias de notificación guardadas',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudieron guardar los cambios',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const testNotifMutation = useMutation({
    mutationFn: apiClient.sendTestNotification,
    onSuccess: (res) => {
      qc.invalidateQueries({
        queryKey: ['user-notifications', activeTenant?.id],
      });
      toast({
        title: 'Notificación de prueba enviada',
        description:
          res.push_devices > 0
            ? `Enviada a la campana Desktop y a ${res.push_sent}/${res.push_devices} dispositivo(s) Push.`
            : 'Revisa la campana arriba a la derecha. Activa Push abajo si también la quieres con el navegador minimizado.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Error al enviar prueba',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const handleToggleDevicePush = async () => {
    setPushBusy(true);
    try {
      if (browserSubEndpoint) {
        await unsubscribeCurrentDeviceFromPush();
        setBrowserSubEndpoint(null);
        qc.invalidateQueries({
          queryKey: ['notification-preferences', activeTenant?.id],
        });
        qc.invalidateQueries({
          queryKey: ['user-notifications', activeTenant?.id],
        });
        toast({
          title: 'Push desactivado en este dispositivo',
          variant: 'success',
        });
      } else {
        const res = await subscribeCurrentDeviceToPush();
        setBrowserSubEndpoint(res.endpoint);
        qc.invalidateQueries({
          queryKey: ['notification-preferences', activeTenant?.id],
        });
        qc.invalidateQueries({
          queryKey: ['user-notifications', activeTenant?.id],
        });
        toast({
          title: 'Push activado correctamente',
          description: `Dispositivo vinculado: ${res.device_label}`,
          variant: 'success',
        });
      }
    } catch (err) {
      toast({
        title: 'No se pudo activar Web Push',
        description: (err as Error).message,
        variant: 'error',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleInstallPwa = async () => {
    const outcome = await triggerPwaInstall();
    if (outcome === 'accepted') {
      setInstalledPwa(true);
      toast({
        title: 'Enton Suite instalada como App',
        description: 'Ahora puedes abrirla desde tu pantalla de inicio o escritorio.',
        variant: 'success',
      });
    }
  };

  if (isLoading || !data) {
    return (
      <div className="p-8 rounded-2xl border border-slate-800 bg-slate-900/70 text-center text-xs text-slate-400">
        Cargando preferencias de notificaciones...
      </div>
    );
  }

  const prefs = data.preferences;
  const subscriptions = data.subscriptions;

  return (
    <div className="space-y-6">
      {/* 1. SECCIÓN DE LEADS / CONVERSACIONES (SOLO CRM ENTON SUITE O RESUMEN GENERAL) */}
      {!isGrowthStandalone && (
        <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-start gap-2.5">
              <span className="h-9 w-9 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 flex items-center justify-center shrink-0">
                <MessageSquare className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Notificaciones de Leads y Mensajes (WhatsApp / Instagram / Web)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Elige si quieres que te aparezcan solo los leads que te hablan a ti, también los nuevos sin asignar, o todos los chats en general.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {INBOX_SCOPE_OPTIONS.map((opt) => {
              const selected = prefs.inbox_scope === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={updatePrefsMutation.isPending}
                  onClick={() =>
                    updatePrefsMutation.mutate({ inbox_scope: opt.value })
                  }
                  className={`text-left p-3.5 rounded-xl border transition-all ${
                    selected
                      ? 'bg-indigo-500/15 border-indigo-500 ring-1 ring-indigo-500/30'
                      : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">
                      {opt.title}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {opt.recommended && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Recomendado
                        </span>
                      )}
                      <span
                        className={`h-4 w-4 rounded-full border-2 flex items-center justify-center ${
                          selected
                            ? 'border-indigo-400 bg-indigo-500'
                            : 'border-slate-600'
                        }`}
                      >
                        {selected && (
                          <span className="h-1.5 w-1.5 rounded-full bg-white" />
                        )}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. NOTIFICACIONES IMPORTANTES Y AUTOMATIZACIONES */}
      <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
        <div className="flex items-start gap-2.5">
          <span className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
            <Zap className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Notificaciones Importantes y Automatizaciones
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Activa o desactiva alertas críticas de tu operación y de los Flujos de Trabajo que configures.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Automatizaciones / Workflows */}
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Zap className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100">
                  Automatizaciones (Flujos de Trabajo)
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Cuando un flujo personalizado dispara la acción «Notificar al equipo».
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={updatePrefsMutation.isPending}
              onClick={() =>
                updatePrefsMutation.mutate({
                  notify_automations: !prefs.notify_automations,
                })
              }
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                prefs.notify_automations
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {prefs.notify_automations ? 'Activo' : 'Silenciado'}
            </button>
          </div>

          {!isGrowthStandalone && (
            <>
              {/* Auto-confirmaciones y Vouchers */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100">
                      Confirmaciones de Envío y Vouchers
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Cuando un cliente llena su link `/confirm` o sube su comprobante Yape/Plin.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={updatePrefsMutation.isPending}
                  onClick={() =>
                    updatePrefsMutation.mutate({
                      notify_order_confirmations:
                        !prefs.notify_order_confirmations,
                    })
                  }
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    prefs.notify_order_confirmations
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {prefs.notify_order_confirmations ? 'Activo' : 'Silenciado'}
                </button>
              </div>

              {/* SLA vencido */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100">
                      Alertas de SLA Vencido
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Cuando un chat supera el límite de minutos sin responder o se reasigna.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={updatePrefsMutation.isPending}
                  onClick={() =>
                    updatePrefsMutation.mutate({
                      notify_sla_breach: !prefs.notify_sla_breach,
                    })
                  }
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    prefs.notify_sla_breach
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {prefs.notify_sla_breach ? 'Activo' : 'Silenciado'}
                </button>
              </div>

              {/* Ventas Ganadas */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Trophy className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100">
                      Ventas Ganadas
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Cuando un asesor cierra una nueva oportunidad ganada en el embudo.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={updatePrefsMutation.isPending}
                  onClick={() =>
                    updatePrefsMutation.mutate({
                      notify_deals_won: !prefs.notify_deals_won,
                    })
                  }
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    prefs.notify_deals_won
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {prefs.notify_deals_won ? 'Activo' : 'Silenciado'}
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* 3. CANALES DE ENTREGA: DESKTOP BELL, WEB PUSH ($0) Y APP INSTALABLE (PWA) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <span className="h-9 w-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0">
                <BellRing className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Escritorio y Notificaciones Push (Celular / PC)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Recibe avisos en la campana superior y también notificaciones nativas del sistema operativo aunque minimices la ventana.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Bell className="h-4 w-4 text-indigo-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-100">
                    Campana en Escritorio y Móvil
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Historial persistente en la barra superior
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={updatePrefsMutation.isPending}
                onClick={() =>
                  updatePrefsMutation.mutate({
                    in_app_enabled: !prefs.in_app_enabled,
                  })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  prefs.in_app_enabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {prefs.in_app_enabled ? 'Activo' : 'Desactivado'}
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Laptop className="h-4 w-4 text-sky-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-100">
                    Push en segundo plano (Web Push VAPID)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Notificaciones en Windows, Mac, Android y iPhone PWA
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={updatePrefsMutation.isPending}
                onClick={() =>
                  updatePrefsMutation.mutate({
                    desktop_push_enabled: !prefs.desktop_push_enabled,
                  })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  prefs.desktop_push_enabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {prefs.desktop_push_enabled ? 'Activo' : 'Desactivado'}
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Volume2 className="h-4 w-4 text-emerald-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-100">
                    Sonido de alerta en la Bandeja
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Timbre suave al entrar un nuevo mensaje
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={updatePrefsMutation.isPending}
                onClick={() =>
                  updatePrefsMutation.mutate({
                    sound_enabled: !prefs.sound_enabled,
                  })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  prefs.sound_enabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {prefs.sound_enabled ? 'Con sonido' : 'Silencio'}
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!pushSupported || pushBusy}
              onClick={() => void handleToggleDevicePush()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${
                browserSubEndpoint
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {browserSubEndpoint ? (
                <>
                  <BellOff className="h-3.5 w-3.5" />
                  Desactivar Push en este equipo
                </>
              ) : (
                <>
                  <BellRing className="h-3.5 w-3.5" />
                  {pushBusy ? 'Vinculando...' : 'Activar Push en este dispositivo'}
                </>
              )}
            </button>

            <button
              type="button"
              disabled={testNotifMutation.isPending}
              onClick={() => testNotifMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5 text-sky-400" />
              {testNotifMutation.isPending
                ? 'Enviando...'
                : 'Enviar notificación de prueba'}
            </button>
          </div>

          {notificationPermission === 'denied' && (
            <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
              El permiso de notificaciones está bloqueado en tu navegador. Haz clic en el ícono de candado/ajustes junto a la URL para permitir notificaciones de Enton Suite.
            </p>
          )}

          {subscriptions.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Dispositivos vinculados ({subscriptions.length})
              </p>
              {subscriptions.map((sub) => (
                <div
                  key={sub.id}
                  className="px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="text-slate-200 font-medium truncate">
                    {sub.device_label}
                    {sub.endpoint === browserSubEndpoint ? ' (este equipo)' : ''}
                  </span>
                  <span
                    className={
                      sub.last_error ? 'text-rose-400' : 'text-emerald-400'
                    }
                  >
                    {sub.last_error ? 'Revisar' : 'Activo'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* TARJETA PWA INSTALABLE (ANDROID / IPHONE / ESCRITORIO) */}
        <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="h-9 w-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                <Smartphone className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Instalar Enton Suite como App (PWA)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Úsala a pantalla completa sin barras del navegador en Android, iPhone, Windows o Mac — sin tiendas ni comisiones.
                </p>
              </div>
            </div>

            <div className="space-y-2 text-[11px] text-slate-300">
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                <p className="font-semibold text-slate-100">
                  Android y Escritorio (Chrome / Edge)
                </p>
                <p className="text-slate-400">
                  Presiona el botón «Instalar App ahora» abajo o el ícono de instalación en la barra de dirección del navegador.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                <p className="font-semibold text-slate-100">
                  iPhone / iPad (Safari iOS 16.4+)
                </p>
                <p className="text-slate-400">
                  Toca el botón <strong>Compartir</strong> (cuadrado con flecha) → <strong>«Agregar a inicio»</strong>. Luego abre la app desde tu pantalla de inicio y activa Push aquí para recibir avisos nativos.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800">
            {installedPwa ? (
              <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Estás usando Enton Suite en modo App instalada
              </div>
            ) : pwaPromptReady ? (
              <button
                type="button"
                onClick={() => void handleInstallPwa()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow-sm transition-colors"
              >
                <Download className="h-4 w-4" />
                Instalar Enton Suite en este dispositivo
              </button>
            ) : (
              <p className="text-[11px] text-slate-400">
                Si ya la instalaste o estás en Safari iOS, ábrela desde tu pantalla de inicio. En Chrome/Edge desktop también puedes usar el menú del navegador → «Instalar Enton Suite».
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
