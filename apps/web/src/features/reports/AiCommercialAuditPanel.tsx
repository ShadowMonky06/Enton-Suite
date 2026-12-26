import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Brain,
  Check,
  Copy,
  Crown,
  ExternalLink,
  Lock,
  MessageSquareWarning,
  RefreshCw,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import { formatDateTime } from '../../lib/formatters';
import { AuditConversationFinding } from '../../types/api';

const ISSUE_LABELS: Record<AuditConversationFinding['issue_category'], string> = {
  no_followup: 'Sin seguimiento',
  slow_response: 'Respuesta lenta',
  price_objection: 'Objeción de precio',
  stock_or_shipping: 'Envío / stock',
  no_closing_question: 'Faltó cierre',
};

export const AiCommercialAuditPanel: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const isAgency = user?.role === 'AGENCY_ADMIN';

  const [days, setDays] = useState<7 | 15 | 30 | 60>(30);
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['report-ai-audit', days],
    queryFn: () => apiClient.getAiCommercialAudits(days),
  });

  const runMutation = useMutation({
    mutationFn: () => apiClient.runAiCommercialAudit({ days }),
    onSuccess: (res) => {
      setSelectedAuditId(res.audit.id);
      qc.invalidateQueries({ queryKey: ['report-ai-audit'] });
      toast({
        title: 'Auditoría Comercial IA completada',
        description: `Se analizaron ${res.audit.analyzed_conversations} conversación(es) · Score ${res.audit.overall_score}/100.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo ejecutar la auditoría IA',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const copyRescue = (id: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    toast({
      title: 'Mensaje de rescate copiado',
      description: 'Listo para enviar en la conversación.',
    });
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  if (isLoading || !data) {
    return (
      <div className="p-8 rounded-2xl border border-slate-800 bg-slate-900/70 text-center text-xs text-slate-400">
        Cargando Auditoría Comercial IA...
      </div>
    );
  }

  // CANDADO COMERCIAL PLAN ESCALA
  if (!data.access.allowed) {
    return (
      <section className="p-6 rounded-2xl border border-indigo-500/35 bg-gradient-to-br from-indigo-500/10 via-slate-900/90 to-slate-950 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="h-11 w-11 rounded-2xl bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 flex items-center justify-center shrink-0">
              <Brain className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-100">
                  Auditoría Comercial IA de Chats Perdidos y Enfriados
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  <Crown className="h-3 w-3" />
                  Exclusivo Plan Escala
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                Nuestra IA lee automáticamente tus chats que no cerraron en venta, identifica objeciones repetidas, evalúa a cada asesor y redacta el mensaje exacto de rescate para recuperar esos leads.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-medium text-slate-300 shrink-0">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            Plan actual: {data.access.plan}
          </span>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/80 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MessageSquareWarning className="h-5 w-5 text-amber-400 shrink-0" />
            <p className="text-xs text-slate-200">
              Detectamos{' '}
              <strong className="text-amber-300">
                {data.candidate_count} conversación(es) sin cierre
              </strong>{' '}
              en los últimos {days} días listas para auditar apenas actives el Plan Escala.
            </p>
          </div>
          {isAgency ? (
            <Link
              to="/agency/saas"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0"
            >
              <Crown className="h-3.5 w-3.5" />
              Activar en Control SaaS →
            </Link>
          ) : (
            <Link
              to="/extensions"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Solicitar Plan Escala →
            </Link>
          )}
        </div>
      </section>
    );
  }

  const audits = data.audits;
  const activeAudit =
    audits.find((a) => a.id === selectedAuditId) ?? audits[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Barra de control */}
      <section className="p-4 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Brain className="h-4 w-4 text-indigo-400" />
              Auditoría Comercial IA de Conversaciones
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
              {data.access.reason === 'plan_escala'
                ? 'Plan Escala'
                : 'Habilitado por Agencia'}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Candidatos sin cierre detectados ({days}d):{' '}
            <strong className="text-slate-200">{data.candidate_count}</strong> · Cuota IA hoy:{' '}
            <strong className="text-slate-200">
              {data.quota.used}
              {data.quota.limit > 0 ? `/${data.quota.limit}` : ' (ilimitado)'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800">
            {([7, 15, 30, 60] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  days === d
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={runMutation.isPending}
            onClick={() => runMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white shadow-sm"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${runMutation.isPending ? 'animate-spin' : ''}`}
            />
            {runMutation.isPending
              ? 'Auditando chats con IA...'
              : 'Ejecutar Auditoría IA'}
          </button>
        </div>
      </section>

      {/* Selector de auditorías previas */}
      {audits.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          <span className="text-[11px] text-slate-500 shrink-0 mr-1">
            Historial guardado:
          </span>
          {audits.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setSelectedAuditId(a.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                activeAudit?.id === a.id
                  ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/50'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {formatDateTime(a.created_at)} · Score {a.overall_score}
            </button>
          ))}
        </div>
      )}

      {!activeAudit ? (
        <section className="p-10 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 text-center space-y-2.5">
          <Brain className="h-8 w-8 text-indigo-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-200">
            Aún no has ejecutado tu primera Auditoría Comercial IA
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Haz clic en <strong>«Ejecutar Auditoría IA»</strong> arriba para analizar hasta 10 chats perdidos o sin cierre y recibir coaching por asesor y mensajes de rescate listos para enviar.
          </p>
        </section>
      ) : (
        <div className="space-y-5">
          {/* Resumen Ejecutivo + Score */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 p-5 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Score Comercial del Equipo
                </span>
                <span className="text-[11px] text-slate-500">
                  {activeAudit.analyzed_conversations} chats
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-4xl font-bold tabular-nums ${
                    activeAudit.overall_score >= 75
                      ? 'text-emerald-400'
                      : activeAudit.overall_score >= 55
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }`}
                >
                  {activeAudit.overall_score}
                </span>
                <span className="text-sm text-slate-500">/ 100</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    activeAudit.overall_score >= 75
                      ? 'bg-emerald-500'
                      : activeAudit.overall_score >= 55
                        ? 'bg-amber-400'
                        : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.max(4, activeAudit.overall_score)}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Ejecutada: {formatDateTime(activeAudit.created_at)}
              </p>
            </div>

            <div className="lg:col-span-8 p-5 rounded-2xl border border-slate-800 bg-slate-900/75 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                Diagnóstico Ejecutivo IA
              </h3>
              <p className="text-sm text-slate-100 leading-relaxed">
                {activeAudit.summary_text}
              </p>

              {activeAudit.top_objections.length > 0 && (
                <div className="pt-2 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {activeAudit.top_objections.map((obj, idx) => (
                    <div
                      key={`${obj.objection}-${idx}`}
                      className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100">
                          {obj.objection}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                          {obj.count}x
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug">
                        💡 {obj.tip}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Coaching por Asesor */}
          {activeAudit.rep_coaching.length > 0 && (
            <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/75 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-emerald-400" />
                Coaching por Asesor
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeAudit.rep_coaching.map((rep) => (
                  <div
                    key={rep.rep_name}
                    className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-100">
                          {rep.rep_name}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {rep.chats_reviewed} chat(s) revisados
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-xs font-bold tabular-nums border ${
                          rep.score >= 70
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : rep.score >= 55
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        }`}
                      >
                        {rep.score}/100
                      </span>
                    </div>
                    <p className="text-[11px] text-emerald-300/90 leading-snug">
                      ✓ {rep.strength}
                    </p>
                    <p className="text-[11px] text-amber-200/90 leading-snug">
                      → Mejorar: {rep.improvement}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Hallazgos puntuales por conversación con rescate 1 clic */}
          <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/75 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              Chats Auditados y Mensajes de Rescate ({activeAudit.findings.length})
            </h3>
            {activeAudit.findings.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">
                No se encontraron chats con fugas de cierre en esta auditoría.
              </p>
            ) : (
              <div className="space-y-3">
                {activeAudit.findings.map((f) => (
                  <div
                    key={f.conversation_id}
                    className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-100">
                          {f.contact_name}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          · {f.rep_name} ({f.channel})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                            f.severity === 'high'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          }`}
                        >
                          {ISSUE_LABELS[f.issue_category] ?? f.issue_category}
                        </span>
                      </div>

                      <Link
                        to={`/inbox?conv=${f.conversation_id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-indigo-300"
                      >
                        Abrir chat
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      {f.diagnosis}
                    </p>

                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300 mb-0.5">
                          Mensaje sugerido de rescate
                        </p>
                        <p className="text-xs text-slate-100 leading-snug">
                          {f.recommended_reply}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          copyRescue(f.conversation_id, f.recommended_reply)
                        }
                        className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                      >
                        {copiedId === f.conversation_id ? (
                          <>
                            <Check className="h-3.5 w-3.5" /> Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" /> Copiar
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
