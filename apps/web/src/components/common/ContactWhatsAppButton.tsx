import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AtSign, Loader2, MessageCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';
import {
  buildWhatsAppHref,
  getContactWhatsAppDisplay,
} from '../../lib/formatters';
import { getTenantEnabledModules } from '../../lib/modules';

export interface ContactWhatsAppButtonProps {
  contactId?: string | null;
  phone?: string | null;
  whatsappUsername?: string | null;
  whatsappBsuid?: string | null;
  dealId?: string | null;
  draftText?: string | null;
  label?: string;
  variant?: 'pill' | 'solid' | 'outline' | 'icon' | 'inline';
  className?: string;
  stopPropagation?: boolean;
  onOpened?: () => void;
  ariaLabel?: string;
  showSecondaryUsername?: boolean;
}

/**
 * Botón unificado de WhatsApp en el CRM:
 * - Muestra el número formateado con código de país (+51 9XX XXX XXX), o su `@usuario`
 *   de WhatsApp (o ID de usuario Meta BSUID si ocultó el número).
 * - Al presionar abre/reabre directamente la conversación dentro de la Bandeja del CRM
 *   (`/inbox?conv=...`) en lugar de mandar al WhatsApp nativo externo.
 */
export const ContactWhatsAppButton: React.FC<ContactWhatsAppButtonProps> = ({
  contactId,
  phone,
  whatsappUsername,
  whatsappBsuid,
  dealId,
  draftText,
  label,
  variant = 'pill',
  className = '',
  stopPropagation = false,
  onOpened,
  ariaLabel,
  showSecondaryUsername = false,
}) => {
  const navigate = useNavigate();
  const { activeTenant } = useAuth();
  const { toast } = useToast();
  const [opening, setOpening] = useState(false);

  const inboxEnabled = getTenantEnabledModules(activeTenant).has('inbox');
  const display = getContactWhatsAppDisplay(
    {
      phone,
      whatsapp_username: whatsappUsername,
      whatsapp_bsuid: whatsappBsuid,
    },
    activeTenant?.currency
  );

  // Si no hay ni identidad WhatsApp ni contactId para abrir chat, no renderizar
  if (!display.canOpenWhatsApp && !contactId) return null;

  const canOpenInCrm = Boolean(contactId && inboxEnabled);
  const fallbackWaHref = !canOpenInCrm
    ? buildWhatsAppHref(phone, draftText)
    : null;

  if (!canOpenInCrm && !fallbackWaHref) return null;

  const textLabel = label ?? (display.label || 'Abrir chat');
  const tooltip = display.canOpenWhatsApp
    ? display.title
    : 'Abrir conversación de WhatsApp en Bandeja CRM';

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) {
      e.stopPropagation();
    }
    if (opening) return;

    if (canOpenInCrm && contactId) {
      setOpening(true);
      try {
        const res = await apiClient.openConversation({
          contact_id: contactId,
          channel: 'WHATSAPP',
          deal_id: dealId ?? undefined,
        });
        const params = new URLSearchParams({ conv: res.id });
        if (draftText?.trim()) {
          params.set('draft', draftText.trim());
        }
        onOpened?.();
        navigate(`/inbox?${params.toString()}`);
      } catch (err) {
        toast({
          title: 'No se pudo abrir la conversación',
          description:
            err instanceof Error
              ? err.message
              : 'Intenta nuevamente desde la Bandeja.',
          variant: 'error',
        });
      } finally {
        setOpening(false);
      }
      return;
    }

    if (fallbackWaHref) {
      window.open(fallbackWaHref, '_blank', 'noopener,noreferrer');
      onOpened?.();
    }
  };

  const Icon = opening
    ? Loader2
    : display.kind === 'username'
      ? AtSign
      : MessageCircle;
  const iconClass = opening ? 'animate-spin' : '';

  if (variant === 'icon') {
    return (
      <button
        type="button"
        disabled={opening}
        onPointerDown={stopPropagation ? (e) => e.stopPropagation() : undefined}
        onClick={handleClick}
        aria-label={ariaLabel || tooltip}
        title={tooltip}
        className={`inline-flex items-center justify-center rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400 transition-colors disabled:opacity-60 shrink-0 ${className || 'h-7 w-7'}`}
      >
        <Icon className={`h-3.5 w-3.5 ${iconClass}`} />
      </button>
    );
  }

  if (variant === 'inline') {
    return (
      <button
        type="button"
        disabled={opening}
        onPointerDown={stopPropagation ? (e) => e.stopPropagation() : undefined}
        onClick={handleClick}
        aria-label={ariaLabel || tooltip}
        title={tooltip}
        className={`inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 hover:underline font-medium transition-colors disabled:opacity-60 tabular-nums ${className}`}
      >
        <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClass}`} />
        <span className="truncate">{textLabel}</span>
      </button>
    );
  }

  if (variant === 'solid') {
    return (
      <button
        type="button"
        disabled={opening}
        onPointerDown={stopPropagation ? (e) => e.stopPropagation() : undefined}
        onClick={handleClick}
        aria-label={ariaLabel || tooltip}
        title={tooltip}
        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors disabled:opacity-60 ${className}`}
      >
        <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClass}`} />
        <span className="truncate">{textLabel}</span>
      </button>
    );
  }

  if (variant === 'outline') {
    return (
      <button
        type="button"
        disabled={opening}
        onPointerDown={stopPropagation ? (e) => e.stopPropagation() : undefined}
        onClick={handleClick}
        aria-label={ariaLabel || tooltip}
        title={tooltip}
        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition-colors disabled:opacity-60 tabular-nums ${className}`}
      >
        <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClass}`} />
        <span className="truncate">{textLabel}</span>
      </button>
    );
  }

  // Default: 'pill' (ideal para tablas y tarjetas de contacto)
  return (
    <div className="inline-flex flex-col items-start gap-0.5 max-w-full">
      <button
        type="button"
        disabled={opening}
        onPointerDown={stopPropagation ? (e) => e.stopPropagation() : undefined}
        onClick={handleClick}
        aria-label={ariaLabel || tooltip}
        title={tooltip}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium hover:bg-emerald-500/25 transition-colors disabled:opacity-60 tabular-nums max-w-full ${className}`}
      >
        <Icon className={`h-3 w-3 shrink-0 ${iconClass}`} />
        <span className="truncate">{textLabel}</span>
      </button>
      {showSecondaryUsername && display.secondary && (
        <span className="text-[10px] text-slate-400 pl-1 truncate max-w-full">
          {display.secondary}
        </span>
      )}
    </div>
  );
};
