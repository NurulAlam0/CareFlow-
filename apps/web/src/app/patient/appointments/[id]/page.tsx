import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { AppointmentDetailsWorkspace } from '@/components/appointment-details-workspace';

export default async function PatientAppointmentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={['patient']}>
      <PortalShell role="patient" title="Appointment details">
        <AppointmentDetailsWorkspace appointmentId={id} role="patient" />
      </PortalShell>
    </RequireRole>
  );
}