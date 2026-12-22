import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import { User } from '../types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (payload: Record<string, unknown>) => Promise<User>;
  setSession: (token: string, user: User, refreshToken?: string) => void;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('riderx_token'));
  const [user, setUser] = useState<User | null>(() => {
    const raw = localStorage.getItem('riderx_user');
    return raw ? JSON.parse(raw) : null;
  });
  const [loading, setLoading] = useState<boolean>(!!localStorage.getItem('riderx_token'));

  const refreshMe = async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.data.user);
      localStorage.setItem('riderx_user', JSON.stringify(res.data.user));
    } catch {
      localStorage.removeItem('riderx_token');
      localStorage.removeItem('riderx_refresh_token');
      localStorage.removeItem('riderx_user');
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) {
      refreshMe();
    } else {
      setLoading(false);
    }
  }, []);

  const persistAuth = (t: string, u: User, rt?: string) => {
    localStorage.setItem('riderx_token', t);
    if (rt) localStorage.setItem('riderx_refresh_token', rt);
    localStorage.setItem('riderx_user', JSON.stringify(u));
    setToken(t);
    setUser(u);
  };

  const login = async (identifier: string, password: string): Promise<User> => {
    const cleanId = identifier.trim();
    const res = await api.post('/auth/login', { identifier: cleanId, email: cleanId, password });
    const { token: t, refresh_token: rt, user: u } = res.data;
    persistAuth(t, u, rt);
    return u;
  };

  const register = async (payload: Record<string, unknown>): Promise<User> => {
    const res = await api.post('/auth/register', payload);
    const { token: t, refresh_token: rt, user: u } = res.data;
    persistAuth(t, u, rt);
    return u;
  };

  const setSession = (t: string, u: User, rt?: string) => {
    persistAuth(t, u, rt);
  };

  const logout = async () => {
    const rt = localStorage.getItem('riderx_refresh_token');
    try {
      if (rt) {
        await api.post('/auth/logout', { refresh_token: rt });
      }
    } catch {
      // ignore network failure during local sign-out
    }
    localStorage.removeItem('riderx_token');
    localStorage.removeItem('riderx_refresh_token');
    localStorage.removeItem('riderx_user');
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, setSession, logout, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
