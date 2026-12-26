import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  MessageCircle,
  Package,
  PackageCheck,
  ShieldCheck,
  Truck,
  Undo2,
} from 'lucide-react';
import { apiClient } from '../../lib/apiClient';
import {
  buildWhatsAppHref,
  formatDateTime,
  formatMoneyFromCents,
} from '../../lib/formatters';

const STEPS = [
  { id: 'confirmed', label: 'Pedido confirmado', icon: CheckCircle2 },
  { id: 'pending', label: 'Preparando despacho', icon: PackageCheck },
  { id: 'shipped', label: 'En camino', icon: Truck },
  { id: 'delivered', label: 'Entregado', icon: ShieldCheck },
] as const;

export const PublicOrderTrackingPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();

  const { data, isLoading, isError } = useQuery({
    queryKey: ['public-order-tracking', token],
    queryFn: () => apiClient.getPublicOrderTracking(token!),
    enabled: Boolean(token),
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="h-10 w-10 rounded-2xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center mx-auto animate-pulse">
            <Truck className="h-5 w-5 text-indigo-400" />
          </div>
          <p className="text-sm text-slate-400">
            Consultando estado de tu pedido...
          </p>
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-3">
          <AlertTriangle className="h-8 w-8 text-amber-400 mx-auto" />
          <h1 className="text-base font-bold text-slate-100">
            Pedido no encontrado
          </h1>
          <p className="text-xs text-slate-400">
            Verifica que hayas abierto el enlace completo que te compartió la tienda o consulta directamente por WhatsApp.
          </p>
        </div>
      </div>
    );
  }

  const { brand, order } = data;
  const isReturned = order.fulfillment_status === 'returned';
  const activeStepIdx =
    order.fulfillment_status === 'delivered'
      ? 3
      : order.fulfillment_status === 'shipped'
        ? 2
        : 1;

  const waSupportHref = buildWhatsAppHref(
    brand.support_whatsapp,
    `Hola ${brand.name}, te escribo por mi pedido #${order.code} (${order.offer_name}).`
  );

  return (
    <div
      className="min-h-screen bg-slate-950 text-slate-100 py-8 px-4"
      style={{
        backgroundImage: `radial-gradient(circle at 20% 0%, ${brand.brand_primary}24 0%, transparent 50%), radial-gradient(circle at 80% 100%, ${brand.brand_secondary}1c 0%, transparent 45%)`,
      }}
    >
      <div className="max-w-xl mx-auto space-y-5">
        {/* Cabecera White-Label de la Empresa */}
        <header className="rounded-2xl border border-slate-800/90 bg-slate-900/90 backdrop-blur p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="h-12 w-12 rounded-2xl flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden border border-slate-700"
              style={{
                background: brand.logo_url
                  ? '#0f172a'
                  : `linear-gradient(135deg, ${brand.brand_primary}, ${brand.brand_secondary})`,
              }}
            >
              {brand.logo_url ? (
                <img
                  src={brand.logo_url}
                  alt={brand.name}
                  className="h-full w-full object-contain p-1"
                />
              ) : (
                brand.name.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-100 truncate">
                {brand.name}
              </h1>
              <p className="text-xs text-slate-400 truncate">
                Seguimiento oficial de pedido · #{order.code}
              </p>
            </div>
          </div>

          <span
            className="px-3 py-1 rounded-full text-xs font-bold shrink-0 border"
            style={{
              backgroundColor: isReturned
                ? 'rgba(244,63,94,0.15)'
                : order.fulfillment_status === 'delivered'
                  ? 'rgba(16,185,129,0.15)'
                  : `${brand.brand_primary}22`,
              borderColor: isReturned
                ? 'rgba(244,63,94,0.4)'
                : order.fulfillment_status === 'delivered'
                  ? 'rgba(16,185,129,0.4)'
                  : `${brand.brand_primary}55`,
              color: isReturned
                ? '#fda4af'
                : order.fulfillment_status === 'delivered'
                  ? '#6ee7b7'
                  : '#e0e7ff',
            }}
          >
            {order.fulfillment_status === 'delivered'
              ? 'Entregado'
              : order.fulfillment_status === 'shipped'
                ? 'En camino'
                : order.fulfillment_status === 'returned'
                  ? 'Devuelto'
                  : 'Preparando'}
          </span>
        </header>

        {/* Estado principal + Línea de tiempo */}
        <section className="rounded-2xl border border-slate-800/90 bg-slate-900/90 p-5 space-y-5">
          <div>
            <p className="text-sm font-semibold text-slate-100">
              {order.customer_first_name
                ? `¡Hola ${order.customer_first_name}!`
                : 'Estado de tu pedido'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {order.fulfillment_status === 'delivered'
                ? 'Tu pedido ya fue entregado. ¡Gracias por tu compra!'
                : order.fulfillment_status === 'shipped'
                  ? 'Tu pedido ya salió a ruta. Mantén tu teléfono atento a la llamada del courier.'
                  : order.fulfillment_status === 'returned'
                    ? 'Este pedido figura como devuelto/reprogramado. Escríbenos por WhatsApp si deseas coordinar un nuevo envío.'
                    : 'Estamos preparando tus productos seleccionados para el despacho.'}
            </p>
          </div>

          {isReturned ? (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/35 flex items-center gap-3 text-xs text-rose-200">
              <Undo2 className="h-5 w-5 text-rose-400 shrink-0" />
              <div>
                <p className="font-semibold">Pedido devuelto / no entregado</p>
                {order.returned_at && (
                  <p className="text-[11px] text-rose-300/80 mt-0.5">
                    Actualizado: {formatDateTime(order.returned_at)}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-2">
              {STEPS.map((step, idx) => {
                const Icon = step.icon;
                const completed = idx <= activeStepIdx;
                const isCurrent = idx === activeStepIdx;
                return (
                  <div
                    key={step.id}
                    className="flex flex-col items-center text-center gap-2"
                  >
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center border transition-all ${
                        completed
                          ? 'text-white shadow-md'
                          : 'bg-slate-950 border-slate-800 text-slate-600'
                      }`}
                      style={
                        completed
                          ? {
                              backgroundColor: isCurrent
                                ? brand.brand_primary
                                : '#10b981',
                              borderColor: isCurrent
                                ? brand.brand_primary
                                : '#10b981',
                            }
                          : undefined
                      }
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <span
                      className={`text-[11px] leading-tight font-medium ${
                        completed ? 'text-slate-100' : 'text-slate-500'
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800/80 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              Registrado: {formatDateTime(order.sold_at)}
            </span>
            {order.customer_city && <span>Destino: {order.customer_city}</span>}
          </div>

          {(order.courier_name || order.courier_tracking_code) && (
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-200">
                <Truck className="h-4 w-4 text-sky-400 shrink-0" />
                <span>
                  Courier:{' '}
                  <strong>{order.courier_name || 'Despacho asignado'}</strong>
                </span>
              </div>
              {order.courier_tracking_code && (
                <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 font-mono text-[11px] text-sky-300">
                  Guía: {order.courier_tracking_code}
                </span>
              )}
            </div>
          )}
        </section>

        {/* Detalle de productos y variantes */}
        <section className="rounded-2xl border border-slate-800/90 bg-slate-900/90 p-5 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Package className="h-3.5 w-3.5 text-indigo-400" />
            Detalle de tu pedido ({order.total_units} unidad(es))
          </h2>
          <p className="text-sm font-semibold text-slate-100">
            {order.quantity_packs}× {order.offer_name}
          </p>

          <div className="space-y-1.5">
            {order.variants.map((v, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-xs"
              >
                <span className="text-slate-200 font-medium">
                  {v.product_name} ·{' '}
                  <span className="text-slate-400">{v.variant_label}</span>
                </span>
                <span className="font-bold tabular-nums text-indigo-300">
                  ×{v.quantity}
                </span>
              </div>
            ))}
          </div>

          {/* Resumen de pago / COD */}
          <div className="pt-3 border-t border-slate-800/80 space-y-2 text-xs tabular-nums">
            <div className="flex items-center justify-between text-slate-300">
              <span>Total del pedido</span>
              <strong className="text-slate-100">
                {formatMoneyFromCents(order.gross_revenue_cents, brand.currency)}
              </strong>
            </div>
            {order.paid_cents > 0 && (
              <div className="flex items-center justify-between text-emerald-400">
                <span>Abonado / Pagado</span>
                <strong>
                  {formatMoneyFromCents(order.paid_cents, brand.currency)}
                </strong>
              </div>
            )}
            {order.balance_due_cents > 0 && !isReturned ? (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 flex items-center justify-between gap-2 text-amber-200">
                <span className="flex items-center gap-1.5 font-medium">
                  <Banknote className="h-4 w-4 text-amber-400" />
                  Saldo contraentrega a tener listo
                </span>
                <strong className="text-sm font-bold text-amber-300">
                  {formatMoneyFromCents(order.balance_due_cents, brand.currency)}
                </strong>
              </div>
            ) : !isReturned ? (
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center text-emerald-300 font-semibold">
                Pedido pagado por completo
              </div>
            ) : null}
          </div>
        </section>

        {/* Botón soporte WhatsApp */}
        {waSupportHref && (
          <a
            href={waSupportHref}
            target="_blank"
            rel="noreferrer"
            className="w-full py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg transition-colors"
          >
            <MessageCircle className="h-4 w-4 shrink-0" />
            <span className="text-center">
              ¿Tienes dudas o deseas coordinar tu horario? Escríbenos por WhatsApp
            </span>
          </a>
        )}

        <p className="text-center text-[10px] text-slate-600">
          Seguimiento en vivo impulsado por Enton Suite
        </p>
      </div>
    </div>
  );
};
