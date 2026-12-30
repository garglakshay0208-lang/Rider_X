import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import { User } from '../types';

export interface MfaChallengeResponse {
  mfa_required: true;
  mfa_setup_required: boolean;
  mfa_challenge_token: string;
  role?: string;
  admin_role?: string;
  email?: string;
}

export type LoginResult =
  | { status: 'authenticated'; user: User }
  | { status: 'mfa_required'; challenge: MfaChallengeResponse };

const MFA_CHALLENGE_KEY = 'riderx_mfa_challenge';

export function storePendingMfaChallenge(c: MfaChallengeResponse): void {
  sessionStorage.setItem(MFA_CHALLENGE_KEY, JSON.stringify(c));
}

export function loadPendingMfaChallenge(): MfaChallengeResponse | null {
  try {
    const raw = sessionStorage.getItem(MFA_CHALLENGE_KEY);
    return raw ? (JSON.parse(raw) as MfaChallengeResponse) : null;
  } catch {
    return null;
  }
}

export function clearPendingMfaChallenge(): void {
  sessionStorage.removeItem(MFA_CHALLENGE_KEY);
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  loginWithChallenge: (email: string, password: string) => Promise<LoginResult>;
  register: (payload: Record<string, unknown>) => Promise<{ user?: User; challenge?: MfaChallengeResponse }>;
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
    clearPendingMfaChallenge();
    setToken(t);
    setUser(u);
  };

  const loginWithChallenge = async (identifier: string, password: string): Promise<LoginResult> => {
    const cleanId = identifier.trim();
    const res = await api.post('/auth/login', { identifier: cleanId, email: cleanId, password });
    if (res.data?.mfa_required) {
      const challenge: MfaChallengeResponse = {
        mfa_required: true,
        mfa_setup_required: Boolean(res.data.mfa_setup_required),
        mfa_challenge_token: String(res.data.mfa_challenge_token || ''),
        role: res.data.role,
        admin_role: res.data.admin_role,
        email: res.data.email,
      };
      storePendingMfaChallenge(challenge);
      return { status: 'mfa_required', challenge };
    }
    const { token: t, refresh_token: rt, user: u } = res.data;
    persistAuth(t, u, rt);
    return { status: 'authenticated', user: u };
  };

  const login = async (identifier: string, password: string): Promise<User> => {
    const res = await loginWithChallenge(identifier, password);
    if (res.status === 'mfa_required') {
      throw new Error('MFA verification required');
    }
    return res.user;
  };

  const register = async (payload: Record<string, unknown>) => {
    const res = await api.post('/auth/register', payload);
    if (res.data?.mfa_required) {
      const challenge: MfaChallengeResponse = {
        mfa_required: true,
        mfa_setup_required: Boolean(res.data.mfa_setup_required),
        mfa_challenge_token: String(res.data.mfa_challenge_token || ''),
        role: res.data.role,
        email: res.data.email,
      };
      storePendingMfaChallenge(challenge);
      return { challenge };
    }
    const { token: t, refresh_token: rt, user: u } = res.data;
    persistAuth(t, u, rt);
    return { user: u };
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
      // ignore network errors during sign-out
    }
    localStorage.removeItem('riderx_token');
    localStorage.removeItem('riderx_refresh_token');
    localStorage.removeItem('riderx_user');
    clearPendingMfaChallenge();
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, token, loading, login, loginWithChallenge, register, setSession, logout, refreshMe }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};
