import React, { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';

interface ChangePasswordFormProps {
  compact?: boolean;
  onSuccess?: () => void;
}

export const ChangePasswordForm: React.FC<ChangePasswordFormProps> = ({
  compact = false,
  onSuccess,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const checks = useMemo(() => {
    const minLen = newPassword.length >= 10;
    const hasLetter = /[A-Za-z]/.test(newPassword);
    const hasNumber = /\d/.test(newPassword);
    const hasSymbolOrUpper =
      /[A-Z]/.test(newPassword) && /[^A-Za-z0-9]/.test(newPassword);
    const notSame =
      newPassword.length > 0 && newPassword !== currentPassword;
    const matchesConfirm =
      confirmPassword.length > 0 && newPassword === confirmPassword;

    let score = 0;
    if (minLen) score += 1;
    if (hasLetter && hasNumber) score += 1;
    if (newPassword.length >= 14 || hasSymbolOrUpper) score += 1;
    if (minLen && hasLetter && hasNumber && hasSymbolOrUpper) score += 1;

    return {
      minLen,
      hasLetter,
      hasNumber,
      notSame,
      matchesConfirm,
      score,
      valid: minLen && hasLetter && hasNumber && notSame && matchesConfirm,
    };
  }, [currentPassword, newPassword, confirmPassword]);

  const strengthLabel =
    newPassword.length === 0
      ? null
      : checks.score <= 1
        ? { text: 'Débil', barClass: 'bg-rose-500', textClass: 'text-rose-400' }
        : checks.score === 2
          ? {
              text: 'Aceptable',
              barClass: 'bg-amber-400',
              textClass: 'text-amber-300',
            }
          : checks.score === 3
            ? {
                text: 'Buena',
                barClass: 'bg-indigo-400',
                textClass: 'text-indigo-300',
              }
            : {
                text: 'Fuerte',
                barClass: 'bg-emerald-400',
                textClass: 'text-emerald-300',
              };

  const changePwdMutation = useMutation({
    mutationFn: () => apiClient.changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setErrorMsg(null);
      const message =
        'Contraseña actualizada. Tus otras sesiones activas fueron cerradas por seguridad.';
      setSuccessMsg(message);
      toast({
        title: 'Contraseña actualizada',
        description: 'Tu sesión actual sigue activa y las demás fueron cerradas.',
        variant: 'success',
      });
      onSuccess?.();
    },
    onError: (err: Error) => {
      setSuccessMsg(null);
      setErrorMsg(err.message);
      toast({
        title: 'No se pudo actualizar la contraseña',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const revokeOthersMutation = useMutation({
    mutationFn: () => apiClient.logoutAllOtherSessions(),
    onSuccess: () => {
      toast({
        title: 'Otras sesiones cerradas',
        description:
          'Solo permanece activa la sesión de este navegador.',
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'Error al revocar sesiones',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!currentPassword) {
      setErrorMsg('Ingresa tu contraseña actual.');
      return;
    }
    if (!checks.minLen || !checks.hasLetter || !checks.hasNumber) {
      setErrorMsg(
        'La nueva contraseña debe tener al menos 10 caracteres, una letra y un número.'
      );
      return;
    }
    if (!checks.notSame) {
      setErrorMsg('La nueva contraseña debe ser diferente a la actual.');
      return;
    }
    if (!checks.matchesConfirm) {
      setErrorMsg('La confirmación no coincide con la nueva contraseña.');
      return;
    }
    changePwdMutation.mutate();
  };

  return (
    <div className="space-y-5">
      {/* Tarjeta de cuenta actual */}
      {user && (
        <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-100 truncate">
                {user.name}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {user.email} · {user.role_label}
              </p>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
            PBKDF2-SHA256
          </span>
        </div>
      )}

      {/* Formulario principal de cambio de contraseña */}
      <section
        className={
          compact
            ? 'space-y-4'
            : 'p-5 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-4'
        }
      >
        {!compact && (
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Cambiar mi contraseña
              </h2>
              <p className="text-xs text-slate-400">
                Al guardar, tu sesión actual continúa sin interrupción y se cierran automáticamente las sesiones en otros dispositivos.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Contraseña actual */}
          <div>
            <label
              htmlFor="pwd-current"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Contraseña actual
            </label>
            <div className="relative">
              <input
                id="pwd-current"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Ingresa tu contraseña actual"
                className="w-full pr-10 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                aria-label={
                  showCurrent
                    ? 'Ocultar contraseña actual'
                    : 'Mostrar contraseña actual'
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-200"
              >
                {showCurrent ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Nueva contraseña + Confirmación */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="pwd-new"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Nueva contraseña
              </label>
              <div className="relative">
                <input
                  id="pwd-new"
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 10 caracteres"
                  className="w-full pr-10 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  aria-label={
                    showNew
                      ? 'Ocultar nueva contraseña'
                      : 'Mostrar nueva contraseña'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-200"
                >
                  {showNew ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="pwd-confirm"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Confirmar nueva contraseña
              </label>
              <div className="relative">
                <input
                  id="pwd-confirm"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  maxLength={128}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repite la nueva contraseña"
                  className="w-full pr-10 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={
                    showConfirm
                      ? 'Ocultar confirmación'
                      : 'Mostrar confirmación'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-200"
                >
                  {showConfirm ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Medidor de fortaleza + requisitos */}
          {newPassword.length > 0 && (
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/90 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">
                  Fortaleza de la contraseña
                </span>
                {strengthLabel && (
                  <span
                    className={`text-[11px] font-semibold ${strengthLabel.textClass}`}
                  >
                    {strengthLabel.text}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                {[1, 2, 3, 4].map((step) => (
                  <div
                    key={step}
                    className={`h-1.5 rounded-full transition-colors ${
                      checks.score >= step
                        ? strengthLabel?.barClass ?? 'bg-indigo-500'
                        : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5 text-[11px]">
                {[
                  { ok: checks.minLen, label: 'Mínimo 10 caracteres' },
                  {
                    ok: checks.hasLetter && checks.hasNumber,
                    label: 'Al menos 1 letra y 1 número',
                  },
                  { ok: checks.notSame, label: 'Diferente a la actual' },
                  { ok: checks.matchesConfirm, label: 'Coincide con la confirmación' },
                ].map((item) => (
                  <li
                    key={item.label}
                    className={`flex items-center gap-1.5 ${
                      item.ok ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {item.ok ? (
                      <CheckCircle2
                        className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle
                        className="h-3.5 w-3.5 text-slate-600 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>{item.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {errorMsg && (
            <p
              role="alert"
              className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2"
            >
              {errorMsg}
            </p>
          )}
          {successMsg && (
            <p
              role="status"
              className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2"
            >
              {successMsg}
            </p>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={changePwdMutation.isPending || !checks.valid}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white transition-colors"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              {changePwdMutation.isPending
                ? 'Actualizando...'
                : 'Actualizar contraseña'}
            </button>
          </div>
        </form>
      </section>

      {/* Revocar otras sesiones activas */}
      <section
        className={
          compact
            ? 'pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
            : 'p-5 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
        }
      >
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-slate-100">
            Sesiones en otros dispositivos
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Revoca todos los tokens de sesión abiertos en otros navegadores o teléfonos manteniendo activa esta sesión.
          </p>
        </div>
        <button
          type="button"
          disabled={revokeOthersMutation.isPending}
          onClick={() => revokeOthersMutation.mutate()}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 hover:text-amber-300 hover:border-amber-500/40 transition-colors shrink-0 disabled:opacity-50"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          {revokeOthersMutation.isPending
            ? 'Cerrando...'
            : 'Cerrar otras sesiones'}
        </button>
      </section>
    </div>
  );
};
