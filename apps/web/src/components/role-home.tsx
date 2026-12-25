"use client";

import { ArrowUpRight, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import type { CareFlowRole } from '@/providers/auth-provider';

const descriptions: Record<CareFlowRole, string> = {
  admin: 'Manage departments, staff profiles, schedules, and hospital operations from one workspace.',
  doctor: 'Review your schedule, manage your queue, and access your assigned patient workflows.',
  receptionist: 'Coordinate appointments, check patients in, monitor queues, and support billing operations.',
  patient: 'Book appointments and keep track of your hospital visits, prescriptions, and invoices.',
};

export function RoleHome({ role }: { role: CareFlowRole }) {
  return <RequireRole roles={[role]}><PortalShell role={role} title="Dashboard"><section className="welcome-panel"><div><span className="eyebrow">CAREFLOW WORKSPACE</span><h2>Welcome to CareFlow</h2><p>{descriptions[role]}</p></div><div className="welcome-icon"><CheckCircle2 size={34} /></div></section><section className="section-heading"><div><h2>Implementation workspace</h2><p>This portal is connected to the CareFlow foundation. Feature modules will be enabled milestone by milestone.</p></div></section><div className="notice-card"><div className="notice-icon"><CheckCircle2 size={20} /></div><div><strong>Foundation is ready to extend</strong><p>Authentication, role-based access, MongoDB connection, and the first Admin master-data module are included in this starter.</p></div><Link href={role === 'admin' ? '/admin/departments' : '/auth/login'} className="text-link">{role === 'admin' ? 'Open Departments' : 'Account settings'} <ArrowUpRight size={16} /></Link></div></PortalShell></RequireRole>;
}
