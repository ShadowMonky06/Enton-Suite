import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarCheck2, Clock, Phone, UserRound } from 'lucide-react';
import {
  CompanyBrandEmblem,
  DEFAULT_ENTON_CRM_BRAND,
  DynamicBrandBackdrop,
  tenantToActiveBrand,
} from '../../components/auth/DynamicBrandBackdrop';
import { apiClient } from '../../lib/apiClient';
import {
  getReadableTextOnColor,
  getSafeBrandGradientButtonStyle,
} from '../../lib/contrast';

const TIME_SLOTS = [
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
];

export const PublicBookingPage: React.FC = () => {
  const { tenantSlug = '' } = useParams<{ tenantSlug: string }>();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [serviceTitle, setServiceTitle] = useState('Evaluación / Asesoría');
  const [date, setDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [time, setTime] = useState('10:00');
  const [notes, setNotes] = useState('');
  const [confirmed, setConfirmed] = useState<{
    starts_at: string;
    tenant_name: string;
  } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['public-booking', tenantSlug],
    queryFn: () => apiClient.getPublicBookingInfo(tenantSlug),
    enabled: Boolean(tenantSlug),
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      apiClient.submitPublicBooking(tenantSlug, {
        first_name: firstName,
        last_name: lastName,
        phone,
        email: email.trim() || null,
        service_title: serviceTitle,
        date,
        time,
        notes,
      }),
    onSuccess: (res) => {
      setConfirmed({ starts_at: res.starts_at, tenant_name: res.tenant_name });
    },
  });

  const activeBrand = data?.brand
    ? tenantToActiveBrand(data.brand)
    : DEFAULT_ENTON_CRM_BRAND;

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 bg-slate-950 text-slate-100 overflow-hidden">
      <DynamicBrandBackdrop brand={activeBrand} />

      <div className="relative z-10 w-full max-w-lg rounded-3xl border border-slate-800/80 bg-slate-900/90 backdrop-blur-xl p-4 sm:p-8 shadow-2xl">
        {isLoading ? (
          <p className="text-center text-sm text-slate-400 py-12">
            Cargando agenda en línea...
          </p>
        ) : error ? (
          <div className="text-center py-8 space-y-2">
            <p className="text-base font-semibold text-slate-100">
              Agenda no disponible
            </p>
            <p className="text-xs text-slate-400">
              {error instanceof Error
                ? error.message
                : 'Esta empresa no tiene habilitado el agendamiento público.'}
            </p>
          </div>
        ) : confirmed ? (
          <div className="text-center py-6 space-y-3">
            <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <CalendarCheck2 className="h-7 w-7 text-emerald-400" />
            </div>
            <h2 className="text-lg font-bold text-slate-100">
              ¡Cita registrada en {confirmed.tenant_name}!
            </h2>
            <p className="text-xs text-slate-300">
              Fecha y hora solicitada:{' '}
              <strong className="text-emerald-300">
                {confirmed.starts_at.slice(0, 16)}
              </strong>
            </p>
            <p className="text-xs text-slate-400">
              Un asesor de nuestro equipo se comunicará contigo por WhatsApp para
              confirmar los detalles.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center mb-6">
              <CompanyBrandEmblem brand={activeBrand} size="md" />
              <h1 className="text-lg font-bold text-slate-100 mt-3">
                Agenda tu cita en {activeBrand.name}
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                {activeBrand.tagline}
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitMutation.mutate();
              }}
              className="space-y-4"
            >
              {data && data.services.length > 0 ? (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Servicio o motivo de cita
                  </label>
                  <select
                    value={serviceTitle}
                    onChange={(e) => setServiceTitle(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  >
                    <option value="Evaluación / Asesoría">
                      Evaluación / Asesoría personalizada
                    </option>
                    {data.services.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name} ({s.category})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Motivo de la cita *
                  </label>
                  <input
                    required
                    value={serviceTitle}
                    onChange={(e) => setServiceTitle(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Fecha *
                  </label>
                  <input
                    required
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Horario disponible *{' '}
                    <span className="text-[10px] text-slate-500">
                      ({Intl.DateTimeFormat().resolvedOptions().timeZone})
                    </span>
                  </label>
                  <div
                    role="group"
                    aria-label="Horarios disponibles"
                    className="grid grid-cols-4 gap-1.5"
                  >
                    {TIME_SLOTS.map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        aria-pressed={time === slot}
                        onClick={() => setTime(slot)}
                        className={`py-2 rounded-lg text-[11px] font-semibold tabular-nums border transition-colors ${
                          time === slot
                            ? 'border-transparent shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-indigo-500/40'
                        }`}
                        style={
                          time === slot
                            ? {
                                backgroundColor: activeBrand.brand_primary,
                                color: getReadableTextOnColor(
                                  activeBrand.brand_primary
                                ),
                              }
                            : undefined
                        }
                      >
                        {slot}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Nombre *
                  </label>
                  <div className="relative">
                    <UserRound className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Apellido
                  </label>
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    WhatsApp / Teléfono *
                  </label>
                  <div className="relative">
                    <Phone className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+51 999 000 000"
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Correo (opcional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Comentarios adicionales
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                />
              </div>

              {submitMutation.isError && (
                <p className="text-xs text-rose-400">
                  {submitMutation.error instanceof Error
                    ? submitMutation.error.message
                    : 'No se pudo agendar la cita.'}
                </p>
              )}

              <button
                type="submit"
                disabled={submitMutation.isPending}
                className="w-full py-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-md transition-all hover:brightness-110 disabled:opacity-60"
                style={getSafeBrandGradientButtonStyle(
                  activeBrand.brand_primary,
                  activeBrand.brand_secondary
                )}
              >
                <Clock className="h-4 w-4" />
                {submitMutation.isPending
                  ? 'Confirmando...'
                  : 'Confirmar reserva de cita'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
