import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Download,
  MessageSquare,
  Settings,
  Trophy,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useInboxRealtime } from '../../context/InboxRealtimeContext';
import { apiClient } from '../../lib/apiClient';
import {
  canPromptPwaInstall,
  isRunningAsInstalledPwa,
  onPwaInstallAvailabilityChange,
  triggerPwaInstall,
} from '../../lib/pushNotifications';
import { NotificationCategory, UserNotificationItem } from '../../types/api';

function formatRelativeTime(iso: string): string {
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const ts = Date.parse(normalized);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'ahora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `hace ${diffHr} h`;
  const diffDays = Math.floor(diffHr / 24);
  return `hace ${diffDays} d`;
}

function categoryMeta(category: NotificationCategory): {
  icon: React.ComponentType<{ className?: string }>;
  badgeClass: string;
  label: string;
} {
  switch (category) {
    case 'inbox_message':
      return {
        icon: MessageSquare,
        badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
        label: 'Lead',
      };
    case 'sla_breach':
      return {
        icon: AlertTriangle,
        badgeClass: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
        label: 'SLA Urgente',
      };
    case 'order_confirmation':
      return {
        icon: CheckCircle2,
        badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
        label: 'Confirmación',
      };
    case 'automation':
      return {
        icon: Zap,
        badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
        label: 'Automatización',
      };
    case 'deal_won':
      return {
        icon: Trophy,
        badgeClass: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
        label: 'Venta Ganada',
      };
    default:
      return {
        icon: Bell,
        badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
        label: 'Sistema',
      };
  }
}

export const NotificationsBell: React.FC = () => {
  const { activeTenant } = useAuth();
  const inboxRealtime = useInboxRealtime();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [pwaPromptReady, setPwaPromptReady] = useState(() =>
    canPromptPwaInstall()
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  const tenantId = activeTenant?.id ?? null;

  useEffect(() => {
    return onPwaInstallAvailabilityChange(() => {
      setPwaPromptReady(canPromptPwaInstall());
    });
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ['user-notifications', tenantId],
    queryFn: () => apiClient.getNotifications({ limit: 35 }),
    enabled: Boolean(tenantId),
    refetchInterval: inboxRealtime.status === 'live' ? false : 45_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
  });

  // Sincronización instantánea con el WebSocket (Durable Object) sin polling extra
  useEffect(() => {
    if (!tenantId) return;
    return inboxRealtime.subscribe((evt) => {
      if (
        evt.type === 'message_inbound' ||
        evt.type === 'conversation_updated'
      ) {
        qc.invalidateQueries({ queryKey: ['user-notifications', tenantId] });
      }
    });
  }, [inboxRealtime, qc, tenantId]);

  // Cerrar dropdown al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiClient.markNotificationRead(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['user-notifications', tenantId] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => apiClient.markAllNotificationsRead(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['user-notifications', tenantId] });
    },
  });

  if (!tenantId) return null;

  const notifications = data?.notifications ?? [];
  const unreadCount = data?.unread_count ?? 0;
  const visibleItems =
    filterMode === 'unread'
      ? notifications.filter((n) => !n.is_read)
      : notifications;
  const hasHighUnread = notifications.some(
    (n) => !n.is_read && n.priority === 'high'
  );

  const handleOpenItem = (item: UserNotificationItem) => {
    if (!item.is_read) {
      markReadMutation.mutate(item.id);
    }
    setOpen(false);
    if (item.action_url) {
      navigate(item.action_url);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={
          unreadCount > 0
            ? `Notificaciones (${unreadCount} sin leer)`
            : 'Notificaciones'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Centro de Notificaciones"
        className={`relative h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-colors ${
          open
            ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-300'
            : 'bg-slate-900 border-slate-800 hover:border-indigo-500/50 text-slate-300'
        }`}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span
            className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center shadow ${
              hasHighUnread
                ? 'bg-rose-500 text-white'
                : 'bg-indigo-500 text-white'
            }`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Centro de notificaciones"
          className="fixed sm:absolute right-3 sm:right-0 top-14 sm:top-11 z-50 w-[calc(100vw-24px)] sm:w-[390px] max-w-[420px] rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl overflow-hidden flex flex-col"
        >
          {/* Cabecera */}
          <div className="px-4 py-3 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold text-slate-100">
                  Notificaciones
                </h2>
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                    {unreadCount} nueva{unreadCount === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Leads, alertas SLA y automatizaciones
              </p>
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={markAllReadMutation.isPending}
                  onClick={() => markAllReadMutation.mutate()}
                  title="Marcar todas como leídas"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/15 transition-colors"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Leídas</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/settings/notifications');
                }}
                title="Configurar notificaciones y alertas Push"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Filtros rápidos + banner opcional instalar PWA */}
          <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2 bg-slate-950/90">
            <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  filterMode === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Todas ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  filterMode === 'unread'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                No leídas ({unreadCount})
              </button>
            </div>

            {pwaPromptReady && !isRunningAsInstalledPwa() && (
              <button
                type="button"
                onClick={() => void triggerPwaInstall()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors"
              >
                <Download className="h-3 w-3" />
                Instalar App
              </button>
            )}
          </div>

          {/* Lista de notificaciones */}
          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-800/70">
            {isLoading ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Cargando alertas...
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Bell className="h-7 w-7 text-slate-600 mx-auto" />
                <p className="text-xs font-medium text-slate-300">
                  {filterMode === 'unread'
                    ? '¡Al día! No tienes notificaciones sin leer.'
                    : 'Aún no hay notificaciones registradas.'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Aquí aparecerán tus leads entrantes, confirmaciones, alertas SLA y automatizaciones según tus preferencias.
                </p>
              </div>
            ) : (
              visibleItems.map((item) => {
                const meta = categoryMeta(item.category);
                const Icon = meta.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenItem(item)}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors hover:bg-slate-900/90 ${
                      !item.is_read ? 'bg-indigo-500/[0.06]' : ''
                    }`}
                  >
                    <span
                      className={`mt-0.5 h-8 w-8 rounded-xl border flex items-center justify-center shrink-0 ${meta.badgeClass}`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          {meta.label}
                        </span>
                        <span className="text-[10px] text-slate-500 shrink-0">
                          {formatRelativeTime(item.created_at)}
                        </span>
                      </div>
                      <p
                        className={`text-xs mt-0.5 leading-snug ${
                          !item.is_read
                            ? 'font-semibold text-slate-100'
                            : 'font-medium text-slate-300'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2 leading-snug">
                        {item.body}
                      </p>
                    </div>
                    {!item.is_read && (
                      <span
                        aria-hidden="true"
                        className="mt-2 h-2 w-2 rounded-full bg-indigo-400 shrink-0"
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Pie */}
          <div className="px-3.5 py-2.5 border-t border-slate-800 bg-slate-900/80 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500">
              {data?.push_devices_count
                ? `Push activo en ${data.push_devices_count} disp.`
                : 'Push móvil/PC desactivado'}
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/settings/notifications');
              }}
              className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              Configurar alertas →
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
