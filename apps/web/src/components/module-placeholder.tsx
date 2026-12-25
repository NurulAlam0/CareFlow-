import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import type { CareFlowRole } from '@/providers/auth-provider';

export function ModulePlaceholder({ role, title, description }: { role: CareFlowRole; title: string; description: string }) {
  return <RequireRole roles={[role]}><PortalShell role={role} title={title}>
    <section className="welcome-panel"><div><span className="eyebrow">CAREFLOW MODULE</span><h2>{title}</h2><p>{description}</p></div></section>
    <section className="panel" style={{ marginTop: 24 }}><div className="panel-body"><span className="status-pill warning">Implementation pending</span><h3 style={{ color: 'var(--navy)', marginBottom: 6 }}>This module is planned, not functional yet.</h3><p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.7, margin: 0 }}>The navigation route is reserved so the role portal structure is consistent. This feature will be connected to its API and data model in the matching development milestone.</p></div></section>
  </PortalShell></RequireRole>;
}
