"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

export default function BillingPage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await apiRequest<{ items: any[] }>('/bills');
      setItems(r.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <RequireRole roles={['admin', 'receptionist']}>
      <PortalShell role="receptionist" title="Billing">
        <section className="panel">
          <div className="panel-header"><div><h2>Bills</h2></div></div>
          <div className="panel-body">
            {loading && <div className="empty-state">Loading…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && items.length === 0 && <div className="empty-state">No bills.</div>}
            {items.map((b) => (
              <div key={b._id} className="panel" style={{ padding: 12, marginBottom: 8 }}>
                <strong>{b.invoiceNumber}</strong> — {b.status} — Total: {b.totalMinor} minor — Paid: {b.paidAmountMinor}
              </div>
            ))}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
