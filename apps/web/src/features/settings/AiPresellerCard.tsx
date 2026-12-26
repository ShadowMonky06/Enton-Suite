import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Crown,
  Lock,
  MessageSquare,
  Package,
  Play,
  Save,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  AiPresellerMode,
  AiPresellerSimulateResponse,
  AiPresellerTone,
} from '../../types/api';

interface AiPresellerCardProps {
  canManage: boolean;
}

export const AiPresellerCard: React.FC<AiPresellerCardProps> = ({
  canManage,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const isAgency = user?.role === 'AGENCY_ADMIN';

  const { data, isLoading } = useQuery({
    queryKey: ['settings-ai-preseller'],
    queryFn: apiClient.getAiPresellerConfig,
  });

  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<AiPresellerMode>('off_hours');
  const [tone, setTone] = useState<AiPresellerTone>('friendly');
  const [maxTurns, setMaxTurns] = useState(4);
  const [includeStock, setIncludeStock] = useState(true);
  const [includeOffers, setIncludeOffers] = useState(true);
  const [handoffKeywords, setHandoffKeywords] = useState(
    'asesor,humano,reclamo,devolucion,queja,garantia,factura,mayorista'
  );
  const [customInstructions, setCustomInstructions] = useState('');
  const [channels, setChannels] = useState<
    Array<'WHATSAPP' | 'INSTAGRAM' | 'WEBCHAT'>
  >(['WHATSAPP', 'INSTAGRAM']);

  const [simMessage, setSimMessage] = useState(
    'Hola! Cuánto está el pack y tienen stock disponible en talla M?'
  );
  const [simResult, setSimResult] =
    useState<AiPresellerSimulateResponse | null>(null);

  useEffect(() => {
    if (!data?.config) return;
    setEnabled(data.config.enabled);
    setMode(data.config.mode);
    setTone(data.config.tone);
    setMaxTurns(data.config.max_turns);
    setIncludeStock(data.config.include_stock);
    setIncludeOffers(data.config.include_offers);
    setHandoffKeywords(data.config.handoff_keywords);
    setCustomInstructions(data.config.custom_instructions);
    setChannels(data.config.channels);
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.patchAiPresellerConfig({
        enabled,
        mode,
        tone,
        max_turns: maxTurns,
        include_stock: includeStock,
        include_offers: includeOffers,
        handoff_keywords: handoffKeywords,
        custom_instructions: customInstructions,
        channels: channels.length > 0 ? channels : ['WHATSAPP'],
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-ai-preseller'] });
      toast({
        title: enabled
          ? 'Pre-vendedor IA guardado y activo'
          : 'Pre-vendedor IA guardado (en pausa)',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo guardar Pre-vendedor IA',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: () =>
      apiClient.simulateAiPreseller({
        message: simMessage,
        contact_name: 'Camila',
      }),
    onSuccess: (res) => {
      setSimResult(res);
    },
    onError: (err: Error) => {
      toast({
        title: 'Error en simulador',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const toggleChannel = (ch: 'WHATSAPP' | 'INSTAGRAM' | 'WEBCHAT') => {
    setChannels((prev) => {
      if (prev.includes(ch)) {
        return prev.length > 1 ? prev.filter((c) => c !== ch) : prev;
      }
      return [...prev, ch];
    });
  };

  if (isLoading || !data) {
    return (
      <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/70 text-xs text-slate-400">
        Cargando configuración de Pre-vendedor IA...
      </section>
    );
  }

  // CANDADO COMERCIAL PLAN ESCALA
  if (!data.access.allowed) {
    return (
      <section className="p-5 rounded-2xl border border-indigo-500/35 bg-gradient-to-br from-indigo-500/10 via-slate-900/90 to-slate-950/90 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="h-10 w-10 rounded-xl bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 flex items-center justify-center shrink-0">
              <Bot className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-slate-100">
                  Pre-vendedor IA 24/7 (WhatsApp e Instagram)
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  <Crown className="h-3 w-3" />
                  Plan Escala
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                Atiende leads automáticamente de madrugada o fines de semana consultando tus{' '}
                <strong>precios, ofertas activas y stock real por talla/variante</strong>{' '}
                (sin revelar costos internos), y se pausa en el segundo en que responde un asesor humano.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-medium text-slate-300 shrink-0">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            Plan actual: {data.access.plan}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
            <p className="font-semibold text-slate-100">Stock y ofertas reales</p>
            <p className="text-slate-400">
              Responde precios de packs y tallas disponibles sin inventar descuentos ni exponer márgenes.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
            <p className="font-semibold text-slate-100">Pausa inteligente humana</p>
            <p className="text-slate-400">
              Al responder un asesor o detectar palabras como «reclamo» o «asesor», se pausa y te notifica.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
            <p className="font-semibold text-slate-100">Incluye Auditoría Comercial IA</p>
            <p className="text-slate-400">
              Detecta objeciones y fallas de cierre en chats perdidos con mensajes de rescate 1 clic.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <p className="text-[11px] text-slate-400">
            {isAgency
              ? 'Como Agencia puedes subir esta empresa a Plan Escala o activar el override Suite IA Escala desde Control SaaS.'
              : 'Solicita el upgrade a Plan Escala o el Add-On de IA 24/7 con tu Agencia.'}
          </p>
          {isAgency ? (
            <Link
              to="/agency/saas"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <Crown className="h-3.5 w-3.5" />
              Activar en Control SaaS →
            </Link>
          ) : (
            <Link
              to="/extensions"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Solicitar Plan Escala →
            </Link>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="p-5 rounded-2xl border border-indigo-500/35 bg-slate-900/75 space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="h-10 w-10 rounded-xl bg-indigo-500/15 border border-indigo-500/35 text-indigo-400 flex items-center justify-center shrink-0">
            <Bot className="h-5 w-5" />
          </span>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-100">
                Pre-vendedor IA 24/7 (Workers AI)
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                {data.access.reason === 'plan_escala'
                  ? 'Incluido · Plan Escala'
                  : 'Habilitado por Agencia'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-950 text-slate-300 border border-slate-800 tabular-nums">
                Cuota IA hoy: {data.quota.used}
                {data.quota.limit > 0 ? ` / ${data.quota.limit}` : ' (ilimitado)'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Responde consultas con tu stock y ofertas reales, captura intención de compra y se pausa automáticamente cuando entra un asesor humano.
            </p>
          </div>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setEnabled((v) => !v)}
            className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
              enabled
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
          >
            {enabled ? 'Pre-vendedor Activo' : 'Pre-vendedor Pausado'}
          </button>
        )}
      </div>

      {/* Aviso útil si elige off_hours pero el horario laboral está apagado */}
      {enabled && mode === 'off_hours' && !data.business_hours_enabled && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          Para usar el modo <strong>«Solo fuera de horario»</strong>, activa primero tu{' '}
          <strong>Horario Laboral</strong> en la tarjeta de arriba (SLA y Horario Laboral), o cambia el modo a <strong>«24/7 hasta que entre un humano»</strong>.
        </div>
      )}

      {/* Modo de operación */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          type="button"
          disabled={!canManage}
          onClick={() => setMode('off_hours')}
          className={`text-left p-3.5 rounded-xl border transition-colors ${
            mode === 'off_hours'
              ? 'bg-indigo-500/15 border-indigo-500'
              : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-semibold text-slate-100">
            Solo fuera de horario laboral (Recomendado)
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Atiende de noche y fines de semana cuando tu equipo no está conectado. Ahorra cuota diaria de IA.
          </p>
        </button>

        <button
          type="button"
          disabled={!canManage}
          onClick={() => setMode('always_until_human')}
          className={`text-left p-3.5 rounded-xl border transition-colors ${
            mode === 'always_until_human'
              ? 'bg-indigo-500/15 border-indigo-500'
              : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-semibold text-slate-100">
            24/7 hasta que responda un asesor humano
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Saluda y califica al instante cualquier lead nuevo. En cuanto un asesor escribe en el chat, la IA se pausa sola.
          </p>
        </button>
      </div>

      {/* Tono, Turnos, Canales y Contexto */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Tono de conversación
          </label>
          <select
            disabled={!canManage}
            value={tone}
            onChange={(e) => setTone(e.target.value as AiPresellerTone)}
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
          >
            <option value="friendly">Cercano y amable (WhatsApp LATAM)</option>
            <option value="consultative">Consultivo y asesor</option>
            <option value="direct">Directo y orientado a cierre rápido</option>
          </select>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Máx. respuestas IA por chat (1–10)
          </label>
          <input
            type="number"
            min={1}
            max={10}
            disabled={!canManage}
            value={maxTurns}
            onChange={(e) =>
              setMaxTurns(Math.min(10, Math.max(1, Number(e.target.value) || 4)))
            }
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Canales habilitados
          </label>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {(['WHATSAPP', 'INSTAGRAM', 'WEBCHAT'] as const).map((ch) => {
              const activeCh = channels.includes(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  disabled={!canManage}
                  onClick={() => toggleChannel(ch)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                    activeCh
                      ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/50'
                      : 'bg-slate-950 text-slate-400 border-slate-800'
                  }`}
                >
                  {ch === 'WHATSAPP'
                    ? 'WhatsApp'
                    : ch === 'INSTAGRAM'
                      ? 'Instagram'
                      : 'Webchat'}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Switches de datos en vivo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
          <div className="flex items-center gap-2.5">
            <Package className="h-4 w-4 text-emerald-400 shrink-0" />
            <div>
              <p className="text-xs font-semibold text-slate-100">
                Consultar stock real por variante
              </p>
              <p className="text-[11px] text-slate-400">
                Solo lee unidades disponibles y precio público (nunca costos).
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            disabled={!canManage}
            checked={includeStock}
            onChange={(e) => setIncludeStock(e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 text-indigo-600"
          />
        </label>

        <label className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
          <div className="flex items-center gap-2.5">
            <Tag className="h-4 w-4 text-sky-400 shrink-0" />
            <div>
              <p className="text-xs font-semibold text-slate-100">
                Consultar ofertas y packs vigentes
              </p>
              <p className="text-[11px] text-slate-400">
                Ofrece tus promos activas (packs libres, combos, volumen).
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            disabled={!canManage}
            checked={includeOffers}
            onChange={(e) => setIncludeOffers(e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 text-indigo-600"
          />
        </label>
      </div>

      {/* Palabras clave de derivación + Instrucciones */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Palabras clave para derivar a humano (separadas por coma)
          </label>
          <input
            type="text"
            disabled={!canManage}
            value={handoffKeywords}
            onChange={(e) => setHandoffKeywords(e.target.value)}
            placeholder="asesor,humano,reclamo,devolucion,garantia..."
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Reglas de envío / pago de tu marca (opcional)
          </label>
          <input
            type="text"
            disabled={!canManage}
            value={customInstructions}
            onChange={(e) => setCustomInstructions(e.target.value)}
            placeholder="Ej. Delivery Lima S/ 10 pago contraentrega; provincia Shalom previo abono S/ 20."
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          Si se alcanza el cupo diario de IA, cae automáticamente al mensaje fijo fuera de horario ($0).
        </p>
        {canManage && (
          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white"
          >
            <Save className="h-3.5 w-3.5" />
            {saveMutation.isPending
              ? 'Guardando...'
              : 'Guardar Pre-vendedor IA'}
          </button>
        )}
      </div>

      {/* Probador en vivo */}
      {canManage && (
        <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-sky-400" />
            <h3 className="text-xs font-semibold text-slate-100">
              Probar respuesta con tu catálogo real (sin enviar nada al cliente)
            </h3>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={simMessage}
              onChange={(e) => setSimMessage(e.target.value)}
              placeholder="Simula un mensaje de cliente..."
              className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
            />
            <button
              type="button"
              disabled={simulateMutation.isPending || simMessage.trim().length < 2}
              onClick={() => simulateMutation.mutate()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 disabled:opacity-50 shrink-0"
            >
              <Play className="h-3.5 w-3.5 text-emerald-400" />
              {simulateMutation.isPending ? 'Probando...' : 'Probar respuesta'}
            </button>
          </div>
          {simResult && (
            <div
              className={`p-3 rounded-xl border text-xs leading-relaxed ${
                simResult.handoff_triggered
                  ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-slate-100'
              }`}
            >
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                {simResult.handoff_triggered
                  ? `Derivación a humano (${simResult.matched_keyword})`
                  : `Respuesta generada (${simResult.source === 'workers_ai' ? 'Workers AI' : 'Catálogo en vivo'})`}
              </p>
              <p className="whitespace-pre-line">{simResult.reply}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
