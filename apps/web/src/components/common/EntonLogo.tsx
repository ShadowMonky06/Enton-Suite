import React from 'react';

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
    <div className="flex items-center gap-2.5 sm:gap-3 select-none min-w-0">
      <div
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-[24%] shadow-sm overflow-hidden`}
      >
        <svg
          viewBox="0 0 128 128"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-full w-full"
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              id="enton-crm-grad"
              x1="28"
              y1="30"
              x2="100"
              y2="98"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#9A96FF" />
              <stop offset="55%" stopColor="#7B74FF" />
              <stop offset="100%" stopColor="#5E56F0" />
            </linearGradient>
            <linearGradient
              id="enton-crm-bg"
              x1="0"
              y1="0"
              x2="128"
              y2="128"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#161622" />
              <stop offset="100%" stopColor="#0C0C12" />
            </linearGradient>
          </defs>
          <rect
            x="4"
            y="4"
            width="120"
            height="120"
            rx="28"
            fill="url(#enton-crm-bg)"
            stroke="#3B3869"
            strokeWidth="4.5"
          />
          <path
            d="M36 53 H52 C56 53 58 51 60 47 L63 42 C65 39 67 38 71 38 H86"
            stroke="url(#enton-crm-grad)"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="88" cy="38" r="9.5" fill="url(#enton-crm-grad)" />
          <path
            d="M58 64 H79"
            stroke="url(#enton-crm-grad)"
            strokeWidth="8.5"
            strokeLinecap="round"
          />
          <circle cx="81" cy="64" r="9.5" fill="url(#enton-crm-grad)" />
          <path
            d="M40 75 H54 C58 75 60 77 62 81 L65 86 C67 89 69 90 73 90 H86"
            stroke="url(#enton-crm-grad)"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="88" cy="90" r="9.5" fill="url(#enton-crm-grad)" />
        </svg>
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <p className="text-sm font-semibold tracking-tight text-slate-100 leading-none truncate">
            Enton<span className="text-indigo-400">Suite</span>
          </p>
          {badge && <span className="hidden sm:inline-flex shrink-0">{badge}</span>}
        </div>
        {subtitle && (
          <p className="text-[11px] text-slate-400 mt-1 truncate">{subtitle}</p>
        )}
      </div>
    </div>
  );
};
