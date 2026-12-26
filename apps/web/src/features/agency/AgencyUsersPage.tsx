import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  KeyRound,
  Link2,
  Search,
  Shield,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { Modal } from '../../components/ui/Modal';
import { PanelSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/apiClient';

/**
 * Gestión de Usuarios de Empresas Clientes — Patrón Master-Detail 2 columnas
 * (paridad visual exacta con EntonGrowth 16_agencia_usuarios_permisos.png).
 */
export const AgencyUsersPage: React.FC = () => {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [inlinePassword, setInlinePassword] = useState('');

  // Form crear usuario
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'CLIENT_OWNER' | 'CLIENT_MEMBER'>(
    'CLIENT_MEMBER'
  );
  const [roleLabel, setRoleLabel] = useState('Asesor Comercial');
  const [tenantId, setTenantId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const { data: usersData, isLoading } = useQuery({
    queryKey: ['agency-users'],
    queryFn: apiClient.getAgencyUsers,
  });

  const { data: tenantsData } = useQuery({
    queryKey: ['agency-tenants'],
    queryFn: apiClient.getAgencyTenants,
  });

  const issueResetLinkMutation = useMutation({
    mutationFn: (userId: string) => apiClient.issueAgencyUserResetLink(userId),
    onSuccess: (res) => {
      navigator.clipboard.writeText(res.reset_url).catch(() => undefined);
      toast({
        title: 'Enlace de recuperación copiado (válido 1 h)',
        description: `Compártelo con ${res.user_email} por WhatsApp para que cree su propia clave.`,
        variant: 'success',
      });
    },
    onError: (err: Error) => {
      toast({
        title: 'No se pudo generar el enlace',
        description: err.message,
        variant: 'error',
      });
    },
  });

  const tenants = tenantsData?.tenants ?? [];
  const users = usersData?.users ?? [];

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.tenant_name || '').toLowerCase().includes(q)
    );
  }, [users, search]);

  useEffect(() => {
    if (
      filteredUsers.length > 0 &&
      (!selectedUserId || !filteredUsers.some((u) => u.id === selectedUserId))
    ) {
      setSelectedUserId(filteredUsers[0].id);
    }
  }, [filteredUsers, selectedUserId]);

  const selectedUser =
    filteredUsers.find((u) => u.id === selectedUserId) ?? null;

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createAgencyUser({
        name,
        email,
        password,
        role,
        role_label: roleLabel,
        tenant_id: tenantId || tenants[0]?.id || '',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agency-users'] });
      qc.invalidateQueries({ queryKey: ['agency-tenants'] });
      toast({
        title: 'Usuario cliente creado',
        description: `${name} (${email}) ya puede iniciar sesión.`,
      });
      setCreateOpen(false);
      setName('');
      setEmail('');
      setPassword('');
      setFormError(null);
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiClient.patchAgencyUser(id, { active }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['agency-users'] });
      toast({
        title: vars.active ? 'Acceso reactivado' : 'Acceso desactivado',
        variant: vars.active ? 'success' : 'info',
      });
    },
  });

  const resetPwdMutation = useMutation({
    mutationFn: () =>
      apiClient.resetAgencyUserPassword(selectedUser!.id, inlinePassword),
    onSuccess: () => {
      toast({
        title: 'Contraseña actualizada',
        description: `Se actualizó la clave de acceso para ${selectedUser?.name}.`,
      });
      setInlinePassword('');
    },
    onError: (err: Error) =>
      toast({
        title: 'No se pudo actualizar la clave',
        description: err.message,
        variant: 'error',
      }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-slate-400">
          Selecciona un usuario cliente para revisar su empresa asignada, rol, estado de acceso o restablecer su contraseña.
        </p>
        <button
          type="button"
          onClick={() => {
            setTenantId(tenants[0]?.id ?? '');
            setCreateOpen(true);
          }}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0"
        >
          <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
          Nuevo usuario cliente
        </button>
      </div>

      {isLoading ? (
        <PanelSkeleton rows={5} />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="Aún no hay usuarios de clientes"
          description="Crea el primer dueño o asesor comercial para que pueda acceder a su workspace."
          action={
            <button
              type="button"
              onClick={() => {
                setTenantId(tenants[0]?.id ?? '');
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Crear primer usuario
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Columna izquierda: Lista seleccionable (Master) */}
          <div className="lg:col-span-5 surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Usuarios asignados ({filteredUsers.length})
              </p>
            </div>

            <div className="relative">
              <Search
                className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filtrar usuarios"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre, correo o empresa..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950/90 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div
              role="listbox"
              aria-label="Lista de usuarios clientes"
              className="space-y-2 max-h-[520px] overflow-y-auto pr-0.5"
            >
              {filteredUsers.map((u) => {
                const isSelected = u.id === selectedUser?.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setSelectedUserId(u.id);
                      setInlinePassword('');
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors ${
                      isSelected
                        ? 'bg-indigo-500/15 border-indigo-500/40'
                        : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {u.name}
                      </span>
                      <StatusBadge
                        label={u.active ? 'Activo' : 'Inactivo'}
                        variant={u.active ? 'emerald' : 'rose'}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {u.email}
                    </p>
                    <p className="text-[10px] text-slate-500 truncate mt-1">
                      Empresa:{' '}
                      <span className="text-slate-300 font-medium">
                        {u.tenant_name || 'Sin asignar'}
                      </span>{' '}
                      · {u.role === 'CLIENT_OWNER' ? 'Owner' : 'Miembro'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Columna derecha: Panel de control del usuario seleccionado (Detail) */}
          <div className="lg:col-span-7 surface-card rounded-2xl border border-slate-800/90 bg-slate-900/85 p-5 space-y-5">
            {selectedUser ? (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-800/80">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base font-semibold text-slate-100">
                        Acceso y Empresa de {selectedUser.name}
                      </h2>
                      <StatusBadge
                        label={selectedUser.active ? 'Activo' : 'Inactivo'}
                        variant={selectedUser.active ? 'emerald' : 'rose'}
                        dot
                      />
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      {selectedUser.email} · {selectedUser.role_label}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={toggleActiveMutation.isPending}
                    onClick={() =>
                      toggleActiveMutation.mutate({
                        id: selectedUser.id,
                        active: !selectedUser.active,
                      })
                    }
                    className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors shrink-0 ${
                      selectedUser.active
                        ? 'bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/20'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                    }`}
                  >
                    {selectedUser.active ? 'Desactivar acceso' : 'Reactivar acceso'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                    <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-indigo-400" />
                      Empresa asignada
                    </p>
                    <p className="text-sm font-semibold text-slate-100">
                      {selectedUser.tenant_name || 'Sin asignar'}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                    <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <Shield className="h-3.5 w-3.5 text-emerald-400" />
                      Rol y nivel de permisos
                    </p>
                    <p className="text-sm font-semibold text-slate-100">
                      {selectedUser.role === 'CLIENT_OWNER'
                        ? 'Propietario (Owner)'
                        : 'Ejecutivo Comercial'}{' '}
                      · <span className="text-slate-400 font-normal">{selectedUser.role_label}</span>
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
                  <p className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <UserCheck className="h-4 w-4 text-emerald-400" />
                    Alcance del acceso
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {selectedUser.role === 'CLIENT_OWNER'
                      ? 'Este usuario administra todos los módulos y Add-Ons habilitados para su empresa, puede gestionar su equipo comercial y ver el reporte global.'
                      : 'Este usuario opera en los módulos activos de su empresa respetando las reglas anti-fuga configuradas (visibilidad de leads propios y exportación CSV).'}
                  </p>
                </div>

                {/* Barra inline para actualizar contraseña (paridad EntonGrowth) */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    resetPwdMutation.mutate();
                  }}
                  className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                >
                  <div className="relative flex-1">
                    <KeyRound
                      className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      aria-label={`Nueva contraseña para ${selectedUser.name}`}
                      value={inlinePassword}
                      onChange={(e) => setInlinePassword(e.target.value)}
                      placeholder="Asignar nueva contraseña (mín. 8 caracteres)"
                      className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950/90 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={resetPwdMutation.isPending || inlinePassword.length < 8}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-indigo-600 text-slate-100 border border-slate-700 hover:border-indigo-500 disabled:opacity-50 transition-colors shrink-0"
                  >
                    {resetPwdMutation.isPending
                      ? 'Actualizando...'
                      : 'Actualizar clave'}
                  </button>
                  <button
                    type="button"
                    disabled={
                      issueResetLinkMutation.isPending || !selectedUser.active
                    }
                    onClick={() => issueResetLinkMutation.mutate(selectedUser.id)}
                    title="Generar enlace seguro de 1 hora para que el usuario cambie su propia contraseña"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/35 disabled:opacity-50 transition-colors shrink-0"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {issueResetLinkMutation.isPending
                      ? 'Generando...'
                      : 'Link recuperación'}
                  </button>
                </form>
              </>
            ) : (
              <p className="text-xs text-slate-400 py-10 text-center">
                Selecciona un usuario de la lista para gestionar su acceso.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Modal Nuevo Usuario */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Crear usuario comercial"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label
              htmlFor="agency-user-name"
              className="block text-xs text-slate-400 mb-1"
            >
              Nombre *
            </label>
            <input
              id="agency-user-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="agency-user-email"
              className="block text-xs text-slate-400 mb-1"
            >
              Correo *
            </label>
            <input
              id="agency-user-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="agency-user-pwd"
              className="block text-xs text-slate-400 mb-1"
            >
              Contraseña inicial (mín. 8 caracteres) *
            </label>
            <input
              id="agency-user-pwd"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="agency-user-tenant"
                className="block text-xs text-slate-400 mb-1"
              >
                Empresa *
              </label>
              <select
                id="agency-user-tenant"
                required
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="agency-user-role"
                className="block text-xs text-slate-400 mb-1"
              >
                Rol
              </label>
              <select
                id="agency-user-role"
                value={role}
                onChange={(e) =>
                  setRole(e.target.value as 'CLIENT_OWNER' | 'CLIENT_MEMBER')
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
              >
                <option value="CLIENT_OWNER">Propietario (Owner)</option>
                <option value="CLIENT_MEMBER">Ejecutivo Comercial</option>
              </select>
            </div>
          </div>
          <div>
            <label
              htmlFor="agency-user-label"
              className="block text-xs text-slate-400 mb-1"
            >
              Cargo
            </label>
            <input
              id="agency-user-label"
              value={roleLabel}
              onChange={(e) => setRoleLabel(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100"
            />
          </div>

          {formError && (
            <p role="alert" className="text-xs text-rose-400">
              {formError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Crear usuario
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
