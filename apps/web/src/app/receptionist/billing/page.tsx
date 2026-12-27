"use client";

import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { BillingWorkspace } from '@/components/billing-workspace';

export default function ReceptionistBillingPage() {
  return (
    <RequireRole roles={['admin', 'receptionist']}>
      <PortalShell role="receptionist" title="Billing">
        <BillingWorkspace role="receptionist" />
      </PortalShell>
    </RequireRole>
  );
}
