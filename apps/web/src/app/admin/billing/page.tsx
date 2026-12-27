"use client";

import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { BillingWorkspace } from '@/components/billing-workspace';

export default function AdminBillingPage() {
  return (
    <RequireRole roles={['admin', 'receptionist']}>
      <PortalShell role="admin" title="Billing">
        <BillingWorkspace role="admin" />
      </PortalShell>
    </RequireRole>
  );
}
