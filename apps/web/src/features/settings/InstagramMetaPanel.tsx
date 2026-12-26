import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  Instagram,
  KeyRound,
  Link2,
  Lock,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime } from '../../lib/formatters';
import { TenantChannelConfig } from '../../types/api';

interface InstagramMetaPanelProps {
  channel: TenantChannelConfig | null;
  tenantSlug: string;
  apiBase: string;
  canManage: boolean;
}

export const InstagramMetaPanel: React.FC<InstagramMetaPanelProps> = ({
  channel,
  tenantSlug,
  apiBase,
  canManage,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [accountId, setAccountId] = useState(channel?.external_id || '');
  const [displayName, setDisplayName] = useState(
    channel?.display_name || 'Instagram Direct'
  );
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  useEffect(() => {
    setAccountId(channel?.external_id || '');
    setDisplayName(channel?.display_name || 'Instagram Direct');
  }, [channel?.id, channel?.external_id, channel?.display_name]);

  const webhookUrl = `${apiBase}/api/v1/webhooks/instagram/${tenantSlug}`;
  const isConnected =
    channel?.provider === 'META_MESSAGING' && channel?.status === 'connected';

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const verifyMutation = useMutation({
    mutationFn: () =>
      apiClient.verifyInstagramChannel({
        account_id: accountId.trim(),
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
        title: 'Instagram DM conectado en vivo',
        description: res.username
          ? `Cuenta verificada: @${res.username}`
          : `Cuenta verificada (${res.account_id})`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setVerifyError(err.message);
      toast({
        title: 'Meta rechazó la conexión de Instagram',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: () =>
      apiClient.patchSettingsChannel('INSTAGRAM', {
        provider: 'SANDBOX',
        status: 'sandbox',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-channels'] });
      toast({
        title: 'Instagram pasó a modo Sandbox',
        variant: 'success',
      });
    },
  });

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-fuchsia-500/15 border border-fuchsia-500/35 text-fuchsia-400 flex items-center justify-center shrink-0">
            <Instagram className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-100">
                Instagram DM Oficial (Meta Messaging API)
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  isConnected
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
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
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Recibe y responde mensajes directos de Instagram en la misma Bandeja que WhatsApp, con Round-Robin, horario laboral y notificaciones Desktop/Push.
            </p>
          </div>
        </div>

        {isConnected && canManage && (
          <button
            type="button"
            disabled={disconnectMutation.isPending}
            onClick={() => disconnectMutation.mutate()}
            className="self-start sm:self-center px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-300"
          >
            Pasar a Sandbox
          </button>
        )}
      </div>

      {isConnected && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-emerald-300 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Conectado:{' '}
              <strong>
                {channel?.verified_name || channel?.display_name || 'Instagram Direct'}
              </strong>{' '}
              (ID: {channel?.external_id})
            </span>
          </div>
          {channel?.verified_at && (
            <span className="text-[11px] text-emerald-300/80">
              Verificado: {formatDateTime(channel.verified_at)}
            </span>
          )}
        </div>
      )}

      {/* Paso 1: Webhook Meta */}
      <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-fuchsia-400" />
          <h3 className="text-xs font-semibold text-slate-100">
            Paso 1 · Configura el Webhook en Meta Developers (Instagram / Messenger → campo <code className="text-fuchsia-300">messages</code>)
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                Callback URL
              </p>
              <code className="text-[11px] text-indigo-300 break-all">
                {webhookUrl}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyText('ig-url', webhookUrl)}
              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              <Copy className="h-3 w-3" />
              {copiedKey === 'ig-url' ? 'Copiado' : 'Copiar'}
            </button>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                Verify Token
              </p>
              <code className="text-[11px] text-emerald-300 break-all">
                {channel?.verify_token || 'Se genera automáticamente'}
              </code>
            </div>
            {channel?.verify_token && (
              <button
                type="button"
                onClick={() => copyText('ig-verify', channel.verify_token)}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                <Copy className="h-3 w-3" />
                {copiedKey === 'ig-verify' ? 'Copiado' : 'Copiar'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Paso 2: Credenciales cifradas */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!accountId.trim()) return;
          verifyMutation.mutate();
        }}
        className="space-y-3"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-indigo-400" />
          <h3 className="text-xs font-semibold text-slate-100">
            Paso 2 · Credenciales de tu Cuenta Instagram Business / Page ID
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Instagram Account ID / Facebook Page ID *
            </label>
            <input
              required
              disabled={!canManage}
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              placeholder="Ej. 17841405793187218"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Nombre visible en Enton Suite
            </label>
            <input
              disabled={!canManage}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ej. Instagram @tutienda"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Access Token (Instagram / Page Token){' '}
              {channel?.has_access_token && (
                <span className="text-emerald-400">(guardado cifrado)</span>
              )}
            </label>
            <input
              type="password"
              disabled={!canManage}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder={
                channel?.has_access_token
                  ? '•••••••• (déjalo vacío para reutilizar el actual)'
                  : 'EAA... o IGAA...'
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              App Secret (opcional, verifica firma HMAC){' '}
              {channel?.has_app_secret && (
                <span className="text-emerald-400">(guardado)</span>
              )}
            </label>
            <input
              type="password"
              disabled={!canManage}
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              placeholder="Secreto de tu App Meta"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
        </div>

        {verifyError && (
          <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
            {verifyError}
          </p>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            Tokens cifrados con AES-256-GCM en Cloudflare D1.
          </p>
          {canManage && (
            <button
              type="submit"
              disabled={verifyMutation.isPending || !accountId.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              <ShieldCheck className="h-4 w-4" />
              {verifyMutation.isPending
                ? 'Verificando con Meta...'
                : 'Verificar y conectar Instagram DM'}
            </button>
          )}
        </div>
      </form>
    </section>
  );
};
