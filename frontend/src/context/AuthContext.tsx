import React, { createContext, useContext, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';

export type UserRole =
  | 'ADMIN'
  | 'PROJECT_MANAGER'
  | 'SITE_ENGINEER'
  | 'STOREKEEPER'
  | 'INVESTOR'
  | 'FINANCIER';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  preferredLanguage: 'en' | 'ta';
  organizationId: string;
  organizationName: string;
  permissions: string[];
}

interface AuthContextValue {
  user: AuthUser | null;
  activeProjectId: string;
  setActiveProjectId: (id: string) => void;
  login: (user: AuthUser, accessToken: string, csrfToken?: string) => void;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { i18n } = useTranslation();
  const [user, setUser] = useState<AuthUser | null>(() => {
    const raw = localStorage.getItem('billx_v3_user');
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  });
  const [activeProjectId, setActiveProjectIdState] = useState<string>(
    () => localStorage.getItem('billx_v3_project') || ''
  );

  useEffect(() => {
    if (user?.preferredLanguage && i18n.language !== user.preferredLanguage) {
      i18n.changeLanguage(user.preferredLanguage);
      localStorage.setItem('billx_v3_lang', user.preferredLanguage);
    }
  }, [user, i18n]);

  const setActiveProjectId = (id: string) => {
    setActiveProjectIdState(id);
    if (id) localStorage.setItem('billx_v3_project', id);
    else localStorage.removeItem('billx_v3_project');
  };

  const login = (userData: AuthUser, accessToken: string, csrfToken?: string) => {
    localStorage.setItem('billx_v3_token', accessToken);
    localStorage.setItem('billx_v3_user', JSON.stringify(userData));
    if (csrfToken) localStorage.setItem('billx_v3_csrf', csrfToken);
    setUser(userData);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Clear local session regardless
    }
    localStorage.removeItem('billx_v3_token');
    localStorage.removeItem('billx_v3_user');
    localStorage.removeItem('billx_v3_csrf');
    setUser(null);
  };

  const can = (permission: string) => {
    if (!user) return false;
    if (user.role === 'ADMIN') return true;
    return user.permissions.includes(permission);
  };

  return (
    <AuthContext.Provider value={{ user, activeProjectId, setActiveProjectId, login, logout, can }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
