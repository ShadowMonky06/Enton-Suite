import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  CornerDownLeft,
  Handshake,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiClient } from '../../lib/apiClient';
import {
  formatMoneyFromCents,
  getContactWhatsAppDisplay,
} from '../../lib/formatters';
import { getTenantEnabledModules } from '../../lib/modules';
import { NAV_ITEMS } from './WorkspaceLayout';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
}

interface CommandOption {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  rightLabel?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

/**
 * Command Palette (Ctrl+K / ⌘K) inspirada en cmdk, Linear y Dub.co:
 * - Búsqueda FTS5 en vivo (contactos, oportunidades, empresas)
 * - Navegación y acciones rápidas por módulo activo
 * - Control total por teclado (↑ / ↓ / Enter / Esc) y semántica WAI-ARIA combobox/listbox
 */
export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const navigate = useNavigate();
  const { user, activeTenant, clearTenantWorkspace } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const themeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 180);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebounced('');
      setActiveIndex(0);
      return;
    }

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());

    return () => {
      window.cancelAnimationFrame(raf);
      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  const { data, isFetching } = useQuery({
    queryKey: ['global-search', debounced],
    queryFn: () => apiClient.globalSearch(debounced),
    enabled: open && debounced.length >= 2,
  });

  const enabledModules = getTenantEnabledModules(activeTenant);

  const options = useMemo<CommandOption[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CommandOption[] = [];

    const goTo = (path: string) => {
      onClose();
      navigate(path);
    };

    // 1. Resultados FTS5 en vivo (contactos, deals, empresas)
    if (debounced.length >= 2 && data) {
      for (const ct of data.contacts) {
        const waDisp = getContactWhatsAppDisplay(ct, activeTenant?.currency);
        list.push({
          id: `contact-${ct.id}`,
          section: 'Contactos / Clientes',
          title: `${ct.first_name} ${ct.last_name}`.trim(),
          subtitle:
            ct.interest ||
            (waDisp.canOpenWhatsApp ? waDisp.label : null) ||
            ct.company_name ||
            ct.email ||
            'Cliente',
          icon: <UserRound className="h-4 w-4 text-sky-400 shrink-0" />,
          onSelect: () => goTo(`/contacts/${ct.id}`),
        });
      }
      for (const dl of data.deals) {
        list.push({
          id: `deal-${dl.id}`,
          section: 'Oportunidades / Ventas',
          title: dl.title,
          subtitle: `${
            dl.primary_contact_name?.trim() || dl.company_name || 'Oportunidad'
          } · ${dl.stage_name}`,
          rightLabel: formatMoneyFromCents(dl.amount_cents, dl.currency),
          icon: <Handshake className="h-4 w-4 text-emerald-400 shrink-0" />,
          onSelect: () => goTo(`/deals/${dl.id}`),
        });
      }
      for (const c of data.companies) {
        list.push({
          id: `company-${c.id}`,
          section: 'Empresas',
          title: c.name,
          subtitle: c.domain || c.industry,
          icon: <Building2 className="h-4 w-4 text-indigo-400 shrink-0" />,
          onSelect: () => goTo(`/companies/${c.id}`),
        });
      }
    }

    // 2. Navegación rápida a módulos activos
    const navMatches = NAV_ITEMS.filter((item) => {
      if (!enabledModules.has(item.id)) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
      );
    });

    for (const item of navMatches) {
      const Icon = item.icon;
      list.push({
        id: `nav-${item.id}`,
        section: 'Ir a sección',
        title: item.label,
        subtitle: item.subtitle,
        rightLabel: item.shortcut ? `G ${item.shortcut}` : undefined,
        icon: <Icon className="h-4 w-4 text-indigo-400 shrink-0" />,
        onSelect: () => goTo(item.to),
      });
    }

    // 3. Acciones rápidas del sistema
    const themeLabel =
      theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    if (!q || themeLabel.toLowerCase().includes(q) || 'tema'.includes(q)) {
      list.push({
        id: 'action-theme',
        section: 'Acciones rápidas',
        title: themeLabel,
        subtitle: 'Alterna la apariencia visual con transición suave',
        icon:
          theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-400 shrink-0" />
          ) : (
            <Moon className="h-4 w-4 text-indigo-400 shrink-0" />
          ),
        onSelect: () => {
          onClose();
          themeBtnRef.current?.click();
        },
      });
    }

    if (
      user?.role === 'AGENCY_ADMIN' &&
      (!q || 'agencia empresas plantillas'.includes(q))
    ) {
      list.push({
        id: 'action-agency',
        section: 'Acciones rápidas',
        title: 'Volver a Vista de Agencia',
        subtitle: 'Administrar empresas clientes, plantillas y Add-Ons',
        icon: <ShieldCheck className="h-4 w-4 text-indigo-400 shrink-0" />,
        onSelect: () => {
          onClose();
          clearTenantWorkspace();
          navigate('/agency/tenants');
        },
      });
    }

    return list;
  }, [
    query,
    debounced,
    data,
    enabledModules,
    theme,
    user?.role,
    navigate,
    onClose,
    clearTenantWorkspace,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, options.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        options.length === 0 ? 0 : (prev + 1) % options.length
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        options.length === 0 ? 0 : (prev - 1 + options.length) % options.length
      );
      return;
    }
    if (e.key === 'Enter' && options[activeIndex]) {
      e.preventDefault();
      options[activeIndex].onSelect();
    }
  };

  if (!open) return null;

  // Agrupar manteniendo el índice global para el resaltado por teclado
  const grouped: Array<{
    section: string;
    items: Array<{ opt: CommandOption; index: number }>;
  }> = [];
  options.forEach((opt, index) => {
    const last = grouped[grouped.length - 1];
    if (last && last.section === opt.section) {
      last.items.push({ opt, index });
    } else {
      grouped.push({ section: opt.section, items: [{ opt, index }] });
    }
  });

  const activeOptionId = options[activeIndex]
    ? `cmdk-opt-${options[activeIndex].id}`
    : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 sm:px-4 bg-black/70 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Botón auxiliar invisible para disparar ViewTransition en cambio de tema */}
      <button
        ref={themeBtnRef}
        type="button"
        onClick={toggleTheme}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos y búsqueda global"
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800">
          <Search className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar contactos, teléfonos, oportunidades o comandos..."
            className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar buscador"
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          id="cmdk-listbox"
          role="listbox"
          className="max-h-[58vh] overflow-y-auto p-2.5 space-y-3"
        >
          {isFetching && debounced.length >= 2 && (
            <p className="text-[11px] text-indigo-400 px-2.5 py-1">
              Buscando en registros...
            </p>
          )}

          {grouped.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-8">
              Sin coincidencias para "{query.trim()}".
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.section}>
                <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  {group.section}
                </p>
                <div className="space-y-0.5">
                  {group.items.map(({ opt, index }) => {
                    const isSelected = index === activeIndex;
                    return (
                      <button
                        key={opt.id}
                        id={`cmdk-opt-${opt.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={opt.onSelect}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-colors ${
                          isSelected
                            ? 'bg-indigo-500/15 text-slate-100 border border-indigo-500/30'
                            : 'text-slate-300 border border-transparent hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {opt.icon}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-100 truncate">
                              {opt.title}
                            </p>
                            {opt.subtitle && (
                              <p className="text-[11px] text-slate-400 truncate">
                                {opt.subtitle}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {opt.rightLabel && (
                            <span className="text-[11px] font-medium tabular-nums text-emerald-400">
                              {opt.rightLabel}
                            </span>
                          )}
                          {isSelected && (
                            <ArrowRight
                              className="h-3.5 w-3.5 text-indigo-400"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">
                ↑↓
              </kbd>
              Navegar
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">
                <CornerDownLeft className="h-2.5 w-2.5 inline" />
              </kbd>
              Abrir
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">
                Esc
              </kbd>
              Cerrar
            </span>
          </div>
          <span className="hidden sm:inline text-[10px]">Enton Suite Command</span>
        </div>
      </div>
    </div>
  );
};
