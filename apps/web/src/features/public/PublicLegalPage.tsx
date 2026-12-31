import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, FileText, ShieldCheck, Trash2 } from 'lucide-react';

export type LegalSection = 'privacidad' | 'terminos' | 'eliminar-datos';

interface PublicLegalPageProps {
  section: LegalSection;
}

const CONTACT_EMAIL = 'moiseschevar@gmail.com';
const UPDATED_AT = '31 de diciembre de 2026';

export const PublicLegalPage: React.FC<PublicLegalPageProps> = ({ section }) => {
  const navItems: Array<{
    id: LegalSection;
    to: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'privacidad', to: '/privacidad', label: 'Política de Privacidad', icon: ShieldCheck },
    { id: 'terminos', to: '/terminos', label: 'Condiciones del Servicio', icon: FileText },
    { id: 'eliminar-datos', to: '/eliminar-datos', label: 'Eliminación de Datos', icon: Trash2 },
  ];

  return (
    <div className="min-h-screen bg-[#F6F5F1] text-[#111214] font-sans antialiased">
      {/* Barra superior */}
      <header className="bg-white border-b border-[#E3E0D9] sticky top-0 z-10">
        <div className="max-w-[960px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/planes" className="flex items-center gap-2 font-extrabold text-[18px] tracking-tight">
            <span>
              Enton<span className="text-[#12A15A]">Suite</span>
            </span>
            <span className="hidden sm:inline-block font-mono text-[10px] uppercase tracking-[0.12em] text-[#7A7770] border-l border-[#E3E0D9] pl-2">
              Legal · Meta Tech Provider
            </span>
          </Link>
          <div className="flex items-center gap-4 text-[13.5px]">
            <Link to="/planes" className="text-[#55544E] hover:text-[#111214] inline-flex items-center gap-1">
              <ArrowLeft className="h-3.5 w-3.5" />
              Planes
            </Link>
            <Link
              to="/login"
              className="px-3.5 py-1.5 rounded-full bg-[#111214] text-white font-semibold hover:bg-[#24262b] transition-colors"
            >
              Ingresar
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-[960px] mx-auto px-5 sm:px-8 py-10 sm:py-12 space-y-6">
        {/* Pestañas de navegación legal */}
        <nav aria-label="Documentos legales" className="flex flex-wrap gap-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <Link
                key={item.id}
                to={item.to}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-[13px] font-semibold border transition-colors ${
                  active
                    ? 'bg-[#111214] text-white border-[#111214]'
                    : 'bg-white text-[#55544E] border-[#E3E0D9] hover:text-[#111214]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <article className="bg-white border border-[#E3E0D9] rounded-3xl p-6 sm:p-10 shadow-sm space-y-6 leading-relaxed text-[14.5px] text-[#33322E]">
          {section === 'privacidad' && (
            <>
              <div className="space-y-2 border-b border-[#ECEAE5] pb-5">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#12A15A] font-semibold">
                  Documento Oficial · Enton Suite &amp; EntonGrowth
                </p>
                <h1 className="text-[28px] sm:text-[34px] font-extrabold tracking-tight text-[#111214]">
                  Política de Privacidad
                </h1>
                <p className="text-[13px] text-[#7A7770]">
                  Última actualización: {UPDATED_AT} · Responsable: Enton Suite (Enton Developers / Monni Agency, Lima, Perú)
                </p>
              </div>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">1. Responsable y contacto</h2>
                <p>
                  <strong>Enton Suite</strong> (integrando el módulo analítico <strong>EntonGrowth</strong>), operado por <strong>Enton Developers / Monni Agency</strong> desde Lima, Perú, es una plataforma SaaS B2B de gestión comercial (CRM), atención omnicanal oficial y atribución publicitaria. Para consultas de privacidad o ejercicio de derechos, escríbenos a{' '}
                  <a className="text-[#0E8549] font-semibold underline" href={`mailto:${CONTACT_EMAIL}`}>
                    {CONTACT_EMAIL}
                  </a>.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">2. Datos que recopilamos y procesamos</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li><strong>Datos de cuenta:</strong> nombre, correo electrónico, rol dentro de la empresa cliente y credenciales protegidas mediante hash criptográfico.</li>
                  <li><strong>Integraciones con Meta (WhatsApp Cloud API, Instagram Messaging y Meta Ads / CAPI):</strong> identificadores técnicos necesarios (<code>WABA ID</code>, <code>Phone Number ID</code>, <code>Instagram Account ID</code>, <code>Ad Account ID</code>, <code>Pixel/Dataset ID</code>) y tokens de autorización otorgados mediante <em>Embedded Signup</em> o conexión directa.</li>
                  <li><strong>Datos comerciales del cliente (tenant):</strong> contactos, leads, oportunidades, pedidos, métricas de campañas publicitarias, eventos de conversión (CAPI) y mensajes enviados o recibidos por canales oficiales conectados.</li>
                  <li><strong>Archivos multimedia:</strong> imágenes, audios, documentos y plantillas gestionados en el marco de la atención al cliente.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">3. Uso estricto de los datos</h2>
                <p>
                  Tratamos los datos únicamente para operar el CRM, la bandeja de mensajería oficial y la atribución publicitaria de cada empresa cliente de forma aislada (arquitectura <em>multi-tenant</em>). <strong>Nunca vendemos, alquilamos ni cedemos datos personales o mensajes a terceros</strong>, ni utilizamos los mensajes de WhatsApp o Instagram de los clientes para entrenar modelos de inteligencia artificial públicos o de terceros.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">4. Seguridad y retención</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Todo el tráfico viaja cifrado mediante <strong>HTTPS/TLS</strong>.</li>
                  <li>Los tokens de acceso y secretos de Meta se almacenan cifrados con <strong>AES-256-GCM</strong> en Cloudflare D1.</li>
                  <li>Los webhooks entrantes de Meta se verifican mediante firma criptográfica <strong>HMAC-SHA256</strong> (<code>X-Hub-Signature-256</code>).</li>
                  <li>Control de acceso estricto por empresa (<code>tenant_id</code>) y por roles (RBAC), con retención multimedia configurable en Cloudflare R2 (60 a 180 días según plan).</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">5. Proveedores de infraestructura y Meta Platforms</h2>
                <p>
                  Utilizamos <strong>Cloudflare</strong> (Workers, D1, R2 y Durable Objects) para alojar la aplicación y los datos, y las APIs oficiales de <strong>Meta Platforms</strong> para enviar/recibir mensajes de WhatsApp e Instagram, sincronizar métricas de Meta Ads y reportar eventos mediante Conversions API (CAPI) según la autorización de cada empresa cliente.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">6. Derechos del titular (ARCO y eliminación de datos)</h2>
                <p>
                  Conforme a la Ley N.° 29733 (Ley de Protección de Datos Personales del Perú) y las políticas de Meta Platform Terms, puedes solicitar el acceso, rectificación, cancelación, oposición o eliminación total de tus datos en cualquier momento. Revisa el procedimiento paso a paso en nuestra página de{' '}
                  <Link className="text-[#0E8549] font-semibold underline" to="/eliminar-datos">
                    Instrucciones para la Eliminación de Datos
                  </Link>.
                </p>
              </section>
            </>
          )}

          {section === 'terminos' && (
            <>
              <div className="space-y-2 border-b border-[#ECEAE5] pb-5">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#12A15A] font-semibold">
                  Documento Oficial · Enton Suite &amp; EntonGrowth
                </p>
                <h1 className="text-[28px] sm:text-[34px] font-extrabold tracking-tight text-[#111214]">
                  Condiciones del Servicio
                </h1>
                <p className="text-[13px] text-[#7A7770]">
                  Última actualización: {UPDATED_AT} · Dominio oficial: entonsuite.monniagency.com
                </p>
              </div>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">1. Objeto del servicio</h2>
                <p>
                  <strong>Enton Suite</strong> (incluyendo el módulo <strong>EntonGrowth</strong>) es un software como servicio (SaaS) que actúa como <strong>Proveedor de Tecnología (Tech Provider)</strong> para conectar canales oficiales de WhatsApp Business Cloud API, Instagram Messaging y Meta Ads / Conversions API a un espacio CRM privado para cada empresa cliente.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">2. Cumplimiento de políticas de Meta y WhatsApp</h2>
                <p>Cada empresa cliente es responsable de cumplir en todo momento:</p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Las <em>WhatsApp Business Messaging Policy</em> y <em>Meta Platform Terms</em>.</li>
                  <li>Obtener consentimiento previo (<em>opt-in</em>) de los destinatarios antes de iniciar conversaciones con plantillas.</li>
                  <li>No enviar spam, contenido ilícito, engañoso o prohibido por las políticas comerciales de Meta.</li>
                  <li>Mantener vigente la verificación y calidad de su portafolio y número de WhatsApp Business.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">3. Planes, facturación y tarifas de Meta</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>El acceso a la plataforma se rige por la suscripción mensual seleccionada (planes vigentes publicados en <Link to="/planes" className="text-[#0E8549] font-semibold underline">/planes</Link>) y el pago de instalación acordado.</li>
                  <li><strong>Tarifas de mensajería de Meta:</strong> no están incluidas en la suscripción de Enton Suite. Las conversaciones o plantillas facturables se abonan directamente por el cliente a Meta Platforms mediante su propio método de pago en Meta Business Manager.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">4. Propiedad de los datos</h2>
                <p>
                  Los contactos, conversaciones, pedidos, catálogos y registros comerciales pertenecen en un <strong>100% a la empresa cliente</strong>. Enton Suite solo actúa como encargado de tratamiento tecnológico para prestar el servicio contratado y permite la exportación o eliminación de los datos a solicitud del propietario de la cuenta.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">5. Disponibilidad, suspensión y limitación</h2>
                <p>
                  Trabajamos para mantener la plataforma operativa con altos estándares de disponibilidad sobre infraestructura en la nube. Enton Suite podrá suspender temporalmente una cuenta en caso de uso abusivo, infracción grave de las políticas de Meta o falta de pago vencida. No respondemos por interrupciones externas atribuibles a Meta Platforms, operadoras telefónicas o pasarelas de pago de terceros.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">6. Ley aplicable y contacto</h2>
                <p>
                  Estas condiciones se rigen por las leyes de la República del Perú (jurisdicción de Lima). Para cualquier consulta contractual o reporte de abuso, contáctanos en{' '}
                  <a className="text-[#0E8549] font-semibold underline" href={`mailto:${CONTACT_EMAIL}`}>
                    {CONTACT_EMAIL}
                  </a>.
                </p>
              </section>
            </>
          )}

          {section === 'eliminar-datos' && (
            <>
              <div className="space-y-2 border-b border-[#ECEAE5] pb-5">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#12A15A] font-semibold">
                  Cumplimiento Meta Platform Terms · Data Deletion
                </p>
                <h1 className="text-[28px] sm:text-[34px] font-extrabold tracking-tight text-[#111214]">
                  Instrucciones para la Eliminación de Datos de Usuario
                </h1>
                <p className="text-[13px] text-[#7A7770]">
                  Última actualización: {UPDATED_AT} · Aplica a usuarios y empresas conectadas vía Meta / WhatsApp
                </p>
              </div>

              <p>
                Si conectaste tu cuenta de Facebook, portafolio comercial, número de WhatsApp Business, Instagram o cuenta publicitaria a <strong>Enton Suite</strong>, puedes revocar el acceso y solicitar la eliminación definitiva de todos tus datos siguiendo estos pasos:
              </p>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="rounded-2xl bg-[#F6F5F1] border border-[#E3E0D9] p-5 space-y-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#0E8549] font-bold">
                    Paso 1 · Revocar en Meta / Facebook
                  </span>
                  <ol className="list-decimal pl-5 space-y-1.5 text-[13.5px]">
                    <li>Abre tu perfil de Facebook vinculado al portafolio.</li>
                    <li>Ve a <strong>Configuración y privacidad → Configuración</strong>.</li>
                    <li>Entra a <strong>Integraciones comerciales</strong> (<em>Business Integrations</em>).</li>
                    <li>Ubica <strong>Enton Suite</strong> y haz clic en <strong>Eliminar</strong>.</li>
                  </ol>
                </div>

                <div className="rounded-2xl bg-[#F6F5F1] border border-[#E3E0D9] p-5 space-y-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#0E8549] font-bold">
                    Paso 2 · Solicitar borrado total en Enton Suite
                  </span>
                  <p className="text-[13.5px]">
                    Envía un correo a{' '}
                    <a className="text-[#0E8549] font-semibold underline" href={`mailto:${CONTACT_EMAIL}?subject=Eliminaci%C3%B3n%20de%20datos%20-%20Enton%20Suite`}>
                      {CONTACT_EMAIL}
                    </a>{' '}
                    con el asunto <strong>&ldquo;Eliminación de datos - Enton Suite&rdquo;</strong> incluyendo:
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-[13.5px]">
                    <li>Correo electrónico registrado en tu cuenta.</li>
                    <li>Nombre de tu empresa (tenant).</li>
                    <li>Opcional: tu <code>WABA ID</code> o <code>Phone Number ID</code>.</li>
                  </ul>
                </div>
              </div>

              <section className="space-y-2">
                <h2 className="text-[17px] font-bold text-[#111214]">Qué datos se eliminan</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Tokens de acceso y secretos cifrados de WhatsApp Cloud API, Instagram y Meta Ads.</li>
                  <li>Suscripciones de webhooks y registros de integración vinculados al espacio.</li>
                  <li>Contactos, conversaciones, mensajes, oportunidades y archivos multimedia alojados en Cloudflare D1 y R2 asociados a la cuenta o empresa.</li>
                  <li>Usuarios y sesiones activas (<em>refresh tokens</em> revocados de inmediato).</li>
                </ul>
              </section>

              <div className="rounded-2xl bg-[#E3F5EB] border border-[#12A15A]/30 p-5 text-[13.5px] text-[#0c5132]">
                <strong>Plazo de atención garantizado:</strong> La revocación de tokens y recepción de webhooks se ejecuta en un plazo máximo de <strong>48 horas</strong> tras validar la identidad del solicitante, y la eliminación definitiva de bases de datos y archivos multimedia se completa dentro de <strong>15 días hábiles</strong> (siempre en menos de 30 días), enviándote confirmación escrita por correo electrónico.
              </div>
            </>
          )}
        </article>
      </main>

      <footer className="border-t border-[#E3E0D9] py-6 text-[12.5px] text-[#7A7770]">
        <div className="max-w-[960px] mx-auto px-5 sm:px-8 flex flex-col sm:flex-row justify-between gap-2">
          <span>Enton Suite · Enton Developers / Monni Agency · Lima, Perú</span>
          <span>Contacto: {CONTACT_EMAIL}</span>
        </div>
      </footer>
    </div>
  );
};
