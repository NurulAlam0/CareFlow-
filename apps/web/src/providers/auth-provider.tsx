"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiRequest, restoreSession, setAccessToken } from '@/lib/api';

export type CareFlowRole = 'admin' | 'doctor' | 'receptionist' | 'patient';
export type CareFlowUser = { id: string; fullName: string; email?: string; phone?: string; role: CareFlowRole; status: string; patientNumber?: string; avatarUrl?: string };

type AuthContextValue = {
  user: CareFlowUser | null;
  loading: boolean;
  signIn: (identifier: string, password: string) => Promise<CareFlowUser>;
  register: (input: { fullName: string; email?: string; phone?: string; password: string }) => Promise<CareFlowUser>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CareFlowUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    const token = await restoreSession();
    if (!token) { setUser(null); return; }
    const result = await apiRequest<{ user: CareFlowUser }>('/auth/me');
    setUser(result.user);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = await restoreSession();
        if (!token) return;
        const result = await apiRequest<{ user: CareFlowUser }>('/auth/me');
        if (active) setUser(result.user);
      } catch {
        setAccessToken(null);
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const signIn = useCallback(async (identifier: string, password: string) => {
    const result = await apiRequest<{ user: CareFlowUser; accessToken: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
    setAccessToken(result.accessToken);
    setUser(result.user);
    return result.user;
  }, []);

  const register = useCallback(async (input: { fullName: string; email?: string; phone?: string; password: string }) => {
    const result = await apiRequest<{ user: CareFlowUser; accessToken: string }>('/auth/register', { method: 'POST', body: JSON.stringify(input) });
    setAccessToken(result.accessToken);
    setUser(result.user);
    return result.user;
  }, []);

  const signOut = useCallback(async () => {
    try { await apiRequest<{ message: string }>('/auth/logout', { method: 'POST' }); }
    finally { setAccessToken(null); setUser(null); }
  }, []);

  const value = useMemo(() => ({ user, loading, signIn, register, signOut, refreshMe }), [user, loading, signIn, register, signOut, refreshMe]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}
