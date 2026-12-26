import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../lib/apiClient';
import { getTenantEnabledModules } from '../lib/modules';
import type { InboxRealtimeEvent } from '../types/api';
import { useAuth } from './AuthContext';

export type RealtimeStatus = 'live' | 'connecting' | 'fallback';

type EventListener = (event: InboxRealtimeEvent) => void;

interface InboxRealtimeContextValue {
  status: RealtimeStatus;
  soundEnabled: boolean;
  toggleSound: () => void;
  subscribe: (listener: EventListener) => () => void;
}

const SOUND_STORAGE_KEY = 'enton_inbox_sound_enabled';

const InboxRealtimeContext = createContext<InboxRealtimeContextValue>({
  status: 'fallback',
  soundEnabled: true,
  toggleSound: () => undefined,
  subscribe: () => () => undefined,
});

function playInboundChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now); // D5
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.11); // A5
    gain1.gain.setValueAtTime(0.0001, now);
    gain1.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.24);
    osc1.onended = () => {
      void ctx.close().catch(() => undefined);
    };
  } catch {
    // Autoplay policy o entorno sin AudioContext: degradar silenciosamente
  }
}

function buildWebSocketUrl(ticket: string): string {
  const base = apiClient.baseUrl.trim();
  const origin =
    base && /^https?:\/\//i.test(base)
      ? base.replace(/\/$/, '')
      : window.location.origin;
  const wsOrigin = origin.replace(/^http/i, 'ws');
  return `${wsOrigin}/api/v1/inbox/ws?ticket=${encodeURIComponent(ticket)}`;
}

export const InboxRealtimeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const qc = useQueryClient();
  const { user, activeTenant } = useAuth();
  const tenantId = activeTenant?.id ?? null;
  const inboxEnabled =
    Boolean(user) &&
    Boolean(tenantId) &&
    getTenantEnabledModules(activeTenant).has('inbox');

  const [status, setStatus] = useState<RealtimeStatus>('fallback');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(SOUND_STORAGE_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const listenersRef = useRef<Set<EventListener>>(new Set());

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage quota errors
      }
      if (next) {
        playInboundChime();
      }
      return next;
    });
  }, []);

  const subscribe = useCallback((listener: EventListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!inboxEnabled || !tenantId) {
      setStatus('fallback');
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let unreadDebounceTimer: number | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (unreadDebounceTimer !== null) {
        window.clearTimeout(unreadDebounceTimer);
        unreadDebounceTimer = null;
      }
    };

    const scheduleUnreadRefresh = () => {
      if (unreadDebounceTimer !== null) return;
      unreadDebounceTimer = window.setTimeout(async () => {
        unreadDebounceTimer = null;
        if (disposed) return;
        try {
          const unread = await apiClient.getInboxUnreadCount();
          if (!disposed) {
            qc.setQueryData(['inbox-unread-count', tenantId], unread);
          }
        } catch {
          // ignore transient errors
        }
      }, 400);
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      attempt++;
      const delays = [1500, 3000, 6000, 15000, 30000];
      const delay = delays[Math.min(attempt - 1, delays.length - 1)];
      setStatus(attempt >= 2 ? 'fallback' : 'connecting');
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed) return;
      if (typeof WebSocket === 'undefined') {
        setStatus('fallback');
        return;
      }

      if (attempt === 0) {
        setStatus('connecting');
      }

      try {
        const ticketRes = await apiClient.getInboxRealtimeTicket();
        if (disposed) return;
        if (!ticketRes.ws_enabled || !ticketRes.ticket) {
          setStatus('fallback');
          return;
        }

        const socket = new WebSocket(buildWebSocketUrl(ticketRes.ticket));
        ws = socket;

        socket.onopen = () => {
          if (disposed || ws !== socket) {
            socket.close();
            return;
          }
          attempt = 0;
          setStatus('live');

          // Ping cada 30 s: Cloudflare Edge responde 'pong' sin despertar el Durable Object ($0)
          if (pingTimer !== null) window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              try {
                socket.send('ping');
              } catch {
                // ignore
              }
            }
          }, 30_000);
        };

        socket.onmessage = (evt) => {
          if (disposed) return;
          if (typeof evt.data !== 'string' || evt.data === 'pong') return;
          let parsed: Partial<Omit<InboxRealtimeEvent, 'type'>> & {
            type?: string;
          };
          try {
            parsed = JSON.parse(evt.data);
          } catch {
            return;
          }
          if (!parsed.type || parsed.type === 'connected') return;

          const event = parsed as InboxRealtimeEvent;
          if (event.type === 'message_inbound' && soundEnabledRef.current) {
            playInboundChime();
          }

          if (
            event.type === 'message_inbound' ||
            event.type === 'conversation_read' ||
            event.type === 'conversation_updated'
          ) {
            scheduleUnreadRefresh();
          }

          for (const listener of listenersRef.current) {
            try {
              listener(event);
            } catch {
              // protect other listeners
            }
          }
        };

        socket.onerror = () => {
          if (disposed || ws !== socket) return;
          try {
            socket.close();
          } catch {
            // ignore
          }
        };

        socket.onclose = () => {
          if (disposed || ws !== socket) return;
          ws = null;
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          scheduleReconnect();
        };
      } catch {
        scheduleReconnect();
      }
    };

    const handleOnlineOrVisible = () => {
      if (disposed) return;
      if (
        document.visibilityState === 'visible' &&
        (!ws || ws.readyState === WebSocket.CLOSED)
      ) {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        attempt = 0;
        void connect();
      }
    };

    window.addEventListener('online', handleOnlineOrVisible);
    document.addEventListener('visibilitychange', handleOnlineOrVisible);
    void connect();

    return () => {
      disposed = true;
      clearTimers();
      window.removeEventListener('online', handleOnlineOrVisible);
      document.removeEventListener('visibilitychange', handleOnlineOrVisible);
      if (ws) {
        const closing = ws;
        ws = null;
        try {
          closing.close(1000, 'tenant_or_unmount');
        } catch {
          // ignore
        }
      }
    };
  }, [inboxEnabled, tenantId, qc]);

  const value = useMemo<InboxRealtimeContextValue>(
    () => ({
      status,
      soundEnabled,
      toggleSound,
      subscribe,
    }),
    [status, soundEnabled, toggleSound, subscribe]
  );

  return (
    <InboxRealtimeContext.Provider value={value}>
      {children}
    </InboxRealtimeContext.Provider>
  );
};

export function useInboxRealtime(): InboxRealtimeContextValue {
  return useContext(InboxRealtimeContext);
}
