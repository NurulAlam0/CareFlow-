"use client";

import { useCallback, useEffect, useState } from 'react';
import { CreditCard, Plus, RefreshCw } from 'lucide-react';
import { apiRequest, ApiError } from '@/lib/api';

type BillItem = { description: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number };
type Payment = { amountMinor: number; method: string; reference?: string; paidAt: string };

type Bill = {
  _id: string;
  appointmentId: string;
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

type ListResponse = { items: Bill[]; pagination: { page: number; limit: number; total: number; pages: number } };

type AppointmentOption = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
  doctor: { fullName: string | null } | null;
};

const METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'MOBILE_WALLET', 'OTHER'];

function money(minor: number, currency = 'BDT') {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

function toMinor(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100);
}

function statusPill(status: string) {
  if (status === 'PAID') return 'status-pill';
  if (status === 'UNPAID') return 'status-pill inactive';
  if (status === 'VOID') return 'status-pill inactive';
  return 'status-pill warning';
}

type LineForm = { description: string; quantity: string; unitPrice: string };

/**
 * Shared billing workspace for Admin and Receptionist: real bill list from
 * GET /api/v1/bills, bill creation after consultation (POST /api/v1/bills)
 * and manual payment recording (POST /api/v1/bills/:id/payment). All money is
 * entered in BDT and converted to minor units; totals are calculated by the
 * backend — this UI never computes the authoritative bill total.
 */
export function BillingWorkspace({ role }: { role: 'admin' | 'receptionist' }) {
  const [items, setItems] = useState<Bill[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [detail, setDetail] = useState<Bill | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [payBill, setPayBill] = useState<Bill | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<ListResponse>(`/bills?page=${page}&limit=20`);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Unable to load bills.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void load(); }, [load]);

  const outstanding = (bill: Bill) => Math.max(0, bill.totalMinor - bill.paidAmountMinor);

  return (
    <>
      <div className="section-heading" style={{ marginTop: 0 }}>
        <div><h2>Billing &amp; payments</h2><p>Bills are created after consultation; payments are recorded manually at the hospital.</p></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
          <button className="primary-button" onClick={() => { setCreateOpen(true); }}><Plus size={16} /> Create bill</button>
        </div>
      </div>
      {notice && <div className="form-success" role="status">{notice}</div>}
      <section className="panel">
        <div className="panel-header"><div><h2>Invoices</h2><p>{pagination.total} bills · appointment booking itself is always free</p></div></div>
        {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
        {loading ? <div className="empty-state">Loading bills…</div> : items.length === 0 ? (
          <div className="empty-state"><CreditCard size={25} style={{ marginBottom: 8 }} /><strong>No bills yet</strong>Create a bill after a consultation to record charges.</div>
        ) : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Invoice</th><th>Patient</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{items.map((bill) => (
                <tr key={bill._id}>
                  <td><span className="cell-title">{bill.invoiceNumber}</span><span className="cell-sub">{new Date(bill.createdAt).toLocaleDateString()}</span></td>
                  <td><span className="cell-title">{bill.patient?.fullName ?? 'Patient'}</span><span className="cell-sub">{bill.patient?.patientNumber ?? '—'}</span></td>
                  <td><span className="cell-title">{money(bill.totalMinor, bill.currency)}</span><span className="cell-sub">subtotal {money(bill.subtotalMinor, bill.currency)}{bill.discountMinor ? ` · discount ${money(bill.discountMinor, bill.currency)}` : ''}</span></td>
                  <td><span className="cell-sub">{money(bill.paidAmountMinor, bill.currency)}</span></td>
                  <td><span className="cell-sub">{money(outstanding(bill), bill.currency)}</span></td>
                  <td><span className={statusPill(bill.status)}>{bill.status}</span></td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => setDetail(bill)}>View</button>
                      {bill.status !== 'PAID' && bill.status !== 'VOID' && (
                        <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => setPayBill(bill)}>Record payment</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="toolbar" style={{ margin: 0 }}><div className="toolbar-left">
              <button className="secondary-button" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
              <span className="cell-sub">Page {pagination.page} of {pagination.pages || 1}</span>
              <button className="secondary-button" disabled={pagination.page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
            </div></div>
          </>
        )}
      </section>

      {detail && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setDetail(null); }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="bill-detail-title">
            <div className="modal-title">
              <button onClick={() => setDetail(null)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
              <h2 id="bill-detail-title">{detail.invoiceNumber}</h2>
              <p>{detail.patient?.fullName ?? 'Patient'} · {detail.patient?.patientNumber ?? ''}</p>
            </div>
            <div className="modal-content">
              <div className="table-wrap"><table>
                <thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
                <tbody>{detail.items.map((line, index) => (
                  <tr key={index}><td>{line.description}</td><td>{line.quantity}</td><td>{money(line.unitPriceMinor, detail.currency)}</td><td>{money(line.lineTotalMinor, detail.currency)}</td></tr>
                ))}</tbody>
              </table></div>
              <div style={{ display: 'grid', gap: 4, marginTop: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Subtotal</span><strong>{money(detail.subtotalMinor, detail.currency)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Discount</span><strong>{money(detail.discountMinor, detail.currency)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Total</span><strong>{money(detail.totalMinor, detail.currency)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Paid</span><strong>{money(detail.paidAmountMinor, detail.currency)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Balance</span><strong>{money(outstanding(detail), detail.currency)}</strong></div>
              </div>
              <h3 style={{ marginTop: 16, marginBottom: 6 }}>Payment history</h3>
              {detail.payments.length === 0 ? <div className="cell-sub">No payments recorded yet.</div> : (
                <div style={{ display: 'grid', gap: 6 }}>
                  {detail.payments.map((payment, index) => (
                    <div key={index} className="panel" style={{ padding: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <strong>{money(payment.amountMinor, detail.currency)} · {payment.method}</strong>
                        <span className="cell-sub">{new Date(payment.paidAt).toLocaleString()}</span>
                      </div>
                      {payment.reference && <div className="cell-sub">Ref: {payment.reference}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="secondary-button" onClick={() => setDetail(null)}>Close</button>
              {detail.status !== 'PAID' && detail.status !== 'VOID' && (
                <button type="button" className="primary-button" onClick={() => { setPayBill(detail); setDetail(null); }}>Record payment</button>
              )}
            </div>
          </section>
        </div>
      )}

      {createOpen && (
        <CreateBillModal
          onClose={() => setCreateOpen(false)}
          onCreated={async (invoice) => { setCreateOpen(false); setNotice(`Bill ${invoice} created.`); await load(); }}
        />
      )}

      {payBill && (
        <RecordPaymentModal
          bill={payBill}
          onClose={() => setPayBill(null)}
          onRecorded={async (message) => { setPayBill(null); setNotice(message); await load(); }}
        />
      )}
    </>
  );
}

function CreateBillModal({ onClose, onCreated }: { onClose: () => void; onCreated: (invoice: string) => Promise<void> }) {
  const [appointments, setAppointments] = useState<AppointmentOption[]>([]);
  const [appointmentId, setAppointmentId] = useState('');
  const [lines, setLines] = useState<LineForm[]>([{ description: '', quantity: '1', unitPrice: '' }]);
  const [discount, setDiscount] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiRequest<{ items: AppointmentOption[] }>('/appointments?limit=100');
        if (!cancelled) setAppointments(result.items.filter((a) => a.status !== 'CANCELLED'));
      } catch {
        if (!cancelled) setError('Unable to load appointments for billing.');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const updateLine = (index: number, patch: Partial<LineForm>) =>
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        appointmentId,
        items: lines
          .filter((line) => line.description.trim() && toMinor(line.unitPrice) > 0)
          .map((line) => ({
            description: line.description.trim(),
            quantity: Math.max(1, Math.round(Number(line.quantity) || 1)),
            unitPriceMinor: toMinor(line.unitPrice),
          })),
        discountMinor: toMinor(discount || '0'),
      };
      if (payload.items.length === 0) throw new ApiError('Add at least one line with a description and price.', 'VALIDATION_ERROR', 422);
      const result = await apiRequest<{ bill: Bill }>(`/appointments/${encodeURIComponent(appointmentId)}/bill`, { method: 'POST', body: JSON.stringify(payload) });
      await onCreated(result.bill.invoiceNumber);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Unable to create the bill.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="create-bill-title">
        <div className="modal-title">
          <button onClick={onClose} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
          <h2 id="create-bill-title">Create bill</h2>
          <p>Charges are billed after consultation; the backend calculates every total.</p>
        </div>
        <form onSubmit={submit}>
          <div className="modal-content">
            <div className="field">
              <label htmlFor="bill-appointment">Appointment</label>
              <select id="bill-appointment" value={appointmentId} onChange={(e) => setAppointmentId(e.target.value)} required>
                <option value="">{appointments.length ? 'Select an appointment…' : 'Loading appointments…'}</option>
                {appointments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.appointmentDate} · #{a.serialNumber} · {a.patient?.fullName ?? 'Patient'} · {a.doctor?.fullName ?? 'Doctor'} ({a.status})
                  </option>
                ))}
              </select>
            </div>
            <label style={{ display: 'block', marginTop: 10, fontSize: 13, fontWeight: 600 }}>Charge items</label>
            {lines.map((line, index) => (
              <div key={index} className="form-grid" style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10, marginBottom: 8 }}>
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Description</label>
                  <input value={line.description} onChange={(e) => updateLine(index, { description: e.target.value })} placeholder="e.g. Consultation fee" maxLength={200} required />
                </div>
                <div className="field">
                  <label>Quantity</label>
                  <input type="number" min={1} step={1} value={line.quantity} onChange={(e) => updateLine(index, { quantity: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Unit price (BDT)</label>
                  <input type="number" min={0} step="0.01" value={line.unitPrice} onChange={(e) => updateLine(index, { unitPrice: e.target.value })} placeholder="0.00" required />
                </div>
                <div className="field" style={{ alignItems: 'flex-end' }}>
                  <button type="button" className="secondary-button" onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))} disabled={lines.length === 1}>Remove</button>
                </div>
              </div>
            ))}
            <button type="button" className="secondary-button" onClick={() => setLines((prev) => [...prev, { description: '', quantity: '1', unitPrice: '' }])}>Add item</button>
            <div className="field" style={{ marginTop: 10, maxWidth: 220 }}>
              <label htmlFor="bill-discount">Discount (BDT)</label>
              <input id="bill-discount" type="number" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            </div>
            {error && <div className="form-error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
          </div>
          <div className="modal-footer">
            <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="primary-button" disabled={busy || !appointmentId}>{busy ? 'Creating…' : 'Create bill'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function RecordPaymentModal({ bill, onClose, onRecorded }: { bill: Bill; onClose: () => void; onRecorded: (message: string) => Promise<void> }) {
  const [amount, setAmount] = useState((Math.max(0, bill.totalMinor - bill.paidAmountMinor) / 100).toFixed(2));
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const amountMinor = toMinor(amount);
      if (amountMinor < 1) throw new ApiError('Enter an amount greater than zero.', 'VALIDATION_ERROR', 422);
      await apiRequest(`/bills/${bill._id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amountMinor, method, reference: reference.trim() || undefined }),
      });
      await onRecorded(`Payment of ${(amountMinor / 100).toFixed(2)} BDT recorded for ${bill.invoiceNumber}.`);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Unable to record the payment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="pay-bill-title">
        <div className="modal-title">
          <button onClick={onClose} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
          <h2 id="pay-bill-title">Record payment</h2>
          <p>{bill.invoiceNumber} · balance {money(bill.totalMinor - bill.paidAmountMinor, bill.currency)}</p>
        </div>
        <form onSubmit={submit}>
          <div className="modal-content">
            <div className="field">
              <label htmlFor="pay-amount">Amount (BDT)</label>
              <input id="pay-amount" type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="pay-method">Method</label>
              <select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value)}>
                {METHODS.map((option) => <option key={option} value={option}>{option.replace('_', ' ')}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="pay-reference">Reference (optional)</label>
              <input id="pay-reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={200} placeholder="Transaction or receipt reference" />
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
          </div>
          <div className="modal-footer">
            <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Recording…' : 'Record payment'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
