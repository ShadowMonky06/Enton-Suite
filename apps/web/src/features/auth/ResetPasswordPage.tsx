import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { EntonLogo } from '../../components/common/EntonLogo';
import { apiClient } from '../../lib/apiClient';

export const ResetPasswordPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token')?.trim() || '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successEmail, setSuccessEmail] = useState<string | null>(null);

  const hasMinLen = newPassword.length >= 10;
  const hasLetterAndDigit =
    /[A-Za-z]/.test(newPassword) && /\d/.test(newPassword);
  const matches = newPassword.length > 0 && newPassword === confirmPassword;
  const canSubmit = Boolean(token) && hasMinLen && hasLetterAndDigit && matches;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiClient.resetPassword(token, newPassword);
      setSuccessEmail(res.email);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo restablecer la contraseña.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="h-16 px-4 sm:px-6 flex items-center justify-between border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <EntonLogo subtitle="Recuperación de acceso" size="sm" />
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-indigo-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver al login
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md surface-card rounded-2xl border border-slate-800 bg-slate-900/90 p-6 sm:p-7 space-y-5 shadow-2xl">
          {successEmail ? (
            <div className="text-center space-y-4 py-2">
              <div className="h-12 w-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-6 w-6 text-emerald-400" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-bold text-slate-100">
                  Contraseña actualizada
                </h1>
                <p className="text-xs text-slate-400">
                  Tu acceso para <strong className="text-slate-200">{successEmail}</strong> fue actualizado y las sesiones anteriores fueron cerradas por seguridad.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/login', { replace: true })}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
              >
                Iniciar sesión ahora
              </button>
            </div>
          ) : !token ? (
            <div className="text-center space-y-3 py-2">
              <KeyRound className="h-8 w-8 text-amber-400 mx-auto" />
              <h1 className="text-base font-bold text-slate-100">
                Enlace incompleto o inválido
              </h1>
              <p className="text-xs text-slate-400">
                Abre el enlace completo que recibiste o solicita uno nuevo desde la pantalla de inicio de sesión.
              </p>
              <Link
                to="/login"
                className="inline-flex items-center justify-center w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Ir a Iniciar sesión
              </Link>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-semibold text-indigo-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Enlace seguro de 1 solo uso
                </div>
                <h1 className="text-lg font-bold text-slate-100 pt-1">
                  Crea tu nueva contraseña
                </h1>
                <p className="text-xs text-slate-400">
                  Elige una contraseña segura para recuperar el acceso a tu cuenta de Enton Suite.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Nueva contraseña
                  </label>
                  <div className="relative">
                    <Lock className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPwd ? 'text' : 'password'}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Mínimo 10 caracteres"
                      className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      aria-label={showPwd ? 'Ocultar' : 'Mostrar'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                    >
                      {showPwd ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Confirmar nueva contraseña
                  </label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repite la contraseña"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <ul className="space-y-1 text-[11px] text-slate-400">
                  <li className={hasMinLen ? 'text-emerald-400' : ''}>
                    {hasMinLen ? '✓' : '•'} Al menos 10 caracteres
                  </li>
                  <li className={hasLetterAndDigit ? 'text-emerald-400' : ''}>
                    {hasLetterAndDigit ? '✓' : '•'} Combina letras y números
                  </li>
                  <li className={matches ? 'text-emerald-400' : ''}>
                    {matches ? '✓' : '•'} Ambas contraseñas coinciden
                  </li>
                </ul>

                {error && (
                  <div
                    role="alert"
                    className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/35 rounded-xl px-3 py-2"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit || submitting}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
                >
                  {submitting ? 'Guardando...' : 'Guardar nueva contraseña'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
