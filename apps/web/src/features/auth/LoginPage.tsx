import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  ActiveLoginBrand,
  CompanyBrandEmblem,
  DEFAULT_ENTON_CRM_BRAND,
  DynamicBrandBackdrop,
  LOGIN_MOTION_LABELS,
  tenantToActiveBrand,
} from '../../components/auth/DynamicBrandBackdrop';
import { EntonLogo } from '../../components/common/EntonLogo';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiClient } from '../../lib/apiClient';
import {
  getSafeBrandAccentText,
  getSafeBrandGradientButtonStyle,
} from '../../lib/contrast';
import { getInitials } from '../../lib/formatters';
import { isGrowthStandaloneTenant } from '../../lib/modules';

const REMEMBERED_ACCOUNTS_KEY = 'enton-suite-remembered-accounts';

interface RememberedAccount {
  email: string;
  name: string;
  role_label: string;
  tenant_name: string | null;
  is_agency: boolean;
  initials: string;
  brand_primary: string;
  brand_secondary: string;
}

function loadRememberedAccounts(): RememberedAccount[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(REMEMBERED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RememberedAccount[]) : [];
  } catch {
    return [];
  }
}

function saveRememberedAccounts(list: RememberedAccount[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REMEMBERED_ACCOUNTS_KEY, JSON.stringify(list));
  } catch {
    // Ignorar errores de cuota de localStorage
  }
}

export const LoginPage: React.FC = () => {
  const { login, user, activeTenant } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pastedTrimNotice, setPastedTrimNotice] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberAccount, setRememberAccount] = useState(true);
  const [rememberedAccounts, setRememberedAccounts] = useState<
    RememberedAccount[]
  >(() => loadRememberedAccounts());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detectedBrand, setDetectedBrand] = useState<ActiveLoginBrand | null>(
    null
  );
  const [devDemoOpen, setDevDemoOpen] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotDoneMsg, setForgotDoneMsg] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const empresaSlug = useMemo(
    () => searchParams.get('empresa')?.trim().toLowerCase() || null,
    [searchParams]
  );

  // Si ya hay sesión activa, redirigir
  useEffect(() => {
    if (!user) return;
    if (user.role === 'AGENCY_ADMIN') {
      navigate('/agency/saas', { replace: true });
    } else if (isGrowthStandaloneTenant(activeTenant)) {
      navigate('/growth/overview', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  }, [user, activeTenant, navigate]);

  // Cargar branding público si llega por enlace ?empresa=<slug>
  useEffect(() => {
    if (!empresaSlug) return;
    let cancelled = false;
    apiClient
      .getBrandBySlug(empresaSlug)
      .then(({ brand }) => {
        if (!cancelled && brand) {
          setDetectedBrand(tenantToActiveBrand(brand));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [empresaSlug]);

  // Detección en vivo por dominio corporativo de correo
  useEffect(() => {
    if (empresaSlug) return;
    const atIdx = email.indexOf('@');
    if (atIdx < 1) {
      setDetectedBrand(null);
      return;
    }
    const domain = email.slice(atIdx + 1).trim().toLowerCase();
    if (!domain.includes('.') || domain.length < 4) return;

    const timer = window.setTimeout(() => {
      apiClient
        .getBrandBySlug(domain)
        .then(({ brand }) => {
          if (brand) setDetectedBrand(tenantToActiveBrand(brand));
        })
        .catch(() => setDetectedBrand(null));
    }, 280);

    return () => window.clearTimeout(timer);
  }, [email, empresaSlug]);

  const activeBrand = detectedBrand ?? DEFAULT_ENTON_CRM_BRAND;
  const ctaStyle = getSafeBrandGradientButtonStyle(
    activeBrand.brand_primary,
    activeBrand.brand_secondary
  );
  const brandAccentText = getSafeBrandAccentText(
    activeBrand.brand_primary,
    theme
  );

  const handleSelectRemembered = (acc: RememberedAccount) => {
    setEmail(acc.email);
    setPassword('');
    setError(null);
    passwordInputRef.current?.focus();
  };

  const handleRemoveRemembered = (targetEmail: string) => {
    const next = rememberedAccounts.filter(
      (a) => a.email.toLowerCase() !== targetEmail.toLowerCase()
    );
    setRememberedAccounts(next);
    saveRememberedAccounts(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await login(email.trim(), password);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }

    if (res.user && rememberAccount) {
      const isAgency = res.user.role === 'AGENCY_ADMIN';
      const entry: RememberedAccount = {
        email: res.user.email,
        name: res.user.name,
        role_label: res.user.role_label,
        tenant_name: isAgency
          ? 'Vista de Agencia'
          : activeBrand.isDefaultEnton
            ? 'Espacio Cliente'
            : activeBrand.name,
        is_agency: isAgency,
        initials: getInitials(res.user.name),
        brand_primary: activeBrand.brand_primary,
        brand_secondary: activeBrand.brand_secondary,
      };
      const next = [
        entry,
        ...rememberedAccounts.filter(
          (a) => a.email.toLowerCase() !== entry.email.toLowerCase()
        ),
      ].slice(0, 5);
      setRememberedAccounts(next);
      saveRememberedAccounts(next);
    }

    if (res.user?.role === 'AGENCY_ADMIN') {
      navigate('/agency/saas', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  };

  const quickFill = (demoEmail: string) => {
    if (!import.meta.env.DEV) return;
    setEmail(demoEmail);
    setPassword(
      (import.meta.env.VITE_DEV_DEMO_PASSWORD as string | undefined) ||
        'EntonDemo2026!'
    );
    setError(null);
  };

  const hasRemembered = rememberedAccounts.length > 0;

  return (
    <div className="relative min-h-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
      {/* Fondo dinámico reactivo a la empresa */}
      <DynamicBrandBackdrop brand={activeBrand} />

      {/* Barra superior minimalista (paridad exacta con EntonGrowth) */}
      <header className="relative z-10 h-14 sm:h-16 px-3.5 sm:px-6 flex items-center justify-between gap-2 border-b border-slate-800/70 bg-slate-950/60 backdrop-blur-md">
        <EntonLogo subtitle="Plataforma Multi-Empresa" size="sm" />

        <div className="flex items-center gap-2 shrink-0">
          {!activeBrand.isDefaultEnton && (
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border bg-slate-900/80 max-w-[260px] truncate"
              style={{
                borderColor: `${activeBrand.brand_primary}55`,
                color: brandAccentText,
              }}
            >
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {activeBrand.name} ·{' '}
                {LOGIN_MOTION_LABELS[activeBrand.login_motion].name}
              </span>
            </span>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === 'dark'
                ? 'Cambiar a modo claro'
                : 'Cambiar a modo oscuro'
            }
            title={
              theme === 'dark'
                ? 'Cambiar a modo claro'
                : 'Cambiar a modo oscuro'
            }
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-slate-900/90 border border-slate-800 hover:border-indigo-500/50 text-slate-300 transition-transform active:scale-90 shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-indigo-500" />
            )}
          </button>
        </div>
      </header>

      {/* Contenido centrado */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6 pb-8">
        <div
          className={`w-full ${
            hasRemembered
              ? 'max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-stretch'
              : 'max-w-md'
          }`}
        >
          {/* Tarjeta principal con emblema dinámico de la empresa */}
          <div
            className={`${
              hasRemembered ? 'lg:col-span-6' : ''
            } surface-card rounded-2xl bg-slate-900/85 backdrop-blur-xl border p-5 sm:p-7 flex flex-col justify-between gap-5 sm:gap-6 shadow-2xl transition-colors duration-500`}
            style={{ borderColor: `${activeBrand.brand_primary}35` }}
          >
            <div className="flex flex-col items-center text-center gap-3 pt-1">
              <CompanyBrandEmblem brand={activeBrand} size="lg" />
              <div className="space-y-1">
                <h1 className="text-lg sm:text-xl font-semibold text-slate-100 tracking-tight">
                  {activeBrand.isDefaultEnton
                    ? 'Iniciar Sesión'
                    : `Bienvenido a ${activeBrand.name}`}
                </h1>
                <p className="text-xs text-slate-400 leading-relaxed max-w-xs mx-auto">
                  {activeBrand.tagline}
                </p>
              </div>
            </div>

            <form
              onSubmit={handleSubmit}
              className="space-y-4"
              autoComplete="on"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-300"
                >
                  Correo electrónico
                </label>
                <div className="flex items-center gap-2.5 bg-slate-950/90 border border-slate-800 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/25 rounded-lg px-3 py-3 sm:py-2.5 transition-colors">
                  <Mail
                    className="h-4 w-4 text-slate-500 shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="tu@empresa.com"
                    className="bg-transparent text-sm sm:text-xs text-slate-100 placeholder:text-slate-500 w-full focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  Contraseña
                </label>
                <div className="flex items-center gap-2.5 bg-slate-950/90 border border-slate-800 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/25 rounded-lg px-3 py-3 sm:py-2.5 transition-colors">
                  <Lock
                    className="h-4 w-4 text-slate-500 shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    ref={passwordInputRef}
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (pastedTrimNotice) setPastedTrimNotice(false);
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text');
                      const trimmed = pasted.trim();
                      if (pasted && trimmed !== pasted) {
                        e.preventDefault();
                        setPassword(trimmed);
                        setPastedTrimNotice(true);
                      }
                    }}
                    placeholder="Ingresa tu contraseña"
                    className="bg-transparent text-sm sm:text-xs text-slate-100 placeholder:text-slate-500 w-full focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={
                      showPassword
                        ? 'Ocultar contraseña'
                        : 'Mostrar contraseña'
                    }
                    className="text-slate-500 hover:text-slate-200 p-0.5 rounded"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {password.length > 0 && password !== password.trim() && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-[11px] text-amber-200">
                    <span>
                      Tu contraseña tiene un espacio al inicio o al final.
                    </span>
                    <button
                      type="button"
                      onClick={() => setPassword((p) => p.trim())}
                      className="px-2 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/40 font-semibold text-amber-100 shrink-0"
                    >
                      Quitar espacios
                    </button>
                  </div>
                )}
                {pastedTrimNotice && (
                  <p className="text-[11px] text-emerald-300">
                    Eliminamos espacios accidentales al inicio/final de la contraseña pegada.
                  </p>
                )}
              </div>

              <label className="flex items-center gap-2.5 py-0.5 text-xs text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberAccount}
                  onChange={(e) => setRememberAccount(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-indigo-600 focus:ring-indigo-500"
                />
                Recordar esta cuenta en este navegador
              </label>

                {error && (
                  <div
                    role="alert"
                    className={`text-xs rounded-xl px-3.5 py-2.5 border ${
                      error.toLowerCase().includes('suspendida')
                        ? 'text-amber-200 bg-amber-500/15 border-amber-500/40'
                        : 'text-rose-300 bg-rose-500/15 border-rose-500/30'
                    }`}
                  >
                    <p className="font-semibold">
                      {error.toLowerCase().includes('suspendida')
                        ? 'Cuenta temporalmente suspendida'
                        : 'No se pudo iniciar sesión'}
                    </p>
                    <p className="mt-0.5 opacity-90">{error}</p>
                  </div>
                )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 disabled:opacity-60 rounded-lg py-3 sm:py-2.5 text-sm sm:text-xs font-semibold transition-all shadow-md hover:brightness-110 active:scale-[0.99]"
                style={ctaStyle}
              >
                {submitting ? 'Verificando...' : 'Ingresar'}
                <ArrowRight
                  className="h-4 w-4 sm:h-3.5 sm:w-3.5"
                  aria-hidden="true"
                />
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setForgotEmail(email.trim());
                    setForgotDoneMsg(null);
                    setForgotOpen(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-indigo-400 transition-colors"
                >
                  <KeyRound className="h-3 w-3" />
                  ¿Olvidaste tu contraseña?
                </button>
              </div>
            </form>

            <Modal
              open={forgotOpen}
              onClose={() => setForgotOpen(false)}
              title="Recuperar contraseña"
              subtitle="Te ayudamos a restablecer tu acceso de forma segura."
            >
              {forgotDoneMsg ? (
                <div className="space-y-4">
                  <p className="text-xs text-slate-200 leading-relaxed bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3.5">
                    {forgotDoneMsg}
                  </p>
                  <button
                    type="button"
                    onClick={() => setForgotOpen(false)}
                    className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                  >
                    Entendido
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!forgotEmail.trim()) return;
                    setForgotSubmitting(true);
                    try {
                      const res = await apiClient.forgotPassword(
                        forgotEmail.trim()
                      );
                      setForgotDoneMsg(res.message);
                    } catch (err) {
                      setForgotDoneMsg(
                        err instanceof Error
                          ? err.message
                          : 'No se pudo procesar la solicitud.'
                      );
                    } finally {
                      setForgotSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">
                      Correo electrónico de tu cuenta
                    </label>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="tu@empresa.com"
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setForgotOpen(false)}
                      className="px-3.5 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={forgotSubmitting}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {forgotSubmitting
                        ? 'Enviando...'
                        : 'Solicitar recuperación'}
                    </button>
                  </div>
                </form>
              )}
            </Modal>

            {/* Accesos demo únicamente en modo desarrollo local (nunca en producción) */}
            {import.meta.env.DEV && (
              <div className="pt-3 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setDevDemoOpen((v) => !v)}
                  aria-expanded={devDemoOpen}
                  className="w-full flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-slate-200 py-1"
                >
                  <span>Accesos rápidos de desarrollo local</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      devDemoOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {devDemoOpen && (
                  <div className="mt-2 grid grid-cols-1 gap-1.5">
                    {[
                      {
                        label: 'Vista de Agencia (Admin)',
                        email: 'admin@entoncrm.com',
                      },
                      {
                        label: 'Lumia Skincare (B2C Owner)',
                        email: 'daniela@lumiaskincare.com',
                      },
                      {
                        label: 'Clínica Estética Aura (B2C)',
                        email: 'andrea@clinicaaura.pe',
                      },
                      {
                        label: 'NovaCloud Soluciones (Híbrido)',
                        email: 'valeria@novacloud.io',
                      },
                      {
                        label: 'Andes Logística (B2B)',
                        email: 'camila@andeslogistica.pe',
                      },
                    ].map((acc) => (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => quickFill(acc.email)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950/75 border border-slate-800 hover:border-indigo-500/40 text-left text-[11px] transition-colors"
                      >
                        <span className="font-medium text-slate-200 truncate">
                          {acc.label}
                        </span>
                        <span className="text-slate-500 truncate">
                          {acc.email}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-500 text-center">
              {activeBrand.isDefaultEnton
                ? 'Acceso privado cifrado · Enton Suite by Monni Agency'
                : `${activeBrand.name} · Impulsado por Enton Suite`}
            </p>
          </div>

          {/* Cuentas recordadas en este navegador (paridad EntonGrowth) */}
          {hasRemembered && (
            <div className="lg:col-span-6 surface-card rounded-2xl bg-slate-900/85 backdrop-blur-xl border border-slate-800 p-5 sm:p-7 space-y-4 shadow-2xl">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Cuentas guardadas en este navegador
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Toca tu cuenta para cargar su identidad visual y escribir tu contraseña.
                </p>
              </div>

              <div className="space-y-2.5">
                {rememberedAccounts.map((acc) => (
                  <div
                    key={acc.email}
                    className="rounded-xl border border-slate-800 bg-slate-950/75 hover:border-indigo-500/40 transition-colors p-3 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectRemembered(acc)}
                      className="flex-1 flex items-center gap-3 text-left min-w-0"
                    >
                      <div
                        className="h-9 w-9 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                        style={
                          acc.is_agency
                            ? { background: '#4f46e5' }
                            : getSafeBrandGradientButtonStyle(
                                acc.brand_primary,
                                acc.brand_secondary
                              )
                        }
                      >
                        {acc.is_agency ? (
                          <ShieldCheck className="h-4 w-4" />
                        ) : (
                          acc.initials
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <span className="text-xs font-semibold text-slate-100 truncate">
                            {acc.name}
                          </span>
                          {acc.tenant_name && (
                            <StatusBadge
                              label={acc.tenant_name}
                              variant={acc.is_agency ? 'indigo' : 'emerald'}
                            />
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">
                          {acc.email} · {acc.role_label}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveRemembered(acc.email)}
                      title="Quitar de este navegador"
                      aria-label={`Quitar ${acc.email} de cuentas guardadas`}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
