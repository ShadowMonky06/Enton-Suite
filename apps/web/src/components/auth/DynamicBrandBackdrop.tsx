import React from 'react';
import { getInitials } from '../../lib/formatters';
import { LoginMotionStyle, TenantBrand } from '../../types/api';

export interface ActiveLoginBrand {
  isDefaultEnton: boolean;
  name: string;
  initials: string;
  industry: string;
  logo_url: string | null;
  brand_primary: string;
  brand_secondary: string;
  login_motion: LoginMotionStyle;
  tagline: string;
}

export const DEFAULT_ENTON_CRM_BRAND: ActiveLoginBrand = {
  isDefaultEnton: true,
  name: 'Enton Suite',
  initials: 'ES',
  industry: 'Plataforma Modular CRM + Add-Ons',
  logo_url: null,
  brand_primary: '#6366f1',
  brand_secondary: '#8b5cf6',
  login_motion: 'diagonal-beams',
  tagline: 'CRM comercial, bandeja omnicanal, citas y EntonGrowth en un solo ecosistema',
};

export function tenantToActiveBrand(t: TenantBrand): ActiveLoginBrand {
  return {
    isDefaultEnton: false,
    name: t.name,
    initials: getInitials(t.name),
    industry: t.industry,
    logo_url: t.logo_url,
    brand_primary: t.brand_primary,
    brand_secondary: t.brand_secondary,
    login_motion: t.login_motion,
    tagline: t.tagline,
  };
}

export const LOGIN_MOTION_LABELS: Record<
  LoginMotionStyle,
  { name: string; desc: string }
> = {
  aurora: {
    name: 'Aurora Luminosa',
    desc: 'Ondas fluidas y destellos con los colores corporativos',
  },
  'pulse-grid': {
    name: 'Pulso Energético',
    desc: 'Malla en movimiento, haces de datos y ondas expansivas',
  },
  'floating-orbs': {
    name: 'Esferas Flotantes',
    desc: 'Órbitas luminosas y partículas ascendentes',
  },
  'diagonal-beams': {
    name: 'Haces Diagonales',
    desc: 'Haces de luz diagonales cinemáticos con reflejo',
  },
};

const STARLIGHT_POINTS = [
  { left: '12%', top: '18%', size: 4, delay: '0s' },
  { left: '26%', top: '34%', size: 6, delay: '0.6s' },
  { left: '48%', top: '22%', size: 5, delay: '0.3s' },
  { left: '68%', top: '16%', size: 6, delay: '1.5s' },
  { left: '84%', top: '28%', size: 4, delay: '0.8s' },
  { left: '18%', top: '76%', size: 5, delay: '1.1s' },
  { left: '82%', top: '74%', size: 5, delay: '0.4s' },
];

const DIAGONAL_LASERS = [
  { top: '-10%', left: '8%', width: 260, delay: '0s', dur: '2.2s', primary: true },
  { top: '5%', left: '28%', width: 320, delay: '0.45s', dur: '2.7s', primary: false },
  { top: '-5%', left: '52%', width: 220, delay: '0.95s', dur: '2.1s', primary: true },
  { top: '22%', left: '-5%', width: 320, delay: '1.35s', dur: '2.9s', primary: false },
  { top: '44%', left: '12%', width: 280, delay: '0.35s', dur: '2.4s', primary: true },
  { top: '-12%', left: '72%', width: 290, delay: '1.15s', dur: '2.5s', primary: false },
];

const AMBIENT_PARTICLES = [
  { left: '14%', top: '72%', size: 5, delay: '0s', dur: '4.2s' },
  { left: '28%', top: '82%', size: 4, delay: '0.9s', dur: '3.8s' },
  { left: '44%', top: '70%', size: 6, delay: '1.7s', dur: '4.6s' },
  { left: '66%', top: '74%', size: 5, delay: '1.3s', dur: '4.4s' },
  { left: '84%', top: '78%', size: 5, delay: '0.7s', dur: '3.7s' },
];

export const DynamicBrandBackdrop: React.FC<{ brand: ActiveLoginBrand }> = ({
  brand,
}) => {
  const { brand_primary: p, brand_secondary: s, login_motion: motion } = brand;

  return (
    <div
      className="pointer-events-none fixed inset-0 overflow-hidden z-0 transition-opacity duration-700"
      aria-hidden="true"
    >
      {motion === 'aurora' && (
        <>
          <div
            className="animate-eg-aurora-a absolute -top-28 -left-24 h-[520px] w-[520px] rounded-full blur-[110px] opacity-40"
            style={{
              background: `radial-gradient(circle, ${p} 0%, ${s} 55%, transparent 75%)`,
            }}
          />
          <div
            className="animate-eg-aurora-b absolute -bottom-32 -right-24 h-[560px] w-[560px] rounded-full blur-[120px] opacity-35"
            style={{
              background: `radial-gradient(circle, ${s} 0%, ${p} 55%, transparent 75%)`,
            }}
          />
          <div className="absolute inset-x-0 top-[26%] h-64 overflow-hidden opacity-55">
            <svg
              viewBox="0 0 1440 240"
              preserveAspectRatio="none"
              className="animate-eg-wave-fast h-full w-[200%]"
            >
              <path
                d="M0,120 C180,30 360,210 540,120 C720,30 900,210 1080,120 C1260,30 1350,180 1440,120"
                fill="none"
                stroke={p}
                strokeWidth="3.5"
                style={{ filter: `drop-shadow(0 0 14px ${p})` }}
              />
            </svg>
          </div>
          {STARLIGHT_POINTS.map((st, idx) => (
            <span
              key={idx}
              className="animate-eg-twinkle absolute rounded-full"
              style={{
                left: st.left,
                top: st.top,
                width: `${st.size}px`,
                height: `${st.size}px`,
                backgroundColor: idx % 2 === 0 ? p : s,
                boxShadow: `0 0 14px 3px ${idx % 2 === 0 ? p : s}`,
                animationDelay: st.delay,
              }}
            />
          ))}
        </>
      )}

      {motion === 'pulse-grid' && (
        <>
          <div
            className="animate-eg-grid-scroll absolute inset-0 opacity-[0.22]"
            style={{
              backgroundImage: `linear-gradient(to right, ${p}66 1px, transparent 1px), linear-gradient(to bottom, ${p}66 1px, transparent 1px)`,
              backgroundSize: '48px 48px',
              maskImage:
                'radial-gradient(ellipse 75% 70% at 50% 50%, black 25%, transparent 100%)',
              WebkitMaskImage:
                'radial-gradient(ellipse 75% 70% at 50% 50%, black 25%, transparent 100%)',
            }}
          />
          {[
            { top: '24%', delay: '0s', color: p },
            { top: '52%', delay: '1.3s', color: s },
            { top: '76%', delay: '2.4s', color: p },
          ].map((line, i) => (
            <div
              key={i}
              className="animate-eg-streak-x absolute left-0 h-[2px] w-56 rounded-full"
              style={{
                top: line.top,
                animationDelay: line.delay,
                background: `linear-gradient(90deg, transparent, ${line.color}, transparent)`,
                boxShadow: `0 0 12px ${line.color}`,
              }}
            />
          ))}
          <div className="absolute inset-0 flex items-center justify-center">
            {[0, 1.05, 2.1].map((delay) => (
              <div
                key={delay}
                className="animate-eg-shockwave absolute h-72 w-72 rounded-full border"
                style={{
                  borderColor: delay === 1.05 ? `${s}99` : `${p}99`,
                  animationDelay: `${delay}s`,
                }}
              />
            ))}
          </div>
        </>
      )}

      {motion === 'floating-orbs' && (
        <>
          <div
            className="animate-eg-orb-a absolute top-[8%] left-[8%] h-72 w-72 rounded-full blur-[75px] opacity-35"
            style={{ background: `radial-gradient(circle, ${p}, transparent 70%)` }}
          />
          <div
            className="animate-eg-orb-b absolute bottom-[8%] right-[10%] h-80 w-80 rounded-full blur-[85px] opacity-35"
            style={{ background: `radial-gradient(circle, ${s}, transparent 70%)` }}
          />
          <div
            className="absolute inset-0 flex items-center justify-center"
            style={{ perspective: '900px' }}
          >
            <div
              className="animate-eg-orbit-a absolute h-[420px] w-[420px] rounded-full border"
              style={{ borderColor: `${p}55` }}
            >
              <span
                className="absolute -top-2.5 left-1/2 -translate-x-1/2 h-4 w-4 rounded-full"
                style={{ backgroundColor: p, boxShadow: `0 0 18px 4px ${p}` }}
              />
            </div>
            <div
              className="animate-eg-orbit-b absolute h-[520px] w-[520px] rounded-full border"
              style={{ borderColor: `${s}45` }}
            >
              <span
                className="absolute top-1/2 -right-2 -translate-y-1/2 h-4 w-4 rounded-full"
                style={{ backgroundColor: s, boxShadow: `0 0 18px 4px ${s}` }}
              />
            </div>
          </div>
        </>
      )}

      {motion === 'diagonal-beams' && (
        <>
          <div
            className="animate-eg-beam absolute -top-1/2 -left-1/4 h-[180%] w-72 blur-[75px]"
            style={{
              background: `linear-gradient(180deg, transparent, ${p}, transparent)`,
            }}
          />
          <div
            className="animate-eg-beam absolute -top-1/3 left-1/3 h-[180%] w-60 blur-[85px]"
            style={{
              background: `linear-gradient(180deg, transparent, ${s}, transparent)`,
              animationDelay: '-3.8s',
            }}
          />
          {DIAGONAL_LASERS.map((beam, idx) => {
            const col = beam.primary ? p : s;
            return (
              <div
                key={idx}
                className="animate-eg-laser absolute h-[2.5px] rounded-full"
                style={{
                  top: beam.top,
                  left: beam.left,
                  width: `${beam.width}px`,
                  animationDelay: beam.delay,
                  animationDuration: beam.dur,
                  background: `linear-gradient(90deg, transparent 0%, ${col} 65%, #ffffff 100%)`,
                  boxShadow: `0 0 16px 2px ${col}`,
                }}
              />
            );
          })}
        </>
      )}

      {AMBIENT_PARTICLES.map((pt, idx) => (
        <span
          key={idx}
          className="animate-eg-particle absolute rounded-full"
          style={{
            left: pt.left,
            top: pt.top,
            width: `${pt.size}px`,
            height: `${pt.size}px`,
            backgroundColor: idx % 2 === 0 ? p : s,
            boxShadow: `0 0 12px ${idx % 2 === 0 ? p : s}`,
            animationDelay: pt.delay,
            animationDuration: pt.dur,
          }}
        />
      ))}
    </div>
  );
};

export const CompanyBrandEmblem: React.FC<{
  brand: ActiveLoginBrand;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  shimmer?: boolean;
}> = ({ brand, size = 'lg', shimmer = false }) => {
  const isPngData =
    Boolean(brand.logo_url) &&
    (brand.logo_url!.startsWith('data:image/png') ||
      brand.logo_url!.startsWith('data:image/svg') ||
      brand.logo_url!.toLowerCase().endsWith('.png') ||
      brand.logo_url!.toLowerCase().endsWith('.svg'));

  const dim =
    size === 'xl'
      ? 'h-24 w-24'
      : size === 'lg'
        ? 'h-16 w-16'
        : size === 'md'
          ? 'h-11 w-11'
          : 'h-9 w-9';

  const shapeClass = brand.isDefaultEnton ? 'rounded-[26%]' : 'rounded-full';

  return (
    <div className="relative inline-flex items-center justify-center shrink-0">
      <div
        className={`absolute -inset-2 ${shapeClass} blur-lg opacity-45`}
        style={{
          background: `radial-gradient(circle, ${brand.brand_primary}, ${brand.brand_secondary}, transparent 75%)`,
        }}
      />
      <div
        className={`relative ${dim} ${shapeClass} overflow-hidden flex items-center justify-center shadow-xl border-2 backdrop-blur-md`}
        style={{
          borderColor: `${brand.brand_primary}88`,
          background: brand.logo_url
            ? isPngData
              ? `radial-gradient(circle at 35% 30%, ${brand.brand_primary}28, rgba(15, 23, 42, 0.82) 78%)`
              : '#0f172a'
            : `linear-gradient(135deg, ${brand.brand_primary}, ${brand.brand_secondary})`,
        }}
      >
        {brand.logo_url ? (
          <img
            src={brand.logo_url}
            alt={`Logo de ${brand.name}`}
            className={
              isPngData
                ? 'h-[82%] w-[82%] object-contain'
                : 'h-full w-full object-cover rounded-full'
            }
          />
        ) : brand.isDefaultEnton ? (
          <svg
            viewBox="0 0 128 128"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="h-full w-full"
          >
            <rect width="128" height="128" fill="#101018" />
            <path
              d="M36 53 H52 C56 53 58 51 60 47 L63 42 C65 39 67 38 71 38 H86"
              stroke="#9A96FF"
              strokeWidth="8.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="88" cy="38" r="9.5" fill="#8B86FF" />
            <path
              d="M58 64 H79"
              stroke="#8B86FF"
              strokeWidth="8.5"
              strokeLinecap="round"
            />
            <circle cx="81" cy="64" r="9.5" fill="#7B74FF" />
            <path
              d="M40 75 H54 C58 75 60 77 62 81 L65 86 C67 89 69 90 73 90 H86"
              stroke="#7B74FF"
              strokeWidth="8.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="88" cy="90" r="9.5" fill="#6366F1" />
          </svg>
        ) : (
          <span
            className={`font-bold text-white tracking-tight ${
              size === 'xl'
                ? 'text-2xl'
                : size === 'lg'
                  ? 'text-lg'
                  : 'text-xs'
            }`}
          >
            {brand.initials}
          </span>
        )}
        {shimmer && (
          <div
            className="animate-eg-shimmer pointer-events-none absolute inset-y-0 w-1/2"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)',
            }}
          />
        )}
      </div>
    </div>
  );
};
