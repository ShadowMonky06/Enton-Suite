import React, { useId } from 'react';

interface EntonBrandMarkProps {
  className?: string;
}

/**
 * Isotipo geométrico de Enton Suite:
 * - Gradiente índigo-violeta luminoso de alto contraste (sin caja negra dura)
 * - Monograma "E" conectado en blanco puro (#FFFFFF, ratio > 6:1 WCAG AA)
 * - Legible tanto a 16px (favicon) como a 64px en modo claro y oscuro
 */
export const EntonBrandMark: React.FC<EntonBrandMarkProps> = ({
  className = 'h-full w-full',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `enton-bg-${uid}`;
  const shineId = `enton-shine-${uid}`;
  const accentId = `enton-accent-${uid}`;

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={bgId}
          x1="12"
          y1="8"
          x2="116"
          y2="120"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#4F46E5" />
          <stop offset="55%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient
          id={shineId}
          x1="16"
          y1="8"
          x2="96"
          y2="84"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={accentId}
          x1="78"
          y1="26"
          x2="104"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>

      {/* Fondo squircle vibrante y accesible en modo claro y oscuro */}
      <rect x="4" y="4" width="120" height="120" rx="30" fill={`url(#${bgId})`} />
      <rect
        x="4"
        y="4"
        width="120"
        height="120"
        rx="30"
        fill={`url(#${shineId})`}
      />
      <rect
        x="5.5"
        y="5.5"
        width="117"
        height="117"
        rx="28.5"
        stroke="#FFFFFF"
        strokeOpacity="0.2"
        strokeWidth="3"
      />

      {/* Monograma "E" geométrico limpio en blanco de alto contraste */}
      <rect x="31" y="32" width="14" height="64" rx="7" fill="#FFFFFF" />
      <rect x="31" y="32" width="44" height="14" rx="7" fill="#FFFFFF" />
      <rect
        x="31"
        y="57"
        width="54"
        height="14"
        rx="7"
        fill="#FFFFFF"
        fillOpacity="0.95"
      />
      <rect x="31" y="82" width="66" height="14" rx="7" fill="#FFFFFF" />

      {/* Nodo de conexión/crecimiento en cian luminoso */}
      <circle cx="90" cy="39" r="9.5" fill={`url(#${accentId})`} />
      <circle cx="90" cy="39" r="4" fill="#FFFFFF" />
    </svg>
  );
};

interface EntonLogoProps {
  subtitle?: string;
  badge?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<NonNullable<EntonLogoProps['size']>, string> = {
  sm: 'h-8 w-8',
  md: 'h-9 w-9',
  lg: 'h-11 w-11',
};

export const EntonLogo: React.FC<EntonLogoProps> = ({
  subtitle,
  badge,
  size = 'md',
}) => {
  return (
    <div
      className="flex items-center gap-2.5 sm:gap-3 select-none min-w-0"
      aria-label="Enton Suite"
    >
      <div
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-[24%] shadow-md shadow-indigo-500/20 overflow-hidden`}
      >
        <EntonBrandMark />
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <p className="text-sm font-bold tracking-tight text-slate-100 leading-none truncate">
            Enton<span className="text-indigo-400">Suite</span>
          </p>
          {badge && (
            <span className="hidden sm:inline-flex shrink-0">{badge}</span>
          )}
        </div>
        {subtitle && (
          <p className="text-[11px] text-slate-400 mt-1 truncate">{subtitle}</p>
        )}
      </div>
    </div>
  );
};
