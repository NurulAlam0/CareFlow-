"use client";

import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { ScheduleManager } from '@/components/schedule-manager';

export default function AdminSchedulesPage() {
  return <RequireRole roles={['admin']}><PortalShell role="admin" title="Doctor Schedules">
    <div className="section-heading" style={{ marginTop: 0 }}>
      <div>
        <h2>Weekly Doctor Schedules</h2>
        <p>Set each doctor&apos;s recurring working days, hours, appointment slot duration and break periods.</p>
      </div>
    </div>
    <ScheduleManager mode="admin" />
  </PortalShell></RequireRole>;
}
