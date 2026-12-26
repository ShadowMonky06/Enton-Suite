import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Handshake,
  IdCard,
  Inbox,
  Instagram,
  Mail,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import { ContactWhatsAppButton } from '../../components/common/ContactWhatsAppButton';
import { CustomFieldsSection } from '../../components/ui/CustomFieldsSection';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/apiClient';
import { getTenantEnabledModules } from '../../lib/modules';
import {
  BUYING_ROLE_META,
  formatDateShort,
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
  LIFECYCLE_META,
  SOURCE_LABELS,
} from '../../lib/formatters';
import { LifecycleStage } from '../../types/api';
import { ActivityTimeline } from '../activities/ActivityTimeline';

export const ContactDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { activeTenant } = useAuth();
  const currency = activeTenant?.currency || 'USD';
  const inboxEnabled = getTenantEnabledModules(activeTenant).has('inbox');

  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [dealTitle, setDealTitle] = useState('');
  const [dealAmount, setDealAmount] = useState('');
  const [dealCloseDate, setDealCloseDate] = useState('');

  const [editWaOpen, setEditWaOpen] = useState(false);
  const [editPhone, setEditPhone] = useState('');
  const [editWaUsername, setEditWaUsername] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['contact-detail', id],
    queryFn: () => apiClient.getContactDetail(id!),
    enabled: Boolean(id),
  });

  const stageMutation = useMutation({
    mutationFn: (lifecycle_stage: LifecycleStage) =>
      apiClient.patchContact(id!, { lifecycle_stage }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', id] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
    },
  });

  const updateWaMutation = useMutation({
    mutationFn: () =>
      apiClient.patchContact(id!, {
        phone: editPhone.trim() || null,
        whatsapp_username: editWaUsername.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', id] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['inbox-conversations'] });
      setEditWaOpen(false);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.deleteContact(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contacts'] });
      navigate('/contacts');
    },
  });

  const addDealMutation = useMutation({
    mutationFn: () =>
      apiClient.createDeal({
        title: dealTitle,
        primary_contact_id: id!,
        company_id: data?.contact.company_id ?? null,
        amount_cents: Math.round((Number(dealAmount) || 0) * 100),
        expected_close_date: dealCloseDate || null,
        source: data?.contact.source ?? 'WHATSAPP',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', id] });
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setDealModalOpen(false);
      setDealTitle('');
      setDealAmount('');
      setDealCloseDate('');
    },
  });

  const openInboxMutation = useMutation({
    mutationFn: () =>
      apiClient.openConversation({
        contact_id: id!,
        channel: 'EMAIL',
      }),
    onSuccess: (res) => {
      navigate(`/inbox?conv=${res.id}`);
    },
  });

  if (isLoading || !data) {
    return (
      <div className="py-12 text-center text-sm text-slate-400">
        Cargando ficha 360° del cliente...
      </div>
    );
  }

  const { contact, summary, deals, timeline, tags } = data;
  const roleMeta = BUYING_ROLE_META[contact.buying_role];
  const stageMeta = LIFECYCLE_META[contact.lifecycle_stage];
  const waDisp = getContactWhatsAppDisplay(contact, currency);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <Link
          to="/contacts"
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a Contactos
        </Link>
        <div className="flex items-center gap-2 flex-wrap">
          {(waDisp.canOpenWhatsApp || inboxEnabled) && (
            <ContactWhatsAppButton
              contactId={contact.id}
              phone={contact.phone}
              whatsappUsername={contact.whatsapp_username}
              whatsappBsuid={contact.whatsapp_bsuid}
              variant="solid"
              label={
                waDisp.canOpenWhatsApp
                  ? 'Abrir chat en CRM'
                  : 'Iniciar WhatsApp en CRM'
              }
              className="py-1.5"
            />
          )}
          {inboxEnabled && contact.email && !waDisp.canOpenWhatsApp && (
            <button
              type="button"
              onClick={() => openInboxMutation.mutate()}
              disabled={openInboxMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100"
            >
              <Inbox className="h-3.5 w-3.5 text-indigo-400" />
              Responder por Correo
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setDealTitle(contact.interest ? `Venta: ${contact.interest}` : '');
              setDealModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva oportunidad
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm('¿Archivar este contacto?')) {
                deleteMutation.mutate();
              }
            }}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Cabecera 360° del Cliente */}
      <div className="p-5 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="h-14 w-14 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 shrink-0">
            <UserRound className="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-100">
                {contact.first_name} {contact.last_name}
              </h1>
              <select
                value={contact.lifecycle_stage}
                onChange={(e) =>
                  stageMutation.mutate(e.target.value as LifecycleStage)
                }
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-transparent cursor-pointer ${stageMeta.className}`}
              >
                <option value="lead" className="bg-slate-900 text-slate-100">
                  Lead
                </option>
                <option
                  value="qualified"
                  className="bg-slate-900 text-slate-100"
                >
                  Calificado
                </option>
                <option
                  value="customer"
                  className="bg-slate-900 text-slate-100"
                >
                  Cliente
                </option>
                <option
                  value="inactive"
                  className="bg-slate-900 text-slate-100"
                >
                  Inactivo
                </option>
              </select>
              {contact.buying_role !== 'other' && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${roleMeta.className}`}
                >
                  {roleMeta.label}
                </span>
              )}
            </div>

            {contact.interest && (
              <p className="text-xs text-indigo-300 mt-1 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                Interés: {contact.interest}
              </p>
            )}

            <div className="mt-2 flex items-center gap-4 flex-wrap text-xs text-slate-400">
              {waDisp.canOpenWhatsApp && (
                <span className="inline-flex items-center gap-1.5">
                  <ContactWhatsAppButton
                    contactId={contact.id}
                    phone={contact.phone}
                    whatsappUsername={contact.whatsapp_username}
                    whatsappBsuid={contact.whatsapp_bsuid}
                    variant="inline"
                  />
                  {waDisp.secondary && (
                    <span className="text-[11px] text-slate-400">
                      ({waDisp.secondary})
                    </span>
                  )}
                  {waDisp.kind === 'bsuid' && waDisp.fullBsuid && (
                    <span
                      title="Identificador privado de usuario WhatsApp (BSUID de Meta)"
                      className="text-[10px] font-mono text-slate-500"
                    >
                      [{waDisp.fullBsuid}]
                    </span>
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditPhone(contact.phone || '');
                  setEditWaUsername(
                    contact.whatsapp_username
                      ? `@${contact.whatsapp_username}`
                      : ''
                  );
                  setEditWaOpen(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:text-indigo-300"
                title="Editar número WhatsApp o @usuario"
              >
                <Pencil className="h-3 w-3" />
                {waDisp.kind === 'phone' ? 'Editar WhatsApp' : 'Agregar número / @usuario'}
              </button>
              {contact.email && (
                <a
                  href={`mailto:${contact.email}`}
                  className="inline-flex items-center gap-1 hover:text-slate-200"
                >
                  <Mail className="h-3.5 w-3.5 text-slate-500" />
                  {contact.email}
                </a>
              )}
              {contact.instagram_handle && (
                <span className="inline-flex items-center gap-1 text-fuchsia-300">
                  <Instagram className="h-3.5 w-3.5" />
                  {contact.instagram_handle}
                </span>
              )}
              {(contact.city || contact.country) && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-slate-500" />
                  {[contact.city, contact.country].filter(Boolean).join(', ')}
                </span>
              )}
              {contact.document_id && (
                <span className="inline-flex items-center gap-1">
                  <IdCard className="h-3.5 w-3.5 text-slate-500" />
                  Doc: {contact.document_id}
                </span>
              )}
            </div>

            {tags.length > 0 && (
              <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                {tags.map((t) => (
                  <span
                    key={t.id}
                    className="px-2 py-0.5 rounded-full text-[10px] font-semibold border"
                    style={{
                      borderColor: `${t.color}55`,
                      backgroundColor: `${t.color}20`,
                      color: t.color,
                    }}
                  >
                    {t.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 shrink-0">
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-center min-w-[120px]">
            <p className="text-[11px] text-slate-400">En Embudo</p>
            <p className="text-base font-bold text-indigo-400 mt-0.5">
              {formatMoneyFromCents(summary.open_pipeline_cents, currency)}
            </p>
            <p className="text-[10px] text-slate-500">
              {summary.open_deals_count} abiertas
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-center min-w-[120px]">
            <p className="text-[11px] text-slate-400">Total Comprado</p>
            <p className="text-base font-bold text-emerald-400 mt-0.5">
              {formatMoneyFromCents(summary.won_revenue_cents, currency)}
            </p>
            <p className="text-[10px] text-slate-500">
              {summary.won_deals_count} cerradas
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-4">
          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-2 text-xs">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Atribución y Perfil
            </h2>
            <p className="text-slate-300">
              Origen:{' '}
              <strong className="text-slate-100">
                {SOURCE_LABELS[contact.source]}
              </strong>
            </p>
            {contact.utm_campaign && (
              <p className="text-slate-300">
                Campaña:{' '}
                <strong className="text-indigo-300">
                  {contact.utm_campaign}
                </strong>
              </p>
            )}
            {contact.company_id && contact.company_name && (
              <Link
                to={`/companies/${contact.company_id}`}
                className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-indigo-300 hover:border-indigo-500/40"
              >
                <Building2 className="h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">{contact.company_name}</p>
                  {contact.job_title && (
                    <p className="text-[11px] text-slate-400">
                      {contact.job_title}
                    </p>
                  )}
                </div>
              </Link>
            )}
          </div>

          <CustomFieldsSection
            entityType="contact"
            entityId={contact.id}
            initialValues={contact.custom_fields}
            invalidateKeys={[['contact-detail', id]]}
          />

          <div className="p-4 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Oportunidades ({deals.length})
              </h2>
            </div>
            {deals.length === 0 ? (
              <p className="text-xs text-slate-500">
                Sin oportunidades aún. Crea una desde el botón superior.
              </p>
            ) : (
              deals.map((d) => (
                <Link
                  key={d.id}
                  to={`/deals/${d.id}`}
                  className="block p-3 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5 truncate">
                      <Handshake className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                      {d.title}
                    </span>
                    <span className="text-xs font-bold text-emerald-400 shrink-0">
                      {formatMoneyFromCents(d.amount_cents, d.currency)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {d.stage_name} · Cierre:{' '}
                    {formatDateShort(d.expected_close_date)}
                  </p>
                </Link>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-2">
          <ActivityTimeline
            activities={timeline}
            companyId={contact.company_id}
            contactId={contact.id}
            invalidateKeys={[['contact-detail', id]]}
          />
        </div>
      </div>

      {/* Modal Nueva Oportunidad desde Contacto */}
      <Modal
        open={dealModalOpen}
        onClose={() => setDealModalOpen(false)}
        title={`Nueva oportunidad para ${contact.first_name} ${contact.last_name}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addDealMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Título / Producto o servicio *
            </label>
            <input
              required
              value={dealTitle}
              onChange={(e) => setDealTitle(e.target.value)}
              placeholder="Ej. Kit Glow + Serum Vitamina C"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Monto ({currency})
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={dealAmount}
                onChange={(e) => setDealAmount(e.target.value)}
                placeholder="170"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Fecha estimada de cierre
              </label>
              <input
                type="date"
                value={dealCloseDate}
                onChange={(e) => setDealCloseDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setDealModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={addDealMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Crear oportunidad
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={editWaOpen}
        onClose={() => setEditWaOpen(false)}
        title="WhatsApp del contacto"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateWaMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Número de WhatsApp (con código de país)
            </label>
            <input
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              placeholder="+51 987 654 321"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Incluye el código de país (ej. +51 Perú, +52 México, +57 Colombia).
            </p>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Usuario de WhatsApp (si oculta su número)
            </label>
            <input
              value={editWaUsername}
              onChange={(e) => setEditWaUsername(e.target.value)}
              placeholder="@alejandro_pe"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          {contact.whatsapp_bsuid && (
            <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-400">
              ID Meta (BSUID):{' '}
              <span className="font-mono text-slate-200">
                {contact.whatsapp_bsuid}
              </span>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setEditWaOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={updateWaMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              Guardar WhatsApp
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
