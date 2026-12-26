import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Package,
  ShieldCheck,
  Truck,
  Upload,
  UserCheck,
} from 'lucide-react';
import { apiClient } from '../../lib/apiClient';
import {
  buildWhatsAppHref,
  formatMoneyFromCents,
} from '../../lib/formatters';
import {
  OrderConfirmationPaymentMode,
  OrderConfirmationShippingType,
} from '../../types/api';

const SHIPPING_OPTIONS: Array<{
  id: OrderConfirmationShippingType;
  label: string;
  desc: string;
}> = [
  {
    id: 'lima_delivery',
    label: 'Delivery motorizado',
    desc: 'Entrega directa en tu domicilio o trabajo',
  },
  {
    id: 'provincia_shalom',
    label: 'Agencia Shalom',
    desc: 'Envío a provincia · recojo en agencia Shalom',
  },
  {
    id: 'provincia_olva',
    label: 'Olva Courier',
    desc: 'Envío a domicilio o agencia Olva',
  },
  {
    id: 'pickup',
    label: 'Recojo en tienda',
    desc: 'Retiras personalmente tu pedido',
  },
];

const PAYMENT_OPTIONS: Array<{
  id: OrderConfirmationPaymentMode;
  label: string;
  desc: string;
}> = [
  {
    id: 'cod',
    label: 'Pago contra entrega (COD)',
    desc: 'Pagas al recibir tu pedido',
  },
  {
    id: 'yape_plin',
    label: 'Yape / Plin',
    desc: 'Adelanto o pago total con captura',
  },
  {
    id: 'transfer',
    label: 'Transferencia bancaria',
    desc: 'BCP, Interbank, BBVA o Scotiabank',
  },
  {
    id: 'card',
    label: 'Tarjeta / Link de pago',
    desc: 'Pago ya realizado con tarjeta',
  },
];

export const PublicOrderConfirmPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['public-order-confirm', token],
    queryFn: () => apiClient.getPublicOrderConfirm(token!),
    enabled: Boolean(token),
    retry: false,
  });

  const [fullName, setFullName] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [phone, setPhone] = useState('');
  const [shippingType, setShippingType] =
    useState<OrderConfirmationShippingType>('lima_delivery');
  const [courierName, setCourierName] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [address, setAddress] = useState('');
  const [reference, setReference] = useState('');
  const [variantNotes, setVariantNotes] = useState('');
  const [paymentMode, setPaymentMode] =
    useState<OrderConfirmationPaymentMode>('cod');
  const [paidAmount, setPaidAmount] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');
  const [voucherMediaId, setVoucherMediaId] = useState<string | null>(null);
  const [voucherFilename, setVoucherFilename] = useState<string | null>(null);
  const [voucherPreviewUrl, setVoucherPreviewUrl] = useState<string | null>(
    null
  );
  const [uploadingVoucher, setUploadingVoucher] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedTracking, setSubmittedTracking] = useState<string | null>(
    null
  );
  const [justSubmitted, setJustSubmitted] = useState(false);

  useEffect(() => {
    const pre = data?.confirmation?.prefill;
    if (!pre) return;
    setFullName(pre.customer_full_name || '');
    setDocumentId(pre.customer_document_id || '');
    setPhone(pre.customer_phone || '');
    setShippingType(pre.shipping_type || 'lima_delivery');
    setCourierName(pre.courier_name || '');
    setCity(pre.city || '');
    setDistrict(pre.district || '');
    setAddress(pre.shipping_address || '');
    setReference(pre.shipping_reference || '');
    setVariantNotes(pre.selected_variant_notes || '');
    setPaymentMode(pre.payment_mode || 'cod');
    setPaidAmount(
      pre.paid_amount_cents > 0 ? (pre.paid_amount_cents / 100).toFixed(2) : ''
    );
    setPaymentRef(pre.payment_reference_code || '');
    setCustomerNotes(pre.customer_notes || '');
    setVoucherMediaId(pre.voucher_media_id || null);
    setVoucherFilename(pre.voucher_filename || null);
  }, [data]);

  const handleVoucherChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setFormError(null);
    setUploadingVoucher(true);
    try {
      const res = await apiClient.uploadPublicConfirmVoucher(token, file);
      setVoucherMediaId(res.voucher_media_id);
      setVoucherFilename(res.filename);
      if (file.type.startsWith('image/')) {
        setVoucherPreviewUrl(URL.createObjectURL(file));
      } else {
        setVoucherPreviewUrl(null);
      }
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'No se pudo subir la imagen del comprobante.'
      );
    } finally {
      setUploadingVoucher(false);
    }
  };

  const submitMutation = useMutation({
    mutationFn: () =>
      apiClient.submitPublicOrderConfirm(token!, {
        customer_full_name: fullName.trim(),
        customer_document_id: documentId.trim(),
        customer_phone: phone.trim(),
        shipping_type: shippingType,
        courier_name: courierName.trim() || null,
        city: city.trim(),
        district: district.trim() || null,
        shipping_address: address.trim(),
        shipping_reference: reference.trim() || null,
        selected_variant_notes: variantNotes.trim() || null,
        payment_mode: paymentMode,
        paid_amount_cents:
          paymentMode === 'cod'
            ? 0
            : Math.max(0, Math.round((Number(paidAmount) || 0) * 100)),
        payment_reference_code: paymentRef.trim() || null,
        voucher_media_id: voucherMediaId,
        customer_notes: customerNotes.trim() || null,
      }),
    onSuccess: (res) => {
      setJustSubmitted(true);
      setSubmittedTracking(res.tracking_token);
      void refetch();
    },
    onError: (err: Error) => {
      setFormError(err.message || 'No se pudo enviar la confirmación.');
    },
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="h-10 w-10 rounded-2xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center mx-auto animate-pulse">
            <ClipboardCheck className="h-5 w-5 text-indigo-400" />
          </div>
          <p className="text-sm text-slate-400">
            Cargando formulario seguro de envío...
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
            Enlace no encontrado
          </h1>
          <p className="text-xs text-slate-400">
            Verifica haber abierto el enlace completo que te envió la tienda por WhatsApp.
          </p>
        </div>
      </div>
    );
  }

  const { brand, confirmation } = data;
  const isConfirmed = justSubmitted || confirmation.status === 'confirmed';
  const isExpired = confirmation.status === 'expired' || confirmation.status === 'cancelled';
  const trackingToken = submittedTracking ?? confirmation.tracking_token;

  const waSupportHref = buildWhatsAppHref(
    brand.support_whatsapp,
    `Hola ${brand.name}, acabo de revisar mi enlace de confirmación de pedido.`
  );

  return (
    <div
      className="min-h-screen bg-slate-950 text-slate-100 py-6 sm:py-8 px-3.5 sm:px-4"
      style={{
        backgroundImage: `radial-gradient(circle at 18% 0%, ${brand.brand_primary}24 0%, transparent 50%), radial-gradient(circle at 82% 100%, ${brand.brand_secondary}1c 0%, transparent 45%)`,
      }}
    >
      <div className="max-w-xl mx-auto space-y-4">
        {/* Cabecera White-Label */}
        <header className="rounded-2xl border border-slate-800/90 bg-slate-900/90 backdrop-blur p-4 sm:p-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="h-11 w-11 rounded-2xl flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden border border-slate-700"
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
                Confirmación oficial de datos de envío
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" />
            Seguro
          </span>
        </header>

        {/* Resumen del pedido (si viene vinculado) */}
        {(confirmation.order_summary_text ||
          confirmation.expected_amount_cents > 0 ||
          confirmation.variants.length > 0) && (
          <section className="rounded-2xl border border-slate-800/90 bg-slate-900/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Package className="h-4 w-4 text-indigo-400" />
                Resumen de tu pedido
              </span>
              {confirmation.expected_amount_cents > 0 && (
                <span className="text-sm font-bold tabular-nums text-emerald-400">
                  {formatMoneyFromCents(
                    confirmation.expected_amount_cents,
                    brand.currency
                  )}
                </span>
              )}
            </div>
            {confirmation.order_summary_text && (
              <p className="text-xs text-slate-300">
                {confirmation.order_summary_text}
              </p>
            )}
            {confirmation.variants.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {confirmation.variants.map((v, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                  >
                    {v.quantity}× {v.product_name} ({v.variant_label})
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Estado ya confirmado */}
        {isConfirmed ? (
          <section className="rounded-2xl border border-emerald-500/35 bg-slate-900/90 p-6 text-center space-y-4">
            <div className="h-14 w-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
              <CheckCircle2 className="h-7 w-7 text-emerald-400" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-100">
                ¡Datos de envío confirmados!
              </h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Tu pedido quedó listo para despacho en {brand.name}. Nuestro equipo ya recibió tus datos
                {voucherMediaId ? ' y tu comprobante de pago' : ''} en tiempo real.
              </p>
            </div>

            <div className="text-left rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 text-xs space-y-1.5 text-slate-300">
              <p>
                <span className="text-slate-400">Destinatario:</span>{' '}
                <strong className="text-slate-100">{fullName}</strong> (DNI:{' '}
                {documentId})
              </p>
              <p>
                <span className="text-slate-400">Entrega:</span>{' '}
                {address}
                {district ? `, ${district}` : ''}
                {city ? ` — ${city}` : ''}
              </p>
              {voucherFilename && (
                <p className="text-emerald-400 font-medium">
                  ✓ Comprobante adjunto: {voucherFilename}
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              {trackingToken && (
                <Link
                  to={`/track/${trackingToken}`}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
                >
                  <Truck className="h-4 w-4" />
                  Ver seguimiento de mi pedido
                </Link>
              )}
              {waSupportHref && (
                <a
                  href={waSupportHref}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-200 transition-colors"
                >
                  <MessageCircle className="h-4 w-4" />
                  Escribir por WhatsApp
                </a>
              )}
            </div>
          </section>
        ) : isExpired ? (
          <section className="rounded-2xl border border-amber-500/35 bg-slate-900/90 p-6 text-center space-y-3">
            <AlertTriangle className="h-8 w-8 text-amber-400 mx-auto" />
            <h2 className="text-base font-bold text-slate-100">
              Este enlace ha expirado
            </h2>
            <p className="text-xs text-slate-400">
              Pídele a tu asesor de {brand.name} que te genere un nuevo enlace de confirmación.
            </p>
            {waSupportHref && (
              <a
                href={waSupportHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
              >
                <MessageCircle className="h-4 w-4" />
                Solicitar nuevo enlace
              </a>
            )}
          </section>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              submitMutation.mutate();
            }}
            className="space-y-4"
          >
            {/* Paso 1: Datos del destinatario */}
            <section className="rounded-2xl border border-slate-800/90 bg-slate-900/90 p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <UserCheck className="h-4 w-4 text-indigo-400" />
                1. ¿Quién recibe el pedido?
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-300 mb-1">
                    Nombre y apellido completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ej. María Fernanda Quispe"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    DNI / Documento *
                  </label>
                  <input
                    type="text"
                    required
                    value={documentId}
                    onChange={(e) => setDocumentId(e.target.value)}
                    placeholder="Ej. 74829103"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    WhatsApp / Celular de entrega *
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Ej. +51 987 654 321"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
              </div>
            </section>

            {/* Paso 2: Modalidad y dirección de envío */}
            <section className="rounded-2xl border border-slate-800/90 bg-slate-900/90 p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-sky-400" />
                2. Dirección o agencia de envío
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SHIPPING_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setShippingType(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      shippingType === opt.id
                        ? 'bg-indigo-600/15 border-indigo-500 text-slate-100'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-semibold">{opt.label}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {opt.desc}
                    </p>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Ciudad / Departamento *
                  </label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Ej. Lima / Arequipa / Trujillo"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Distrito
                  </label>
                  <input
                    type="text"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Ej. Miraflores / Yanahuara"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-300 mb-1">
                    {shippingType === 'provincia_shalom' ||
                    shippingType === 'provincia_olva'
                      ? 'Sede / Agencia de recojo o dirección exacta *'
                      : 'Dirección exacta de entrega *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={
                      shippingType === 'provincia_shalom'
                        ? 'Ej. Agencia Shalom Av. Ejército 420'
                        : 'Ej. Av. Larco 1234, Dpto 402'
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-300 mb-1">
                    Referencia para el motorizado / courier
                  </label>
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="Ej. Frente al parque, edificio azul, llamar al llegar"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-300 mb-1">
                    Confirmación de tallas, colores o detalle (opcional)
                  </label>
                  <input
                    type="text"
                    value={variantNotes}
                    onChange={(e) => setVariantNotes(e.target.value)}
                    placeholder="Ej. 2 Negro talla M, 1 Beige talla L"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                </div>
              </div>
            </section>

            {/* Paso 3: Pago y subida de Voucher */}
            <section className="rounded-2xl border border-slate-800/90 bg-slate-900/90 p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <Banknote className="h-4 w-4 text-emerald-400" />
                3. Modalidad de pago y comprobante
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PAYMENT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPaymentMode(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      paymentMode === opt.id
                        ? 'bg-emerald-600/15 border-emerald-500 text-slate-100'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      {opt.id === 'card' ? (
                        <CreditCard className="h-3.5 w-3.5" />
                      ) : opt.id === 'transfer' ? (
                        <Building2 className="h-3.5 w-3.5" />
                      ) : (
                        <Banknote className="h-3.5 w-3.5" />
                      )}
                      {opt.label}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {opt.desc}
                    </p>
                  </button>
                ))}
              </div>

              {paymentMode !== 'cod' && (
                <div className="space-y-3 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Monto pagado / adelanto ({brand.currency})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={paidAmount}
                        onChange={(e) => setPaidAmount(e.target.value)}
                        placeholder="Ej. 50.00"
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Nro. de operación (opcional)
                      </label>
                      <input
                        type="text"
                        value={paymentRef}
                        onChange={(e) => setPaymentRef(e.target.value)}
                        placeholder="Ej. 884120"
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                      />
                    </div>
                  </div>

                  {/* Uploader táctil de Voucher (Yape/Plin/Transferencia) */}
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-slate-200">
                      Captura del comprobante / Voucher (JPG, PNG, WebP o PDF)
                    </label>
                    <label className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-xl border-2 border-dashed border-slate-700 hover:border-indigo-500/70 bg-slate-900/60 cursor-pointer transition-colors text-center">
                      <Upload className="h-5 w-5 text-indigo-400" />
                      <span className="text-xs font-semibold text-slate-200">
                        {uploadingVoucher
                          ? 'Subiendo comprobante...'
                          : voucherFilename
                            ? `Cambiar archivo (${voucherFilename})`
                            : 'Toca aquí para subir tu captura de Yape / Plin'}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Máximo 5 MB · Se adjunta directo a tu pedido
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        onChange={handleVoucherChange}
                        className="hidden"
                      />
                    </label>

                    {voucherFilename && (
                      <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
                        {voucherPreviewUrl ? (
                          <img
                            src={voucherPreviewUrl}
                            alt="Voucher"
                            className="h-12 w-12 rounded-lg object-cover border border-emerald-500/40 shrink-0"
                          />
                        ) : (
                          <ImageIcon className="h-5 w-5 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold truncate">
                            Comprobante listo: {voucherFilename}
                          </p>
                          <p className="text-[11px] opacity-80">
                            Se enviará automáticamente al confirmar abajo.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Observaciones o horario preferido de entrega (opcional)
                </label>
                <input
                  type="text"
                  value={customerNotes}
                  onChange={(e) => setCustomerNotes(e.target.value)}
                  placeholder="Ej. Entregar después de las 2:00 p.m."
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500"
                />
              </div>
            </section>

            {formError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitMutation.isPending || uploadingVoucher}
              className="w-full py-3.5 px-5 rounded-2xl text-sm font-bold text-white shadow-lg transition-transform active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
              style={{
                background: `linear-gradient(135deg, ${brand.brand_primary}, ${brand.brand_secondary})`,
              }}
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitMutation.isPending
                ? 'Guardando tu confirmación...'
                : 'Confirmar datos de envío'}
            </button>
          </form>
        )}

        <footer className="text-center text-[11px] text-slate-500 pt-2">
          Formulario seguro provisto para {brand.name} · Enton Suite
        </footer>
      </div>
    </div>
  );
};
