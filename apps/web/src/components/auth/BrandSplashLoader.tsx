import React, { useEffect, useState } from 'react';
import {
  ActiveLoginBrand,
  CompanyBrandEmblem,
  DynamicBrandBackdrop,
  LOGIN_MOTION_LABELS,
} from './DynamicBrandBackdrop';

const STEPS = [
  'Validando sesión segura...',
  'Cargando cuentas B2B y pipeline...',
  'Preparando tu workspace...',
];

export const BrandSplashLoader: React.FC<{
  brand: ActiveLoginBrand;
  subtitle?: string;
  fadingOut?: boolean;
}> = ({ brand, subtitle, fadingOut = false }) => {
  const { brand_primary: p, brand_secondary: s, login_motion: motion } = brand;
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    const t1 = window.setTimeout(() => setStepIdx(1), 500);
    const t2 = window.setTimeout(() => setStepIdx(2), 1000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 z-[100] bg-slate-950 text-slate-100 flex items-center justify-center overflow-hidden transition-all duration-300 ${
        fadingOut
          ? 'opacity-0 scale-105 pointer-events-none'
          : 'opacity-100 scale-100'
      }`}
    >
      <DynamicBrandBackdrop brand={brand} />
      <div className="animate-eg-splash-pop relative z-10 flex flex-col items-center text-center px-6 max-w-md w-full">
        <div className="relative h-44 w-44 flex items-center justify-center">
          <div
            className="animate-eg-spin-slow absolute inset-2 rounded-full border border-dashed opacity-55"
            style={{ borderColor: `${p}75` }}
          />
          <div
            className="animate-eg-spin-reverse absolute inset-5 rounded-full"
            style={{
              background: `conic-gradient(from 0deg, ${s}, transparent 45%, ${p}88 75%, transparent)`,
              maskImage:
                'radial-gradient(farthest-side, transparent calc(100% - 2.5px), black calc(100% - 1.5px))',
              WebkitMaskImage:
                'radial-gradient(farthest-side, transparent calc(100% - 2.5px), black calc(100% - 1.5px))',
            }}
          />
          <CompanyBrandEmblem brand={brand} size="xl" shimmer />
        </div>

        <h2 className="mt-2 text-xl font-semibold tracking-tight text-slate-100">
          {brand.name}
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          {subtitle ? `${subtitle} · ${STEPS[stepIdx]}` : STEPS[stepIdx]}
        </p>

        <div className="mt-5 h-1.5 w-56 rounded-full bg-slate-800 overflow-hidden p-[1px]">
          <div
            className="animate-eg-splash-bar h-full rounded-full"
            style={{
              background: `linear-gradient(90deg, ${p}, ${s})`,
              boxShadow: `0 0 16px ${p}`,
            }}
          />
        </div>
        <span
          className="mt-3 text-[10px] uppercase tracking-[0.22em] font-medium"
          style={{ color: p }}
        >
          {LOGIN_MOTION_LABELS[motion].name}
        </span>
      </div>
    </div>
  );
};
