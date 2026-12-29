"use client";

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Activity, CalendarDays, CalendarPlus, ClipboardList, CreditCard, LayoutDashboard, LogOut, Settings, Stethoscope, Users, Building2, FileText, UserRound, UserCog, HeartPulse, House } from 'lucide-react';
import { useAuth, type CareFlowRole } from '@/providers/auth-provider';
import { PatientAiPanel } from '@/components/patient-ai-panel';

const menus: Record<CareFlowRole, { label: string; href: string; icon: typeof LayoutDashboard }[]> = {
  admin: [
    { label: 'Dashboard', href: '/admin/dashboard', icon: LayoutDashboard },
    { label: 'Departments', href: '/admin/departments', icon: Building2 },
    { label: 'Doctors', href: '/admin/doctors', icon: Stethoscope },
    { label: 'Patients', href: '/admin/patients', icon: Users },
    { label: 'Users', href: '/admin/users', icon: UserCog },
    { label: 'Doctor Schedules', href: '/admin/schedules', icon: CalendarDays },
    { label: 'Appointments', href: '/admin/appointments', icon: ClipboardList },
    { label: 'Live Queue', href: '/admin/queue', icon: Activity },
    { label: 'Prescriptions', href: '/admin/prescriptions', icon: FileText },
    { label: 'Billing', href: '/admin/billing', icon: CreditCard },
    { label: 'Analytics', href: '/admin/analytics', icon: Activity },
  ],
  doctor: [
    { label: 'Dashboard', href: '/doctor/dashboard', icon: LayoutDashboard },
    { label: 'My Schedule', href: '/doctor/schedule', icon: CalendarDays },
    { label: 'My Queue', href: '/doctor/queue', icon: Activity },
    { label: 'My Appointments', href: '/doctor/appointments', icon: ClipboardList },
    { label: 'Assigned Patients', href: '/doctor/patients', icon: Users },
    { label: 'Prescriptions', href: '/doctor/prescriptions', icon: FileText },
    { label: 'My Profile', href: '/doctor/profile', icon: UserRound },
  ],
  receptionist: [
    { label: 'Dashboard', href: '/receptionist/dashboard', icon: LayoutDashboard },
    { label: 'Appointments', href: '/receptionist/appointments', icon: ClipboardList },
    { label: 'Patients', href: '/receptionist/patients', icon: Users },
    { label: 'Live Queue', href: '/receptionist/queue', icon: Activity },
    { label: 'Billing', href: '/receptionist/billing', icon: CreditCard },
  ],
  patient: [
    { label: 'Dashboard', href: '/patient/dashboard', icon: LayoutDashboard },
    { label: 'Back to Home', href: '/', icon: House },
    { label: 'Book Appointment', href: '/patient/book-appointment', icon: CalendarPlus },
    { label: 'My Appointments', href: '/patient/appointments', icon: ClipboardList },
    { label: 'My Queue Status', href: '/patient/queue', icon: Activity },
    { label: 'My Prescriptions', href: '/patient/prescriptions', icon: FileText },
    { label: 'My Bills & Payments', href: '/patient/invoices', icon: CreditCard },
    { label: 'My Profile', href: '/patient/profile', icon: UserRound },
  ],
};

const titles: Record<CareFlowRole, string> = { admin: 'Administration', doctor: 'Doctor workspace', receptionist: 'Front desk', patient: 'Patient portal' };

export function PortalShell({ role, children, title = 'Dashboard' }: { role: CareFlowRole; children: React.ReactNode; title?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, signOut } = useAuth();
  const items = menus[role];

  async function handleSignOut() {
    await signOut();
    router.replace('/auth/login');
  }

  return (
    <>
      <div className="portal-layout">
        <aside className="sidebar">
          <Link href={`/${role}/dashboard`} className="brand"><span className="brand-mark"><HeartPulse size={22} /></span><span>CareFlow</span></Link>
          <div className="sidebar-caption">{titles[role]}</div>
          <nav className="sidebar-nav">
            {items.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || (item.href !== `/${role}/dashboard` && pathname.startsWith(item.href + '/'));
              return <Link key={item.href} href={item.href} className={`nav-item${active ? ' active' : ''}`}><Icon size={18} /><span>{item.label}</span></Link>;
            })}
          </nav>
          <div className="sidebar-bottom"><div className="user-mini"><span className="avatar">{user?.fullName?.slice(0, 1).toUpperCase() || 'U'}</span><span className="user-mini-text"><strong>{user?.fullName || 'CareFlow User'}</strong><small>{role}</small></span></div><button className="nav-item nav-button" onClick={handleSignOut}><LogOut size={18} /><span>Sign out</span></button></div>
        </aside>
        <main className="portal-main">
          <header className="topbar"><div><div className="breadcrumb">CareFlow / {titles[role]}</div><h1>{title}</h1></div><div className="topbar-right"><span className="timezone-pill">Asia/Dhaka</span><span className="avatar avatar-small">{user?.fullName?.slice(0, 1).toUpperCase() || 'U'}</span></div></header>
          <div className="portal-content">{children}</div>
        </main>
      </div>
      {role === 'patient' && <PatientAiPanel />}
    </>
  );
}
