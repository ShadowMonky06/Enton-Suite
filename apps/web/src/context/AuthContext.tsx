import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  ActiveLoginBrand,
  DEFAULT_ENTON_CRM_BRAND,
  tenantToActiveBrand,
} from '../components/auth/DynamicBrandBackdrop';
import {
  apiClient,
  ApiError,
  getActiveTenantId,
  getStoredAccessToken,
  setActiveTenantId,
} from '../lib/apiClient';
import { queryClient } from '../lib/queryClient';
import { AuthUser, Tenant } from '../types/api';

interface SplashState {
  brand: ActiveLoginBrand;
  subtitle?: string;
  fadingOut: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  activeTenant: Tenant | null;
  activeTenantId: string | null;
  loading: boolean;
  splash: SplashState | null;
  login: (
    email: string,
    password: string
  ) => Promise<{ user?: AuthUser; error?: string }>;
  logout: () => Promise<void>;
  selectTenantWorkspace: (tenant: Tenant) => void;
  updateActiveTenant: (patch: Partial<Tenant>) => void;
  clearTenantWorkspace: () => void;
  triggerSplash: (brand: ActiveLoginBrand, subtitle?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);
  const [activeTenantId, setActiveTenantIdState] = useState<string | null>(() =>
    getActiveTenantId()
  );
  const [loading, setLoading] = useState(true);
  const [splash, setSplash] = useState<SplashState | null>(null);

  const triggerSplash = useCallback(
    (brand: ActiveLoginBrand, subtitle?: string) => {
      setSplash({ brand, subtitle, fadingOut: false });
      window.setTimeout(() => {
        setSplash((prev) => (prev ? { ...prev, fadingOut: true } : null));
      }, 1450);
      window.setTimeout(() => {
        setSplash(null);
      }, 1800);
    },
    []
  );

  useEffect(() => {
    const token = getStoredAccessToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiClient
      .me()
      .then(async ({ user: u, tenant: t }) => {
        setUser(u);
        if (u.role === 'AGENCY_ADMIN') {
          const savedTid = getActiveTenantId();
          if (savedTid) {
            try {
              const { tenants } = await apiClient.getAgencyTenants();
              const found = tenants.find((item) => item.id === savedTid) ?? null;
              setActiveTenant(found);
              setActiveTenantIdState(found ? found.id : null);
              if (!found) setActiveTenantId(null);
            } catch {
              setActiveTenant(null);
            }
          }
        } else {
          setActiveTenant(t);
          setActiveTenantId(u.tenant_id);
          setActiveTenantIdState(u.tenant_id);
        }
      })
      .catch(() => {
        setUser(null);
        setActiveTenant(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = async (email: string, password: string) => {
    try {
      const res = await apiClient.login(email, password);
      setUser(res.user);
      if (res.user.role === 'AGENCY_ADMIN') {
        setActiveTenant(null);
        setActiveTenantId(null);
        setActiveTenantIdState(null);
        triggerSplash(
          DEFAULT_ENTON_CRM_BRAND,
          'Cargando Vista de Agencia · EntonCRM'
        );
      } else {
        setActiveTenant(res.tenant);
        setActiveTenantId(res.user.tenant_id);
        setActiveTenantIdState(res.user.tenant_id);
        triggerSplash(
          res.tenant
            ? tenantToActiveBrand(res.tenant)
            : DEFAULT_ENTON_CRM_BRAND
        );
      }
      queryClient.clear();
      return { user: res.user };
    } catch (err) {
      if (err instanceof ApiError) {
        return { error: err.message };
      }
      return {
        error:
          'No se pudo conectar con la API del CRM. Verifica que apps/api esté en ejecución.',
      };
    }
  };

  const logout = async () => {
    await apiClient.logout();
    setUser(null);
    setActiveTenant(null);
    setActiveTenantIdState(null);
    queryClient.clear();
  };

  const selectTenantWorkspace = (tenant: Tenant) => {
    setActiveTenant(tenant);
    setActiveTenantId(tenant.id);
    setActiveTenantIdState(tenant.id);
    queryClient.clear();
    triggerSplash(tenantToActiveBrand(tenant), `Abriendo CRM de ${tenant.name}`);
  };

  const updateActiveTenant = (patch: Partial<Tenant>) => {
    setActiveTenant((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const clearTenantWorkspace = () => {
    setActiveTenant(null);
    setActiveTenantId(null);
    setActiveTenantIdState(null);
    queryClient.clear();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        activeTenant,
        activeTenantId,
        loading,
        splash,
        login,
        logout,
        selectTenantWorkspace,
        updateActiveTenant,
        clearTenantWorkspace,
        triggerSplash,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
