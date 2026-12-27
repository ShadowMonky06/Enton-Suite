import React, { useMemo, useState } from 'react';
import { Printer, QrCode, StickyNote, FileSpreadsheet } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import {
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
} from '../../lib/formatters';
import { generateQrMatrix, renderQrSvgString } from '../../lib/qrCode';
import { FulfillmentItem } from '../../types/api';

type LabelLayoutMode = 'thermal_100x150' | 'a4_4up';

interface ShippingLabelsModalProps {
  open: boolean;
  onClose: () => void;
  items: FulfillmentItem[];
  currency: string;
  tenantName: string;
  tenantId: string;
  onPrinted?: (saleIds: string[]) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortOrderCode(item: FulfillmentItem): string {
  if (item.tracking_token) {
    return item.tracking_token.replace(/^trk_/, '').slice(0, 8).toUpperCase();
  }
  return item.id.replace(/^dos_/, '').slice(0, 8).toUpperCase();
}

function buildTrackUrl(item: FulfillmentItem): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://entonsuite.monniagency.com';
  return item.tracking_token
    ? `${origin}/track/${item.tracking_token}`
    : `${origin}/deals/${item.deal_id}`;
}

function buildPrintableHtml(params: {
  items: FulfillmentItem[];
  layout: LabelLayoutMode;
  currency: string;
  senderName: string;
  senderPhone: string;
  senderOrigin: string;
}): string {
  const { items, layout, currency, senderName, senderPhone, senderOrigin } =
    params;
  const isThermal = layout === 'thermal_100x150';
  const todayStr = new Date().toLocaleDateString('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const cardsHtml = items
    .map((item) => {
      const code = shortOrderCode(item);
      const trackUrl = buildTrackUrl(item);
      const qrSvg = renderQrSvgString(trackUrl, isThermal ? 96 : 82);
      const waDisp = getContactWhatsAppDisplay(
        {
          phone: item.contact_phone,
          whatsapp_username: item.contact_whatsapp_username,
          whatsapp_bsuid: item.contact_whatsapp_bsuid,
        },
        currency
      );
      const phoneLabel = waDisp.canOpenWhatsApp
        ? waDisp.label
        : item.contact_phone || 'Sin teléfono';
      const balanceDue = item.balance_due_cents ?? item.gross_revenue_cents;
      const paidCents = item.paid_cents ?? 0;
      const hasCod = balanceDue > 0 && item.fulfillment_status !== 'returned';

      const variantsHtml =
        item.variants.length > 0
          ? item.variants
              .map(
                (v) =>
                  `<div class="sku-row"><span><strong>${v.quantity}×</strong> ${escapeHtml(v.product_name)} · ${escapeHtml(v.variant_label)}</span><span class="sku-code">${escapeHtml(v.sku)}</span></div>`
              )
              .join('')
          : `<div class="sku-row"><span>${item.quantity_packs}× ${escapeHtml(item.offer_name)} (${item.total_units} ud.)</span></div>`;

      return `
        <section class="label-card">
          <div class="lbl-top">
            <div>
              <div class="sender-name">${escapeHtml(senderName || 'Enton Suite')}</div>
              <div class="sender-sub">${[senderOrigin, senderPhone].filter(Boolean).map(escapeHtml).join(' · ') || 'Despacho comercial'}</div>
            </div>
            <div class="order-box">
              <div class="order-code">#${escapeHtml(code)}</div>
              <div class="order-date">${escapeHtml(todayStr)}</div>
            </div>
          </div>

          <div class="courier-bar">
            <span><strong>COURIER:</strong> ${escapeHtml(item.courier_name || 'Por asignar (Shalom / Olva / Motorizado)')}</span>
            ${
              item.courier_tracking_code
                ? `<span class="guide-pill">GUÍA: ${escapeHtml(item.courier_tracking_code)}</span>`
                : ''
            }
          </div>

          <div class="recipient-box">
            <div class="section-kicker">DESTINATARIO</div>
            <div class="recipient-name">${escapeHtml(item.contact_name || item.deal_title)}</div>
            <div class="recipient-meta">
              <span><strong>TEL/WA:</strong> ${escapeHtml(phoneLabel)}</span>
              ${
                item.contact_document_id
                  ? `<span><strong>DNI/DOC:</strong> ${escapeHtml(item.contact_document_id)}</span>`
                  : ''
              }
            </div>
            ${
              item.contact_city
                ? `<div class="recipient-line"><strong>CIUDAD / DESTINO:</strong> ${escapeHtml(item.contact_city)}</div>`
                : ''
            }
            ${
              item.shipping_address
                ? `<div class="recipient-line"><strong>DIRECCIÓN / AGENCIA:</strong> ${escapeHtml(item.shipping_address)}</div>`
                : `<div class="recipient-line muted">Dirección / agencia: ___________________________</div>`
            }
            ${
              item.shipping_reference
                ? `<div class="recipient-line"><strong>REF:</strong> ${escapeHtml(item.shipping_reference)}</div>`
                : ''
            }
          </div>

          <div class="items-box">
            <div class="section-kicker">CONTENIDO (${item.total_units} UD. · ${escapeHtml(item.offer_name)})</div>
            ${variantsHtml}
          </div>

          <div class="bottom-row">
            <div class="cod-col">
              ${
                hasCod
                  ? `<div class="cod-alert">
                       <div class="cod-title">COBRAR CONTRA ENTREGA (COD)</div>
                       <div class="cod-amount">${escapeHtml(formatMoneyFromCents(balanceDue, currency))}</div>
                       ${
                         paidCents > 0
                           ? `<div class="cod-sub">Total ${escapeHtml(formatMoneyFromCents(item.gross_revenue_cents, currency))} · Abonó ${escapeHtml(formatMoneyFromCents(paidCents, currency))}</div>`
                           : `<div class="cod-sub">Efectivo / Yape / Plin al recibir</div>`
                       }
                     </div>`
                  : `<div class="cod-paid">
                       <div class="cod-title">PAGADO COMPLETO ✓</div>
                       <div class="cod-sub">NO COBRAR AL ENTREGAR</div>
                       <div class="cod-sub">Valor: ${escapeHtml(formatMoneyFromCents(item.gross_revenue_cents, currency))}</div>
                     </div>`
              }
              <div class="sign-line">Recibí conforme (Firma / DNI): ________________</div>
            </div>
            <div class="qr-col">
              ${qrSvg}
              <div class="qr-caption">Rastrea tu pedido</div>
            </div>
          </div>
        </section>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Rótulos de Despacho (${items.length})</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #000000;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    ${
      isThermal
        ? `
      @page { size: 100mm 150mm; margin: 0; }
      .sheet { width: 100mm; }
      .label-card {
        width: 96mm;
        min-height: 144mm;
        margin: 2mm auto;
        padding: 3.5mm;
        border: 1.5pt solid #000;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        page-break-after: always;
        break-after: page;
      }
      .label-card:last-child { page-break-after: auto; break-after: auto; }
    `
        : `
      @page { size: A4 portrait; margin: 8mm; }
      .sheet {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 6mm;
      }
      .label-card {
        border: 1.4pt solid #000;
        padding: 4mm;
        min-height: 132mm;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        break-inside: avoid;
        page-break-inside: avoid;
      }
    `
    }
    .lbl-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 1.5pt solid #000;
      padding-bottom: 2.5mm;
      gap: 2mm;
    }
    .sender-name { font-size: ${isThermal ? '12pt' : '10.5pt'}; font-weight: 800; text-transform: uppercase; letter-spacing: 0.02em; }
    .sender-sub { font-size: ${isThermal ? '7.5pt' : '7pt'}; color: #222; margin-top: 1pt; }
    .order-box { text-align: right; }
    .order-code { font-size: ${isThermal ? '12pt' : '10.5pt'}; font-weight: 900; font-family: monospace; }
    .order-date { font-size: 7.5pt; color: #333; }
    .courier-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 2mm;
      background: #111;
      color: #fff;
      padding: 1.8mm 2.5mm;
      font-size: ${isThermal ? '8pt' : '7.2pt'};
      margin-top: 2mm;
      border-radius: 1.5mm;
    }
    .guide-pill { font-family: monospace; font-weight: 700; }
    .section-kicker {
      font-size: 6.8pt;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #333;
      margin-bottom: 1.2mm;
    }
    .recipient-box {
      border: 1pt solid #000;
      padding: 2.5mm;
      margin-top: 2mm;
      border-radius: 1.5mm;
    }
    .recipient-name { font-size: ${isThermal ? '12pt' : '10.5pt'}; font-weight: 800; margin-bottom: 1.2mm; }
    .recipient-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 3mm;
      font-size: ${isThermal ? '8.5pt' : '7.6pt'};
      margin-bottom: 1mm;
    }
    .recipient-line { font-size: ${isThermal ? '8.2pt' : '7.4pt'}; line-height: 1.3; margin-top: 0.8mm; }
    .recipient-line.muted { color: #555; }
    .items-box {
      border-top: 1pt dashed #000;
      border-bottom: 1pt dashed #000;
      padding: 2mm 0;
      margin-top: 2mm;
      flex: 1;
    }
    .sku-row {
      display: flex;
      justify-content: space-between;
      gap: 2mm;
      font-size: ${isThermal ? '8pt' : '7.2pt'};
      line-height: 1.35;
      margin-bottom: 0.8mm;
    }
    .sku-code { font-family: monospace; font-size: 7pt; color: #333; white-space: nowrap; }
    .bottom-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 2.5mm;
      margin-top: 2mm;
    }
    .cod-col { flex: 1; }
    .cod-alert {
      border: 2pt solid #000;
      background: #000;
      color: #fff;
      padding: 2mm 2.5mm;
      border-radius: 1.5mm;
      text-align: center;
    }
    .cod-paid {
      border: 1.5pt solid #000;
      background: #fff;
      color: #000;
      padding: 2mm 2.5mm;
      border-radius: 1.5mm;
      text-align: center;
    }
    .cod-title { font-size: 7pt; font-weight: 800; letter-spacing: 0.06em; }
    .cod-amount { font-size: ${isThermal ? '14pt' : '12pt'}; font-weight: 900; margin: 0.8mm 0; font-family: monospace; }
    .cod-sub { font-size: 6.8pt; opacity: 0.9; }
    .sign-line { font-size: 6.8pt; color: #333; margin-top: 2.5mm; }
    .qr-col { text-align: center; flex-shrink: 0; }
    .qr-col svg { display: block; border: 0.8pt solid #000; }
    .qr-caption { font-size: 6.5pt; font-weight: 700; margin-top: 0.8mm; }
  </style>
</head>
<body>
  <main class="sheet">${cardsHtml}</main>
</body>
</html>`;
}

export const ShippingLabelsModal: React.FC<ShippingLabelsModalProps> = ({
  open,
  onClose,
  items,
  currency,
  tenantName,
  tenantId,
  onPrinted,
}) => {
  const storageKey = `enton_sender_meta_${tenantId || 'default'}`;
  const initialSender = useMemo(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        return JSON.parse(raw) as {
          name?: string;
          phone?: string;
          origin?: string;
        };
      }
    } catch {
      // ignorar
    }
    return {};
  }, [storageKey]);

  const [layout, setLayout] = useState<LabelLayoutMode>('thermal_100x150');
  const [senderName, setSenderName] = useState(
    initialSender.name || tenantName || ''
  );
  const [senderPhone, setSenderPhone] = useState(initialSender.phone || '');
  const [senderOrigin, setSenderOrigin] = useState(
    initialSender.origin || 'Lima, Perú'
  );

  const previewQrs = useMemo(() => {
    const map = new Map<string, { total: number; pathD: string }>();
    for (const item of items) {
      try {
        const matrix = generateQrMatrix(buildTrackUrl(item));
        const n = matrix.length;
        const quiet = 4;
        const paths: string[] = [];
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (matrix[r][c]) {
              paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
            }
          }
        }
        map.set(item.id, { total: n + quiet * 2, pathD: paths.join('') });
      } catch {
        // fallback icon
      }
    }
    return map;
  }, [items]);

  const persistSender = (next: {
    name: string;
    phone: string;
    origin: string;
  }) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignorar
    }
  };

  const handlePrint = () => {
    if (items.length === 0) return;
    persistSender({
      name: senderName,
      phone: senderPhone,
      origin: senderOrigin,
    });

    const html = buildPrintableHtml({
      items,
      layout,
      currency,
      senderName: senderName.trim() || tenantName || 'Enton Suite',
      senderPhone: senderPhone.trim(),
      senderOrigin: senderOrigin.trim(),
    });

    const win = window.open('', '_blank', 'width=900,height=720');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      setTimeout(() => {
        win.focus();
        win.print();
      }, 180);
    } else {
      // Fallback limpio vía iframe oculto si el navegador bloqueó ventanas emergentes
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      const doc = iframe.contentWindow?.document;
      if (doc) {
        doc.open();
        doc.write(html);
        doc.close();
        setTimeout(() => {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          setTimeout(() => iframe.remove(), 1500);
        }, 250);
      }
    }

    onPrinted?.(items.map((i) => i.id));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Rótulos / Guías de Despacho (${items.length})`}
      subtitle="Impresión vectorial nítida con DNI, WhatsApp, SKU exactos, saldo COD y QR de seguimiento en vivo."
      size="xl"
    >
      <div className="space-y-4">
        {/* Controles de formato y remitente */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800">
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Formato de papel / impresora
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setLayout('thermal_100x150')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                  layout === 'thermal_100x150'
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <StickyNote className="h-3.5 w-3.5 shrink-0" />
                Térmica 100×150 mm
              </button>
              <button
                type="button"
                onClick={() => setLayout('a4_4up')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                  layout === 'a4_4up'
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                Hoja A4 (4 guías)
              </button>
            </div>
            <p className="text-[11px] text-slate-400">
              {layout === 'thermal_100x150'
                ? 'Compatible con Zebra, Xprinter, 4Barcode (4×6") para pegar directo en cajas o bolsas Shalom/Olva.'
                : 'Imprime 4 rótulos por hoja A4 estándar listos para recortar con guillotina o tijera.'}
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Datos del remitente (tu tienda)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Nombre tienda"
                className="px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
              <input
                value={senderPhone}
                onChange={(e) => setSenderPhone(e.target.value)}
                placeholder="WhatsApp tienda"
                className="px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
              <input
                value={senderOrigin}
                onChange={(e) => setSenderOrigin(e.target.value)}
                placeholder="Origen (ej. Lima)"
                className="px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
              />
            </div>
          </div>
        </div>

        {/* Vista previa real en alto contraste (blanco/negro fiel al papel impreso) */}
        <div className="max-h-[52vh] overflow-y-auto pr-1 grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((item) => {
            const code = shortOrderCode(item);
            const waDisp = getContactWhatsAppDisplay(
              {
                phone: item.contact_phone,
                whatsapp_username: item.contact_whatsapp_username,
                whatsapp_bsuid: item.contact_whatsapp_bsuid,
              },
              currency
            );
            const balanceDue =
              item.balance_due_cents ?? item.gross_revenue_cents;
            const hasCod =
              balanceDue > 0 && item.fulfillment_status !== 'returned';
            const qrData = previewQrs.get(item.id) || null;

            return (
              <div
                key={item.id}
                className="rounded-xl border-2 border-black bg-white text-black p-3.5 flex flex-col justify-between gap-2.5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2 border-b-2 border-black pb-2">
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold uppercase tracking-wide truncate text-black">
                      {senderName || tenantName || 'Enton Suite'}
                    </p>
                    <p className="text-[10px] text-neutral-700 truncate">
                      {[senderOrigin, senderPhone].filter(Boolean).join(' · ') ||
                        'Despacho comercial'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-black font-mono text-black">
                      #{code}
                    </p>
                    <p className="text-[10px] text-neutral-600">
                      {item.courier_name || 'Courier pendiente'}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg bg-black text-white px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-bold uppercase truncate">
                    {item.courier_name || 'Shalom / Olva / Motorizado'}
                  </span>
                  {item.courier_tracking_code && (
                    <span className="font-mono font-semibold shrink-0">
                      Guía: {item.courier_tracking_code}
                    </span>
                  )}
                </div>

                <div className="rounded-lg border border-neutral-800 p-2 space-y-0.5 text-[11px]">
                  <p className="text-[9px] font-bold uppercase tracking-wider text-neutral-600">
                    Destinatario
                  </p>
                  <p className="font-extrabold text-black">
                    {item.contact_name || item.deal_title}
                  </p>
                  <p className="text-[10px] text-neutral-800">
                    <strong>Tel/WA:</strong>{' '}
                    {waDisp.canOpenWhatsApp
                      ? waDisp.label
                      : item.contact_phone || 'Sin teléfono'}
                    {item.contact_document_id
                      ? ` · DNI: ${item.contact_document_id}`
                      : ''}
                  </p>
                  {item.contact_city && (
                    <p className="text-[10px] text-neutral-800">
                      <strong>Destino:</strong> {item.contact_city}
                    </p>
                  )}
                  <p className="text-[10px] text-neutral-700">
                    <strong>Dirección/Agencia:</strong>{' '}
                    {item.shipping_address || 'Sin dirección registrada'}
                    {item.shipping_reference
                      ? ` (${item.shipping_reference})`
                      : ''}
                  </p>
                </div>

                <div className="border-y border-dashed border-neutral-700 py-1.5 space-y-0.5 text-[10px]">
                  <p className="text-[9px] font-bold uppercase text-neutral-600">
                    Contenido ({item.total_units} ud. · {item.offer_name})
                  </p>
                  {item.variants.length > 0 ? (
                    item.variants.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between gap-2 text-neutral-900"
                      >
                        <span className="truncate">
                          <strong>{v.quantity}×</strong> {v.product_name} ·{' '}
                          {v.variant_label}
                        </span>
                        <span className="font-mono text-[9px] text-neutral-600 shrink-0">
                          {v.sku}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-neutral-900">
                      {item.quantity_packs}× {item.offer_name}
                    </p>
                  )}
                </div>

                <div className="flex items-end justify-between gap-2">
                  <div
                    className={`flex-1 rounded-lg px-2.5 py-2 text-center ${
                      hasCod
                        ? 'bg-black text-white border-2 border-black'
                        : 'bg-white text-black border-2 border-black'
                    }`}
                  >
                    <p className="text-[9px] font-extrabold uppercase tracking-wider">
                      {hasCod ? 'COBRAR CONTRA ENTREGA (COD)' : 'PAGADO COMPLETO ✓'}
                    </p>
                    <p className="text-sm font-black font-mono mt-0.5">
                      {hasCod
                        ? formatMoneyFromCents(balanceDue, currency)
                        : 'NO COBRAR'}
                    </p>
                  </div>

                  <div className="shrink-0 text-center">
                    {qrData ? (
                      <div className="inline-block border border-black bg-white">
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox={`0 0 ${qrData.total} ${qrData.total}`}
                          width={84}
                          height={84}
                          shapeRendering="crispEdges"
                          role="img"
                          aria-label="Código QR de seguimiento"
                        >
                          <rect
                            width={qrData.total}
                            height={qrData.total}
                            fill="#ffffff"
                          />
                          <path d={qrData.pathD} fill="#000000" />
                        </svg>
                      </div>
                    ) : (
                      <QrCode className="h-16 w-16 text-black" />
                    )}
                    <p className="text-[8px] font-bold text-neutral-800 mt-0.5">
                      QR Seguimiento
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Barra inferior */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-800">
          <p className="text-[11px] text-slate-400">
            Al imprimir, todos estos pedidos quedarán marcados con la insignia{' '}
            <strong className="text-emerald-300">Rótulo impreso</strong> en la Cola de Despacho.
          </p>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-medium text-slate-300 hover:text-slate-100"
            >
              Cerrar
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={items.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir {items.length === 1 ? 'rótulo' : `${items.length} rótulos`}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
