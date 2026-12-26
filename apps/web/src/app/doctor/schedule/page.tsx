"use client";

import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { ScheduleManager } from '@/components/schedule-manager';

export default function DoctorSchedulePage() {
  return <RequireRole roles={['doctor']}><PortalShell role="doctor" title="My Schedule">
    <div className="section-heading" style={{ marginTop: 0 }}>
      <div>
        <h2>My Weekly Schedule</h2>
        <p>Manage the recurring working hours, slot duration and breaks for your own clinic sessions.</p>
      </div>
    </div>
    <ScheduleManager mode="own" />
  </PortalShell></RequireRole>;
}
