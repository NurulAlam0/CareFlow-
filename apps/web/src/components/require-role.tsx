"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth, type CareFlowRole } from '@/providers/auth-provider';

export function RequireRole({ roles, children }: { roles: CareFlowRole[]; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace('/auth/login');
    else if (!roles.includes(user.role)) router.replace(`/${user.role}/dashboard`);
  }, [loading, user, roles, router]);
  if (loading || !user || !roles.includes(user.role)) return <div className="page-loading">Loading your secure workspace…</div>;
  return <>{children}</>;
}
