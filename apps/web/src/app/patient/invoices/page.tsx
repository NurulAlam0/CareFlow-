"use client";

import { useCallback, useEffect, useState } from 'react';
import { CreditCard } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type BillItem = { description: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number };
type Payment = { amountMinor: number; method: string; reference?: string; paidAt: string };

type Bill = {
  _id: string;
  invoiceNumber: string;
  items: BillItem[];
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  paidAmountMinor: number;
  status: string;
  payments: Payment[];
  currency: string;
  createdAt: string;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
};

function money(minor: number, currency = 'BDT') {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

function statusPill(status: string) {
  if (status === 'PAID') return 'status-pill';
  if (status === 'UNPAID') return 'status-pill inactive';
  return 'status-pill warning';
}

export default function PatientInvoicesPage() {
  const [items, setItems] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await apiRequest<{ items: Bill[] }>('/bills');
      setItems(r.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load invoices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <RequireRole roles={['patient']}>
      <PortalShell role="patient" title="Bills & Payments">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>My invoices</h2><p>Appointment booking is free — these bills cover services after your visit.</p></div>
        </div>
        <section className="panel">
          <div className="panel-header"><div><h2>Invoices</h2><p>{items.length} bills</p></div></div>
          <div className="panel-body">
            {loading && <div className="empty-state">Loading invoices…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && !error && items.length === 0 && (
              <div className="empty-state"><CreditCard size={25} style={{ marginBottom: 8 }} /><strong>No invoices yet</strong>Bills appear here after a consultation.</div>
            )}
            {!loading && !error && items.length > 0 && (
              <div style={{ display: 'grid', gap: 10 }}>
                {items.map((bill) => (
                  <div key={bill._id} className="panel" style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                      <div>
                        <strong>{bill.invoiceNumber}</strong>
                        <div className="cell-sub">Issued {new Date(bill.createdAt).toLocaleDateString()}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span className={statusPill(bill.status)}>{bill.status}</span>
                        <div className="cell-sub">
                          Total {money(bill.totalMinor, bill.currency)} · Paid {money(bill.paidAmountMinor, bill.currency)} · Balance {money(bill.totalMinor - bill.paidAmountMinor, bill.currency)}
                        </div>
                      </div>
                    </div>
                    <button type="button" className="text-link" style={{ marginTop: 8 }} onClick={() => setExpanded((current) => current === bill._id ? '' : bill._id)}>
                      {expanded === bill._id ? 'Hide details' : 'View details'}
                    </button>
                    {expanded === bill._id && (
                      <div style={{ marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                        <div className="table-wrap"><table>
                          <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
                          <tbody>{bill.items.map((line, index) => (
                            <tr key={index}><td>{line.description}</td><td>{line.quantity}</td><td>{money(line.unitPriceMinor, bill.currency)}</td><td>{money(line.lineTotalMinor, bill.currency)}</td></tr>
                          ))}</tbody>
                        </table></div>
                        <div style={{ display: 'grid', gap: 4, marginTop: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Subtotal</span><strong>{money(bill.subtotalMinor, bill.currency)}</strong></div>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Discount</span><strong>{money(bill.discountMinor, bill.currency)}</strong></div>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Total</span><strong>{money(bill.totalMinor, bill.currency)}</strong></div>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Paid</span><strong>{money(bill.paidAmountMinor, bill.currency)}</strong></div>
                        </div>
                        <h4 style={{ margin: '12px 0 6px' }}>Payment history</h4>
                        {bill.payments.length === 0 ? <div className="cell-sub">No payments recorded yet. Pay at the hospital counter.</div> : (
                          <div style={{ display: 'grid', gap: 6 }}>
                            {bill.payments.map((payment, index) => (
                              <div key={index} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                                <span>{money(payment.amountMinor, bill.currency)} · {payment.method.replace('_', ' ')}{payment.reference ? ` · ${payment.reference}` : ''}</span>
                                <span className="cell-sub" style={{ margin: 0 }}>{new Date(payment.paidAt).toLocaleString()}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
