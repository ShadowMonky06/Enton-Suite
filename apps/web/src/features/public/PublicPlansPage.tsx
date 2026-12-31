import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  Check,
  Lock,
  MessageSquare,
  Package,
  Sparkles,
  Target,
} from 'lucide-react';
import { apiClient } from '../../lib/apiClient';
import { SaasPlanCatalogItem } from '../../types/api';

function formatPen(cents: number, currency = 'PEN'): string {
  const symbol = currency === 'USD' ? 'US$' : 'S/';
  const amount = Math.round(cents / 100);
  return `${symbol} ${amount.toLocaleString('es-PE')}`;
}

const DEMO_MODULES: Record<string, string[]> = {
  crece: ['Inicio', 'Anuncios', 'Chats'],
  escala: ['Inicio', 'Anuncios', 'Chats', 'Pedidos', 'Stock'],
  ascension: ['Inicio', 'Anuncios', 'Chats', 'Pedidos', 'Stock', 'Embudo'],
};

const ALL_MENU = ['Inicio', 'Anuncios', 'Chats', 'Pedidos', 'Stock', 'Embudo'];

const PERSONAL_MODS = [
  { id: 'tablero', title: 'Tablero de dirección', desc: 'Ventas, ganancia y metas' },
  { id: 'anuncios', title: 'Anuncios + CAPI', desc: 'Retorno real por campaña' },
  { id: 'pedidos', title: 'Pedidos y stock', desc: 'De la venta al despacho' },
  { id: 'whatsapp', title: 'Bandeja WhatsApp', desc: 'Tu número oficial API' },
  { id: 'marcas', title: 'Varias marcas', desc: 'Un panel, varias tiendas' },
  { id: 'erp', title: 'Integración ERP', desc: 'Tu sistema conectado' },
];

export const PublicPlansPage: React.FC = () => {
  const { data, isLoading } = useQuery({
    queryKey: ['public-plans'],
    queryFn: apiClient.getPublicPlans,
    staleTime: 60_000,
  });

  const plans = data?.plans ?? [];
  const defaultFeatured =
    plans.find((p) => p.is_featured)?.slug ?? plans[0]?.slug ?? 'escala';

  const [selectedSlug, setSelectedSlug] = useState<string>('escala');
  const [personalSelected, setPersonalSelected] = useState<string[]>([
    'tablero',
    'anuncios',
    'whatsapp',
  ]);

  // Formulario recomendador
  const [rubro, setRubro] = useState('');
  const [pauta, setPauta] = useState('Hasta S/ 10,000/mes');
  const [equipo, setEquipo] = useState('1 a 3 asesores');
  const [nombre, setNombre] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [whatsapp, setWhatsapp] = useState('');

  useEffect(() => {
    if (plans.length > 0 && selectedSlug !== 'personal') {
      const exists = plans.some((p) => p.slug === selectedSlug);
      if (!exists) setSelectedSlug(defaultFeatured);
    }
  }, [plans, selectedSlug, defaultFeatured]);

  const activePlan: SaasPlanCatalogItem | null = useMemo(() => {
    if (selectedSlug === 'personal') return null;
    return plans.find((p) => p.slug === selectedSlug) ?? plans[0] ?? null;
  }, [plans, selectedSlug]);

  const recommendedPlanName = useMemo(() => {
    if (pauta === 'Más de S/ 50,000/mes' || equipo === '7 o más asesores') {
      return plans.find((p) => p.slug === 'ascension')?.name ?? 'Ascensión';
    }
    if (pauta === 'S/ 10,000–50,000/mes' || equipo === '4 a 6 asesores') {
      return plans.find((p) => p.slug === 'escala')?.name ?? 'Escala';
    }
    return plans.find((p) => p.slug === 'crece')?.name ?? 'Crece';
  }, [pauta, equipo, plans]);

  const extraUserLabel = formatPen(
    data?.extras.extra_user_price_cents ?? 3900,
    data?.extras.currency ?? 'PEN'
  );
  const taxNote = data?.extras.tax_note ?? 'Sin IGV';
  const metaTiers = data?.extras.meta_spend_tiers ?? [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen =
      selectedSlug === 'personal'
        ? `Personalizado (${personalSelected.length} módulos)`
        : activePlan?.name ?? recommendedPlanName;
    const text = [
      'Hola equipo de Enton, quiero info sobre EntonGrowth / Enton Suite:',
      `• Plan de interés: ${chosen}`,
      `• Recomendado: ${recommendedPlanName}`,
      rubro ? `• Rubro: ${rubro}` : '',
      `• Inversión Meta Ads: ${pauta}`,
      `• Equipo WhatsApp: ${equipo}`,
      nombre ? `• Nombre: ${nombre}` : '',
      empresa ? `• Empresa: ${empresa}` : '',
      whatsapp ? `• WhatsApp: ${whatsapp}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const url = `https://wa.me/51999999999?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const togglePersonalMod = (id: string) => {
    setPersonalSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const activeMenuUnlocked = activePlan
    ? DEMO_MODULES[activePlan.slug] ?? DEMO_MODULES.crece
    : DEMO_MODULES.ascension;

  return (
    <div className="min-h-screen bg-[#F6F5F1] text-[#111214] font-sans antialiased">
      {/* Barra familia */}
      <div className="bg-[#111214] text-[#CFCDC6] text-[12px]">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-10 flex items-center gap-5 overflow-x-auto whitespace-nowrap">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-white font-semibold flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-[2px] bg-[#12A15A]" />
            Enton Developers
          </span>
          <span className="text-white font-semibold">EntonSuite · CRM &amp; Tableros</span>
          <a href="#planes" className="text-[#9F9D97] hover:text-white transition-colors">
            Planes
          </a>
          <a href="#extras" className="text-[#9F9D97] hover:text-white transition-colors">
            Extras y pauta
          </a>
        </div>
      </div>

      {/* Nav principal */}
      <nav className="sticky top-0 z-20 bg-[#F6F5F1]/92 backdrop-blur-md border-b border-[#E3E0D9]">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-[68px] flex items-center gap-6">
          <a href="#inicio" className="flex items-center gap-2.5 font-extrabold text-[20px] tracking-tight">
            <span>
              Enton<span className="text-[#12A15A]">Suite</span>
            </span>
            <span className="hidden sm:inline-block font-mono text-[9.5px] uppercase tracking-[0.12em] text-[#7A7770] border-l border-[#E3E0D9] pl-2.5 leading-tight">
              Con EntonGrowth
              <br />
              integrado
            </span>
          </a>
          <div className="ml-auto flex items-center gap-5 text-[14px] text-[#55544E]">
            <a href="#que-hace" className="hidden md:inline hover:text-[#111214]">
              Qué hace
            </a>
            <a href="#planes" className="hidden md:inline hover:text-[#111214]">
              Planes
            </a>
            <a href="#extras" className="hidden md:inline hover:text-[#111214]">
              Extras
            </a>
            <Link to="/login" className="font-semibold text-[#111214] hover:text-[#12A15A]">
              Ingresar
            </Link>
            <a
              href="#contacto"
              className="hidden sm:inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-[#12A15A] hover:bg-[#0e8549] text-white font-bold text-[14px] transition-colors"
            >
              Cotizar ahora
              <ArrowRight className="h-4 w-4" />
            </a>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <header id="inicio" className="py-12 sm:py-16 lg:py-20">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 grid lg:grid-cols-[1fr_1.05fr] gap-12 items-center">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#12A15A] flex items-center gap-2 mb-4 font-semibold">
              <span className="w-2 h-2 rounded-[2px] bg-[#12A15A]" />
              Del anuncio al chat hasta la ganancia real
            </p>
            <h1 className="text-[38px] sm:text-[52px] lg:text-[58px] leading-[1.03] tracking-[-0.04em] font-extrabold">
              Deja de unir <span className="text-[#B4232B]">Excel + chats</span>. Tu negocio,{' '}
              <span className="text-[#12A15A]">en orden.</span>
            </h1>
            <p className="text-[17px] sm:text-[18px] leading-relaxed text-[#55544E] mt-5 mb-7 max-w-[34em]">
              EntonSuite une tu bandeja oficial de WhatsApp, tus pedidos y EntonGrowth (Meta Ads + API de Conversiones) en un solo tablero. Sabes qué anuncio te deja dinero de verdad.
            </p>
            <div className="flex flex-wrap gap-3">
              <a
                href="#contacto"
                className="inline-flex items-center justify-center gap-2 h-[50px] px-6 rounded-full bg-[#12A15A] hover:bg-[#0e8549] text-white font-bold text-[16px] shadow-[0_10px_24px_-12px_rgba(18,161,90,0.7)] transition-colors"
              >
                Arma tu plan en 1 min
                <ArrowRight className="h-4 w-4" />
              </a>
              <a
                href="#planes"
                className="inline-flex items-center justify-center h-[50px] px-5 rounded-full border border-[#E3E0D9] bg-white hover:bg-[#FAF9F6] font-semibold text-[15px] transition-colors"
              >
                Ver planes ↓
              </a>
            </div>
            <p className="mt-4 text-[13px] text-[#7A7770]">
              Planes en soles desde {plans[0] ? formatPen(plans[0].monthly_price_cents, plans[0].currency) : 'S/ 269'}/mes · {taxNote} · Tus datos son tuyos
            </p>
          </div>

          {/* Visual tablero hero */}
          <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#E3E0D9] shadow-[0_30px_60px_-28px_rgba(0,0,0,0.28)] space-y-3">
            <div className="flex items-center justify-between text-[12px] text-[#7A7770] pb-2 border-b border-[#ECEAE5]">
              <span className="font-bold text-[#111214]">Resumen comercial · Marca ejemplo</span>
              <span className="font-mono text-[10px] text-[#12A15A] font-semibold">● EN VIVO</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { lbl: 'Ventas atribuidas', val: 'S/ 150,316', tag: '+12.4%', tone: 'ok' },
                { lbl: 'Inversión Meta Ads', val: 'S/ 49,147', tag: 'Vigilar', tone: 'warn' },
                { lbl: 'Ganancia neta real', val: 'S/ 49,153', tag: 'Rentable', tone: 'ok' },
                { lbl: 'Retorno real (ROAS)', val: '3.06x', tag: 'Meta 3.0x', tone: 'ok' },
              ].map((k) => (
                <div key={k.lbl} className="border border-[#ECEAE5] rounded-2xl p-3">
                  <span className="block text-[11px] font-semibold text-[#7A7770]">{k.lbl}</span>
                  <b className="block text-[20px] sm:text-[22px] tracking-tight tabular-nums my-1">
                    {k.val}
                  </b>
                  <span
                    className={`inline-block text-[10.5px] font-bold rounded-md px-2 py-0.5 ${
                      k.tone === 'warn'
                        ? 'bg-[#FBEFD5] text-[#8A5A0B]'
                        : 'bg-[#E3F5EB] text-[#0E8549]'
                    }`}
                  >
                    {k.tag}
                  </span>
                </div>
              ))}
            </div>
            <div className="border border-[#ECEAE5] rounded-2xl p-3 space-y-2">
              <div className="text-[12px] font-bold">Avance vs. metas del mes</div>
              {[
                { label: 'Ventas', val: 'S/ 150,316 / S/ 185,000', pct: 81 },
                { label: 'Ganancia neta', val: 'S/ 49,153 / S/ 60,000', pct: 82 },
              ].map((m) => (
                <div key={m.label} className="text-[11px] text-[#55544E]">
                  <div className="flex justify-between">
                    <span>{m.label}</span>
                    <b className="text-[#111214]">{m.val}</b>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#EDEBE6] mt-1 overflow-hidden">
                    <div className="h-full rounded-full bg-[#12A15A]" style={{ width: `${m.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Qué hace */}
      <section id="que-hace" className="bg-white border-y border-[#E3E0D9] py-16 sm:py-20">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#12A15A] font-semibold mb-3">
            Por qué no somos otro CRM más
          </p>
          <h2 className="text-[28px] sm:text-[40px] leading-[1.08] tracking-[-0.035em] font-extrabold max-w-[19em]">
            Leadsales + Excel + reportes manuales vs. Enton en un solo tablero.
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-10">
            {[
              {
                icon: BarChart3,
                title: 'Tablero de dirección',
                desc: 'Ventas, ganancia neta, costo por venta real y metas diarias sin cruzar hojas de Excel.',
                tag: 'Desde Crece',
              },
              {
                icon: Package,
                title: 'Operación en orden',
                desc: 'Pedidos, stock por variante, alertas de reposición y seguimiento público para clientes.',
                tag: 'Desde Escala',
              },
              {
                icon: MessageSquare,
                title: 'CRM y WhatsApp oficial',
                desc: 'Bandeja multi-agente con tu número oficial API, etapas, respuestas rápidas y SLA.',
                tag: 'En todos los planes',
              },
              {
                icon: Target,
                title: 'Meta CAPI con ventas reales',
                desc: 'Enviamos las compras cerradas en el chat directo a Meta para bajar tu costo por venta.',
                tag: 'Desde Crece',
              },
            ].map((s) => {
              const Icon = s.icon;
              return (
                <article
                  key={s.title}
                  className="bg-[#F6F5F1] rounded-2xl p-6 flex flex-col gap-3 border border-[#ECEAE5]"
                >
                  <span className="w-11 h-11 rounded-xl bg-white border border-[#E3E0D9] grid place-items-center">
                    <Icon className="h-5 w-5 text-[#12A15A]" />
                  </span>
                  <h3 className="text-[18px] font-bold tracking-tight">{s.title}</h3>
                  <p className="text-[14px] text-[#55544E] leading-relaxed">{s.desc}</p>
                  <span className="mt-auto pt-2 font-mono text-[10px] uppercase tracking-[0.1em] text-[#7A7770]">
                    {s.tag}
                  </span>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Planes interactivos alimentados en vivo desde D1 */}
      <section id="planes" className="py-16 sm:py-20">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#12A15A] font-semibold mb-3">
            Una sola lista · en vivo desde nuestro panel
          </p>
          <h2 className="text-[28px] sm:text-[40px] leading-[1.08] tracking-[-0.035em] font-extrabold max-w-[18em]">
            Elige tu plan. Sube cuando tu equipo y tus ventas crezcan.
          </h2>
          <p className="text-[16px] text-[#55544E] mt-3 max-w-[42em]">
            Cada plan incluye EntonSuite + EntonGrowth hasta S/ 10,000/mes de inversión en Meta Ads. Instalación obligatoria única según alcance.
          </p>

          {isLoading ? (
            <div className="mt-8 bg-white border border-[#E3E0D9] rounded-3xl p-8 text-center text-sm text-[#7A7770]">
              Cargando planes actualizados...
            </div>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Planes"
                className="inline-flex gap-1.5 p-1.5 bg-[#EAE7DF] rounded-full mt-8 max-w-full overflow-x-auto"
              >
                {plans.map((p) => (
                  <button
                    key={p.slug}
                    role="tab"
                    type="button"
                    aria-selected={selectedSlug === p.slug}
                    onClick={() => setSelectedSlug(p.slug)}
                    className={`h-11 px-5 rounded-full font-bold text-[14.5px] whitespace-nowrap transition-colors ${
                      selectedSlug === p.slug
                        ? 'bg-[#111214] text-white'
                        : 'text-[#55544E] hover:text-[#111214]'
                    }`}
                  >
                    {p.name}
                    {p.is_featured && (
                      <span className="ml-1.5 text-[11px] text-[#7BE0A6]">★</span>
                    )}
                  </button>
                ))}
                <button
                  role="tab"
                  type="button"
                  aria-selected={selectedSlug === 'personal'}
                  onClick={() => setSelectedSlug('personal')}
                  className={`h-11 px-5 rounded-full font-bold text-[14.5px] whitespace-nowrap transition-colors ${
                    selectedSlug === 'personal'
                      ? 'bg-[#111214] text-white'
                      : 'text-[#55544E] hover:text-[#111214]'
                  }`}
                >
                  Personalizado
                </button>
              </div>

              <div className="grid lg:grid-cols-[0.88fr_1.12fr] gap-8 mt-6 items-start">
                {/* Tarjeta del plan seleccionado */}
                <div className="bg-white border border-[#E3E0D9] rounded-3xl p-7 sm:p-8 shadow-sm">
                  {activePlan ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#12A15A] font-semibold">
                          {activePlan.objective}
                        </span>
                        {activePlan.is_featured && (
                          <span className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#E3F5EB] text-[#0E8549]">
                            Más elegido
                          </span>
                        )}
                      </div>
                      <h3 className="text-[30px] font-extrabold tracking-tight mt-2">
                        {activePlan.name}
                      </h3>
                      <p className="text-[15px] text-[#55544E] leading-relaxed mt-1.5">
                        {activePlan.headline} {activePlan.target_audience}
                      </p>
                      <div className="flex items-baseline gap-2 mt-5">
                        <b className="text-[38px] font-extrabold tracking-tight tabular-nums">
                          {formatPen(activePlan.monthly_price_cents, activePlan.currency)}
                        </b>
                        <span className="text-[14px] text-[#55544E]">
                          / mes · {activePlan.tax_note}
                        </span>
                      </div>
                      <p className="text-[13px] text-[#7A7770] mt-1">
                        Instalación única:{' '}
                        <strong className="text-[#111214]">
                          {formatPen(activePlan.setup_fee_cents, activePlan.currency)}
                        </strong>{' '}
                        · {activePlan.max_users} usuarios ·{' '}
                        {activePlan.max_monthly_conversations.toLocaleString('es-PE')} convs/mes
                      </p>
                      <ul className="mt-5 space-y-2.5">
                        {activePlan.base_label && (
                          <li className="flex items-start gap-2.5 text-[14.5px] text-[#55544E]">
                            <span className="w-5 h-5 rounded-full bg-[#EAE7DF] text-[#7A7770] grid place-items-center shrink-0 mt-0.5">
                              <Check className="h-3 w-3" />
                            </span>
                            <span>{activePlan.base_label}</span>
                          </li>
                        )}
                        {activePlan.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2.5 text-[14.5px]">
                            <span className="w-5 h-5 rounded-full bg-[#E3F5EB] text-[#0E8549] grid place-items-center shrink-0 mt-0.5">
                              <Check className="h-3 w-3" />
                            </span>
                            <span>{feat}</span>
                          </li>
                        ))}
                        {activePlan.ai_suite_included && (
                          <li className="flex items-start gap-2.5 text-[14.5px] font-medium text-[#0E8549]">
                            <span className="w-5 h-5 rounded-full bg-[#E3F5EB] text-[#0E8549] grid place-items-center shrink-0 mt-0.5">
                              <Sparkles className="h-3 w-3" />
                            </span>
                            <span>Suite IA incluida ({activePlan.ai_daily_limit} usos/día)</span>
                          </li>
                        )}
                      </ul>
                      <a
                        href="#contacto"
                        className="mt-6 w-full h-[48px] rounded-full bg-[#12A15A] hover:bg-[#0e8549] text-white font-bold text-[15px] inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        Quiero el plan {activePlan.name}
                        <ArrowRight className="h-4 w-4" />
                      </a>
                    </>
                  ) : (
                    <>
                      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#12A15A] font-semibold">
                        Para lo que no entra en un plan
                      </span>
                      <h3 className="text-[30px] font-extrabold tracking-tight mt-2">
                        Personalizado
                      </h3>
                      <p className="text-[15px] text-[#55544E] mt-1.5 leading-relaxed">
                        Armamos tu entorno dedicado (D1/VPS exclusivo) para alto volumen (+15k msgs/día), varias marcas o integraciones ERP.
                      </p>
                      <div className="flex items-baseline gap-2 mt-5">
                        <b className="text-[34px] font-extrabold tracking-tight">A medida</b>
                        <span className="text-[13.5px] text-[#55544E]">según volumen y módulos</span>
                      </div>
                      <ul className="mt-5 space-y-2.5 text-[14.5px]">
                        {[
                          'Entorno dedicado sin compartir base de datos',
                          'Varias marcas, sucursales y equipos grandes',
                          'Integración con ERP, Shopify o couriers',
                          'SLA formal y soporte directo',
                        ].map((f) => (
                          <li key={f} className="flex items-start gap-2.5">
                            <span className="w-5 h-5 rounded-full bg-[#E3F5EB] text-[#0E8549] grid place-items-center shrink-0 mt-0.5">
                              <Check className="h-3 w-3" />
                            </span>
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                      <a
                        href="#contacto"
                        className="mt-6 w-full h-[48px] rounded-full bg-[#111214] hover:bg-[#24262b] text-white font-bold text-[15px] inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        Conversar por WhatsApp
                        <ArrowRight className="h-4 w-4" />
                      </a>
                    </>
                  )}
                </div>

                {/* Mini-demo interactiva */}
                <div className="bg-white rounded-3xl border border-[#E3E0D9] shadow-[0_30px_60px_-30px_rgba(0,0,0,0.25)] overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-3 border-b border-[#ECEAE5] text-[12.5px] text-[#7A7770]">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#E3E0D9]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#E3E0D9]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#E3E0D9]" />
                    <b className="ml-1 text-[#111214]">
                      Tu empresa · {activePlan ? activePlan.name : 'Personalizado'}
                    </b>
                    <span className="ml-auto font-mono text-[10px] text-[#12A15A] font-semibold">
                      ● EN VIVO
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-[145px_1fr] min-h-[380px]">
                    <div className="border-b sm:border-b-0 sm:border-r border-[#ECEAE5] p-2.5 bg-[#FAF9F6] flex sm:flex-col gap-1 overflow-x-auto">
                      {ALL_MENU.map((item) => {
                        const unlocked = activeMenuUnlocked.includes(item);
                        return (
                          <span
                            key={item}
                            className={`px-3 py-2 rounded-lg text-[12.5px] flex items-center justify-between gap-2 whitespace-nowrap ${
                              item === 'Inicio'
                                ? 'bg-white text-[#111214] font-bold shadow-[0_0_0_1px_#ECEAE5]'
                                : unlocked
                                  ? 'text-[#55544E]'
                                  : 'text-[#B9B6AE]'
                            }`}
                          >
                            {item}
                            {!unlocked && <Lock className="h-3 w-3 opacity-60" />}
                          </span>
                        );
                      })}
                    </div>

                    <div className="p-4 space-y-3">
                      {selectedSlug === 'personal' ? (
                        <div className="space-y-3">
                          <p className="text-[12px] font-bold">
                            Toca los módulos que necesitas:
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {PERSONAL_MODS.map((m) => {
                              const on = personalSelected.includes(m.id);
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() => togglePersonalMod(m.id)}
                                  className={`p-3 rounded-xl text-left border transition-colors ${
                                    on
                                      ? 'border-[#12A15A] bg-[#E3F5EB]'
                                      : 'border-dashed border-[#D4D0C6] bg-[#FCFBF9]'
                                  }`}
                                >
                                  <b className="block text-[12.5px] text-[#111214]">
                                    {on ? '✓ ' : ''}
                                    {m.title}
                                  </b>
                                  <span className="text-[11px] text-[#55544E]">{m.desc}</span>
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-[11.5px] text-[#7A7770] text-center">
                            {personalSelected.length} módulo(s) seleccionado(s)
                          </p>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {[
                              { l: 'Ventas', v: 'S/ 150k' },
                              { l: 'Ganancia', v: 'S/ 49k' },
                              { l: 'Pauta Meta', v: 'S/ 49k' },
                              { l: 'ROAS real', v: '3.06x' },
                            ].map((k) => (
                              <div key={k.l} className="border border-[#ECEAE5] rounded-xl p-2.5">
                                <span className="block text-[10.5px] text-[#7A7770] font-semibold">
                                  {k.l}
                                </span>
                                <b className="text-[16px] tabular-nums">{k.v}</b>
                              </div>
                            ))}
                          </div>
                          <div className="grid sm:grid-cols-2 gap-2.5">
                            <div className="border border-[#ECEAE5] rounded-xl p-3 space-y-1.5">
                              <div className="text-[11.5px] font-bold flex justify-between">
                                <span>Costo por venta (Anuncio)</span>
                                <span className="font-mono text-[9.5px] text-[#7A7770]">CAPI</span>
                              </div>
                              {[
                                { n: 'C1 · Ganadores Post ID', v: 'S/ 9.80', c: 'text-[#0E8549]' },
                                { n: 'C2 · Escala Broad', v: 'S/ 12.40', c: 'text-[#111214]' },
                                { n: 'C3 · Prueba hooks', v: 'S/ 31.00', c: 'text-[#B4232B]' },
                              ].map((r) => (
                                <div key={r.n} className="flex justify-between text-[11.5px] pt-1 border-t border-[#F1EFEA]">
                                  <span className="text-[#55544E] truncate pr-2">{r.n}</span>
                                  <b className={`tabular-nums shrink-0 ${r.c}`}>{r.v}</b>
                                </div>
                              ))}
                            </div>
                            <div className="border border-[#ECEAE5] rounded-xl p-3 space-y-1.5">
                              <div className="text-[11.5px] font-bold flex justify-between">
                                <span>Bandeja WhatsApp</span>
                                <span className="font-mono text-[9.5px] text-[#12A15A]">OFICIAL</span>
                              </div>
                              {[
                                { av: 'AT', n: 'Ana Torres', m: '¿Tienen pack de 3 en M?', st: 'Cotizando' },
                                { av: 'LR', n: 'Luis Ramos', m: 'Ya envié el voucher', st: 'Pagó' },
                              ].map((ch) => (
                                <div key={ch.n} className="flex items-center gap-2 pt-1 border-t border-[#F1EFEA]">
                                  <span className="w-6 h-6 rounded-full bg-[#EAE7DF] grid place-items-center text-[10px] font-bold shrink-0">
                                    {ch.av}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-[11.5px] font-bold truncate">{ch.n}</p>
                                    <p className="text-[10.5px] text-[#7A7770] truncate">{ch.m}</p>
                                  </div>
                                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[#E3F5EB] text-[#0E8549]">
                                    {ch.st}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Extras y tramos de pauta Meta */}
      <section id="extras" className="bg-white border-y border-[#E3E0D9] py-16">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 grid md:grid-cols-2 gap-6">
          <div className="bg-[#F6F5F1] rounded-3xl p-7 border border-[#ECEAE5] space-y-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#12A15A] font-semibold">
              Solo 2 extras simples
            </p>
            <h3 className="text-[24px] font-extrabold tracking-tight">
              Crece sin sorpresas en tu factura
            </h3>
            <div className="space-y-2.5 pt-2">
              <div className="bg-white rounded-2xl p-4 border border-[#E3E0D9] flex items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-[15px]">Usuario / asesor adicional</p>
                  <p className="text-[13px] text-[#55544E]">Suma asientos sobre el límite de tu plan</p>
                </div>
                <b className="text-[18px] tabular-nums whitespace-nowrap">{extraUserLabel}/m</b>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-[#E3E0D9] flex items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-[15px]">Paquete de IA comercial</p>
                  <p className="text-[13px] text-[#55544E]">Pre-vendedor 24/7 y auditoría de chats</p>
                </div>
                <b className="text-[14px] text-[#0E8549] whitespace-nowrap">Según consumo</b>
              </div>
            </div>
          </div>

          <div className="bg-[#F6F5F1] rounded-3xl p-7 border border-[#ECEAE5] space-y-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#12A15A] font-semibold">
              Escala Growth por inversión en Meta
            </p>
            <h3 className="text-[24px] font-extrabold tracking-tight">
              Pagas más solo cuando escalas tu pauta
            </h3>
            <div className="space-y-2.5 pt-2">
              {metaTiers.map((t) => (
                <div
                  key={t.label}
                  className="bg-white rounded-2xl p-4 border border-[#E3E0D9] flex items-center justify-between gap-3"
                >
                  <span className="font-semibold text-[14.5px]">{t.label}</span>
                  <span className="font-mono text-[12px] font-bold text-[#0E8549] bg-[#E3F5EB] px-2.5 py-1 rounded-full whitespace-nowrap">
                    {t.note}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Formulario recomendador */}
      <section id="contacto" className="py-16 sm:py-20">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 grid lg:grid-cols-[0.85fr_1.15fr] gap-10 items-start">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#12A15A] font-semibold mb-3">
              Arma tu EntonSuite
            </p>
            <h2 className="text-[28px] sm:text-[38px] leading-[1.08] tracking-[-0.035em] font-extrabold">
              Cuéntanos cómo vendes. Te recomendamos el plan exacto.
            </h2>
            <p className="text-[15px] text-[#55544E] mt-4">
              * Los mensajes de plantilla pagados de WhatsApp se abonan directo a Meta con tu propia tarjeta. Precios mostrados: <strong>{taxNote}</strong>.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="bg-white border border-[#E3E0D9] rounded-3xl p-7 space-y-4 shadow-sm"
          >
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-[13px] font-semibold text-[#55544E]">
                Rubro
                <input
                  value={rubro}
                  onChange={(e) => setRubro(e.target.value)}
                  placeholder="Ej. Clínica, moda, e-commerce"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F5F1] border border-[#E3E0D9] text-[#111214] font-normal"
                />
              </label>
              <label className="space-y-1 text-[13px] font-semibold text-[#55544E]">
                Inversión mensual en Meta Ads
                <select
                  value={pauta}
                  onChange={(e) => setPauta(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F6F5F1] border border-[#E3E0D9] text-[#111214] font-normal"
                >
                  <option>Hasta S/ 10,000/mes</option>
                  <option>S/ 10,000–50,000/mes</option>
                  <option>Más de S/ 50,000/mes</option>
                </select>
              </label>
              <label className="space-y-1 text-[13px] font-semibold text-[#55544E]">
                Asesores en WhatsApp
                <select
                  value={equipo}
                  onChange={(e) => setEquipo(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F6F5F1] border border-[#E3E0D9] text-[#111214] font-normal"
                >
                  <option>1 a 3 asesores</option>
                  <option>4 a 6 asesores</option>
                  <option>7 o más asesores</option>
                </select>
              </label>
              <label className="space-y-1 text-[13px] font-semibold text-[#55544E]">
                Tu nombre
                <input
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ana Torres"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F5F1] border border-[#E3E0D9] text-[#111214] font-normal"
                />
              </label>
              <label className="space-y-1 text-[13px] font-semibold text-[#55544E]">
                Empresa
                <input
                  value={empresa}
                  onChange={(e) => setEmpresa(e.target.value)}
                  placeholder="Tu marca"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F5F1] border border-[#E3E0D9] text-[#111214] font-normal"
                />
              </label>
              <label className="space-y-1 text-[13px] font-semibold text-[#55544E]">
                WhatsApp
                <input
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="987 654 321"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F5F1] border border-[#E3E0D9] text-[#111214] font-normal"
                />
              </label>
            </div>

            <div className="rounded-2xl bg-[#E3F5EB] p-4 flex items-center justify-between gap-3">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#0E8549] font-semibold">
                  Te recomendamos
                </span>
                <b className="block text-[20px] tracking-tight text-[#111214]">
                  Plan {recommendedPlanName}
                </b>
              </div>
              <span className="text-[12px] text-[#0E8549] font-semibold">
                Incluye EntonGrowth
              </span>
            </div>

            <button
              type="submit"
              className="w-full h-12 rounded-full bg-[#12A15A] hover:bg-[#0e8549] text-white font-bold text-[15.5px] inline-flex items-center justify-center gap-2 transition-colors"
            >
              Enviar y seguir por WhatsApp
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </section>

      <footer className="border-t border-[#E3E0D9] py-8 text-[13px] text-[#7A7770]">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 flex flex-col sm:flex-row justify-between gap-3">
          <span>
            <strong className="text-[#111214]">EntonSuite</strong> · Un producto de Enton Developers · Lima, Perú
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/privacidad" className="hover:text-[#111214]">
              Privacidad
            </Link>
            <Link to="/terminos" className="hover:text-[#111214]">
              Términos
            </Link>
            <Link to="/eliminar-datos" className="hover:text-[#111214]">
              Eliminar datos
            </Link>
            <Link to="/login" className="hover:text-[#111214] font-semibold text-[#111214]">
              Acceso clientes →
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
