import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime } from '../../lib/formatters';

interface MetaGrowthConfigPanelProps {
  canManage: boolean;
  currency: string;
}

export const MetaGrowthConfigPanel: React.FC<MetaGrowthConfigPanelProps> = ({
  canManage,
  currency,
}) => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const { data, isLoading } = useQuery({
    queryKey: ['growth-meta-config'],
    queryFn: apiClient.getGrowthMetaConfig,
  });

  const cfg = data?.config;

  // Card 1: Meta Conversions API (CAPI)
  const [pixelId, setPixelId] = useState('');
  const [capiToken, setCapiToken] = useState('');
  const [testEventCode, setTestEventCode] = useState('');
  const [testValue, setTestValue] = useState('99');
  const [capiError, setCapiError] = useState<string | null>(null);

  // Card 2: Meta Marketing API (Ads Insights)
  const [adAccountId, setAdAccountId] = useState('');
  const [adsToken, setAdsToken] = useState('');
  const [datePreset, setDatePreset] = useState<
    'last_7d' | 'last_30d' | 'this_month'
  >('last_30d');
  const [adsError, setAdsError] = useState<string | null>(null);

  useEffect(() => {
    if (!cfg) return;
    setPixelId(cfg.pixel_id || '');
    setTestEventCode(cfg.capi_test_event_code || '');
    setAdAccountId(cfg.ad_account_id || '');
  }, [cfg?.pixel_id, cfg?.capi_test_event_code, cfg?.ad_account_id]);

  const invalidateMetaQueries = () => {
    qc.invalidateQueries({ queryKey: ['growth-meta-config'] });
    qc.invalidateQueries({ queryKey: ['growth-capi'] });
    qc.invalidateQueries({ queryKey: ['growth-creatives'] });
    qc.invalidateQueries({ queryKey: ['growth-overview'] });
    qc.invalidateQueries({ queryKey: ['growth-recommendations'] });
    qc.invalidateQueries({ queryKey: ['growth-recommendations-count'] });
  };

  const verifyCapiMutation = useMutation({
    mutationFn: () =>
      apiClient.verifyGrowthMetaCapi({
        pixel_id: pixelId.trim(),
        access_token: capiToken.trim() || undefined,
        test_event_code: testEventCode.trim() || null,
      }),
    onSuccess: (res) => {
      setCapiError(null);
      setCapiToken('');
      invalidateMetaQueries();
      toast({
        title: 'Meta Conversions API conectado',
        description: res.pixel_name
          ? `Pixel verificado: ${res.pixel_name} (${res.pixel_id}).`
          : `Pixel ${res.pixel_id} activo con token cifrado AES-256-GCM.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setCapiError(err.message);
      toast({
        title: 'Meta rechazó el Pixel o Token',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const testCapiMutation = useMutation({
    mutationFn: () =>
      apiClient.testGrowthMetaCapi({
        value: Number(testValue) || 99,
        test_event_code: testEventCode.trim() || null,
      }),
    onSuccess: (res) => {
      setCapiError(null);
      invalidateMetaQueries();
      toast({
        title: 'Purchase de prueba aceptado por Meta',
        description: res.fbtrace_id
          ? `fbtrace_id: ${res.fbtrace_id} · Recibidos: ${res.events_received ?? 1}`
          : 'Revisa Events Manager → Probar eventos.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setCapiError(err.message);
      toast({
        title: 'Error enviando evento de prueba CAPI',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const toggleMetaFlagsMutation = useMutation({
    mutationFn: (patch: {
      capi_enabled?: boolean;
      ads_sync_enabled?: boolean;
      capi_test_event_code?: string | null;
    }) => apiClient.patchGrowthMetaConfig(patch),
    onSuccess: (_res, vars) => {
      invalidateMetaQueries();
      if (vars.capi_enabled !== undefined) {
        toast({
          title: vars.capi_enabled
            ? 'Envío automático CAPI reactivado'
            : 'Envío automático CAPI pausado',
          variant: 'info',
        });
      } else if (vars.ads_sync_enabled !== undefined) {
        toast({
          title: vars.ads_sync_enabled
            ? 'Cron diario de Meta Ads activado (02:00 AM PET)'
            : 'Cron diario de Meta Ads pausado',
          variant: 'info',
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo actualizar el estado',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const verifyAdsMutation = useMutation({
    mutationFn: () =>
      apiClient.verifyGrowthMetaAds({
        ad_account_id: adAccountId.trim(),
        access_token: adsToken.trim() || undefined,
      }),
    onSuccess: (res) => {
      setAdsError(null);
      setAdsToken('');
      invalidateMetaQueries();
      toast({
        title: 'Cuenta publicitaria Meta Ads verificada',
        description: `${res.account_name || res.ad_account_id} (${res.currency}) lista para sincronizar.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setAdsError(err.message);
      toast({
        title: 'Meta rechazó la cuenta publicitaria',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const syncAdsMutation = useMutation({
    mutationFn: () => apiClient.syncGrowthMetaAds(datePreset),
    onSuccess: (res) => {
      setAdsError(null);
      invalidateMetaQueries();
      toast({
        title: `${res.synced_ads} anuncio(s) sincronizados desde Meta Ads`,
        description: `Gasto: ${res.total_spend.toFixed(2)} ${cfg?.ads_currency || currency} · ${res.total_purchases} compras${
          res.recommendations_generated > 0
            ? ` · ${res.recommendations_generated} recomendación(es) nueva(s)`
            : ''
        }.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      setAdsError(err.message);
      toast({
        title: 'Falló la sincronización de Meta Ads',
        description: err.message,
        variant: 'error',
      });
    },
  });

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="h-56 rounded-2xl bg-slate-900/60 border border-slate-800 animate-pulse" />
        <div className="h-56 rounded-2xl bg-slate-900/60 border border-slate-800 animate-pulse" />
      </div>
    );
  }

  const capiConnected = Boolean(cfg?.capi_enabled && cfg?.pixel_id && cfg?.has_capi_token);
  const adsConnected = Boolean(cfg?.ad_account_id && cfg?.has_ads_token);
  const hasTestCode = Boolean(testEventCode.trim());
  const apiVer = cfg?.meta_api_version || 'v27.0';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* CARD 1: META CONVERSIONS API (CAPI SERVER-SIDE) */}
      <section className="surface-card rounded-2xl border border-indigo-500/30 bg-slate-900/85 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Activity className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-100">
                Meta Conversions API · Business Messaging ({apiVer})
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  capiConnected
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                {capiConnected ? (
                  <>
                    <Wifi className="h-3 w-3" /> En vivo
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3 w-3" /> Solo local
                  </>
                )}
              </span>
              {cfg?.secrets_encrypted && cfg.has_capi_token && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  <Lock className="h-2.5 w-2.5" /> Cifrado AES-256-GCM
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Al mover un negocio a <strong>Ganado</strong>, si el lead llegó por anuncio Click-to-WhatsApp enviamos el{' '}
              <code className="text-emerald-300">Purchase</code> como{' '}
              <code className="text-indigo-300">business_messaging</code> (canal{' '}
              <code className="text-indigo-300">whatsapp</code>) con su{' '}
              <code className="text-emerald-300">ctwa_clid</code> sin hashear para que Meta atribuya la venta al anuncio exacto y baje tu CPA.
            </p>
            <div className="pt-1 flex items-center gap-2 flex-wrap">
              <StatusBadge
                label={
                  cfg?.whatsapp_waba_id
                    ? `WhatsApp CTWA listo · WABA ${cfg.whatsapp_waba_id}`
                    : 'Falta WABA ID en Configuración → Canales'
                }
                variant={cfg?.whatsapp_waba_id ? 'emerald' : 'amber'}
              />
            </div>
          </div>

          {canManage && cfg?.pixel_id && cfg.has_capi_token && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 shrink-0 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(cfg.capi_enabled)}
                disabled={toggleMetaFlagsMutation.isPending}
                onChange={(e) =>
                  toggleMetaFlagsMutation.mutate({
                    capi_enabled: e.target.checked,
                  })
                }
                className="rounded border-slate-700 bg-slate-950 text-indigo-500 focus:ring-indigo-500"
              />
              Activo
            </label>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            verifyCapiMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Pixel / Dataset ID *
              </label>
              <input
                required
                disabled={!canManage}
                value={pixelId}
                onChange={(e) => setPixelId(e.target.value)}
                placeholder="Ej. 123456789012345"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Test Event Code (opcional)
              </label>
              <input
                disabled={!canManage}
                value={testEventCode}
                onChange={(e) => setTestEventCode(e.target.value)}
                placeholder="Ej. TEST48291 (dejar vacío en prod)"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              System User Access Token (Meta Events Manager)
              {cfg?.has_capi_token && (
                <span className="ml-2 text-emerald-400 font-medium">
                  · Guardado (déjalo vacío para conservarlo)
                </span>
              )}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              disabled={!canManage}
              value={capiToken}
              onChange={(e) => setCapiToken(e.target.value)}
              placeholder={
                cfg?.has_capi_token
                  ? '••••••••••••••••••••••••••••'
                  : 'EAA...'
              }
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600"
            />
          </div>

          {(capiError || cfg?.last_capi_error) && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-[11px] text-rose-300">
              {capiError || cfg?.last_capi_error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="submit"
              disabled={!canManage || verifyCapiMutation.isPending || !pixelId.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {verifyCapiMutation.isPending
                ? 'Verificando...'
                : 'Verificar y Activar CAPI'}
            </button>

            <div className="flex flex-col items-end gap-1">
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  step="1"
                  disabled={
                    !canManage ||
                    !cfg?.pixel_id ||
                    !cfg?.has_capi_token ||
                    !hasTestCode
                  }
                  value={testValue}
                  onChange={(e) => setTestValue(e.target.value)}
                  aria-label="Valor de prueba Purchase"
                  className="w-20 px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums disabled:opacity-40"
                />
                <button
                  type="button"
                  disabled={
                    !canManage ||
                    !cfg?.pixel_id ||
                    !cfg?.has_capi_token ||
                    !hasTestCode ||
                    testCapiMutation.isPending
                  }
                  title={
                    !cfg?.pixel_id || !cfg?.has_capi_token
                      ? 'Primero verifica y guarda tu Pixel ID y Token.'
                      : !hasTestCode
                        ? 'Ingresa un Test Event Code de Events Manager para habilitar la compra de prueba sin ensuciar el píxel real.'
                        : 'Enviar evento Purchase de prueba a Events Manager'
                  }
                  onClick={() => testCapiMutation.mutate()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 border border-indigo-500/40 hover:bg-indigo-500/10 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-indigo-300 transition-colors"
                >
                  <Send className="h-3.5 w-3.5" />
                  {testCapiMutation.isPending
                    ? 'Enviando...'
                    : `Enviar Purchase de prueba (${currency})`}
                </button>
              </div>
              {(!cfg?.pixel_id || !cfg?.has_capi_token || !hasTestCode) && (
                <p className="text-[10px] text-amber-300/90">
                  {!cfg?.pixel_id || !cfg?.has_capi_token
                    ? 'Guarda Pixel/Token e ingresa Test Event Code para probar.'
                    : 'Bloqueado sin Test Event Code para no ensuciar tu píxel real.'}
                </p>
              )}
            </div>
          </div>
        </form>

        {cfg?.last_capi_sent_at && (
          <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Último evento aceptado por Meta
            </span>
            <span className="tabular-nums">
              {formatDateTime(cfg.last_capi_sent_at)}
            </span>
          </div>
        )}
      </section>

      {/* CARD 2: META MARKETING API (ADS INSIGHTS + CRON DIARIO) */}
      <section className="surface-card rounded-2xl border border-emerald-500/30 bg-slate-900/85 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <BarChart3 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-100">
                Meta Marketing API · Ads + Cron Diario ({apiVer})
              </h2>
              <StatusBadge
                label={adsConnected ? 'Cuenta conectada' : 'Sin conectar'}
                variant={adsConnected ? 'emerald' : 'slate'}
              />
            </div>
            <p className="text-xs text-slate-400">
              Importa gasto real, impresiones, clics, compras y ROAS por anuncio para alimentar{' '}
              <strong>Anuncios y Videos</strong> y generar alertas P3/P4 automáticamente.
            </p>
          </div>

          {canManage && adsConnected && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 shrink-0 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(cfg?.ads_sync_enabled)}
                disabled={toggleMetaFlagsMutation.isPending}
                onChange={(e) =>
                  toggleMetaFlagsMutation.mutate({
                    ads_sync_enabled: e.target.checked,
                  })
                }
                className="rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
              />
              Cron 02:00 AM
            </label>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            verifyAdsMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Ad Account ID *
              </label>
              <input
                required
                disabled={!canManage}
                value={adAccountId}
                onChange={(e) => setAdAccountId(e.target.value)}
                placeholder="Ej. act_1234567890"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Ventana de sincronización manual
              </label>
              <select
                value={datePreset}
                onChange={(e) =>
                  setDatePreset(
                    e.target.value as 'last_7d' | 'last_30d' | 'this_month'
                  )
                }
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              >
                <option value="last_7d">Últimos 7 días</option>
                <option value="last_30d">Últimos 30 días</option>
                <option value="this_month">Mes actual</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Token Marketing API (opcional — reutiliza el token CAPI si lo dejas vacío)
              {cfg?.has_dedicated_ads_token && (
                <span className="ml-2 text-emerald-400 font-medium">
                  · Token dedicado cifrado
                </span>
              )}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              disabled={!canManage}
              value={adsToken}
              onChange={(e) => setAdsToken(e.target.value)}
              placeholder={
                cfg?.has_ads_token
                  ? 'Usará el token guardado (o pega uno nuevo con ads_read)'
                  : 'Token con permiso ads_read'
              }
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600"
            />
          </div>

          {cfg?.ads_account_name && (
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
              <span className="truncate">
                Cuenta verificada: <strong>{cfg.ads_account_name}</strong> ({cfg.ads_currency || 'USD'})
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-300 shrink-0">
                <Clock className="h-3 w-3" />
                {cfg.ads_sync_enabled ? 'Cron diario activo' : 'Solo manual'}
              </span>
            </div>
          )}

          {adsError && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-[11px] text-rose-300">
              {adsError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="submit"
              disabled={
                !canManage || verifyAdsMutation.isPending || !adAccountId.trim()
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {verifyAdsMutation.isPending
                ? 'Verificando...'
                : 'Verificar Cuenta Publicitaria'}
            </button>

            {adsConnected && (
              <button
                type="button"
                disabled={!canManage || syncAdsMutation.isPending}
                onClick={() => syncAdsMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-950 border border-emerald-500/40 hover:bg-emerald-500/10 disabled:opacity-50 text-xs font-semibold text-emerald-300 transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    syncAdsMutation.isPending ? 'animate-spin' : ''
                  }`}
                />
                {syncAdsMutation.isPending
                  ? 'Sincronizando...'
                  : 'Sincronizar Meta Ads ahora'}
              </button>
            )}
          </div>
        </form>

        {cfg?.last_ads_sync_at && (
          <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] text-slate-400">
            <span
              className={
                cfg.last_ads_sync_status === 'error'
                  ? 'text-rose-300'
                  : 'text-slate-300'
              }
            >
              {cfg.last_ads_sync_summary || 'Sincronización registrada'}
            </span>
            <span className="tabular-nums shrink-0">
              {formatDateTime(cfg.last_ads_sync_at)}
            </span>
          </div>
        )}
      </section>
    </div>
  );
};
