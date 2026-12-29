"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import {
  Bot, MessageCircle, X, Loader2, RefreshCw, Send, Calendar, CreditCard, FileText, UserRound, Activity, Video, ChevronRight,
} from 'lucide-react';

type AiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestions?: Array<{ text: string; evidenceIds: string[] }>;
  toolData?: Record<string, any>;
  mode?: 'live' | 'fallback';
  createdAt: string;
};

type QuickSuggestion = {
  label: string;
  message: string;
  appointmentId?: string;
};

const PAGE_SUGGESTIONS: Record<string, QuickSuggestion[]> = {
  dashboard: [
    { label: 'Next appointment', message: 'When is my next appointment?' },
    { label: 'Outstanding balance', message: 'Do I have any unpaid bills?' },
    { label: 'Prescriptions', message: 'Do I have any finalized prescriptions?' },
  ],
  'book-appointment': [
    { label: 'Departments', message: 'Which departments are available?' },
    { label: 'Doctors', message: 'Which doctors are available in Cardiology?' },
    { label: 'Available slots', message: 'What appointment slots are open?' },
  ],
  appointments: [
    { label: 'My appointments', message: 'What are my upcoming appointments?' },
    { label: 'Appointment status', message: 'What is the status of my appointments?' },
  ],
  'appointment-detail': [
    { label: 'Appointment status', message: 'What is the status of this appointment?' },
    { label: 'Payment', message: 'Has this appointment been paid?' },
    { label: 'Prescription', message: 'Do I have a prescription for this appointment?' },
    { label: 'Follow-up', message: 'Are there follow-up recommendations?' },
    { label: 'Video consultation', message: 'Is a video consultation available?' },
  ],
  queue: [
    { label: 'Queue status', message: 'What is my queue position today?' },
    { label: 'Now serving', message: 'Who is now being served?' },
  ],
  prescriptions: [
    { label: 'My prescriptions', message: 'What are my finalized prescriptions?' },
    { label: 'Medications', message: 'What medications were prescribed?' },
  ],
  invoices: [
    { label: 'Unpaid bills', message: 'Which bills are unpaid?' },
    { label: 'Balance', message: 'What is my outstanding balance?' },
  ],
  profile: [
    { label: 'Profile', message: 'Can you help me with my profile?' },
  ],
};

const PAGE_QUICK_ACTIONS: Record<string, Array<{ label: string; href: string; icon: React.ElementType }>> = {
  dashboard: [
    { label: 'Book Appointment', href: '/patient/book-appointment', icon: Calendar },
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
    { label: 'Prescriptions', href: '/patient/prescriptions', icon: FileText },
    { label: 'Bills & Payments', href: '/patient/invoices', icon: CreditCard },
  ],
  'book-appointment': [
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
  ],
  appointments: [
    { label: 'Book Appointment', href: '/patient/book-appointment', icon: Calendar },
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
  ],
  'appointment-detail': [
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
  ],
  queue: [
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
  ],
  prescriptions: [
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
  ],
  invoices: [
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
  ],
  profile: [
    { label: 'Dashboard', href: '/patient/dashboard', icon: UserRound },
    { label: 'My Appointments', href: '/patient/appointments', icon: Activity },
  ],
};

function pageFromPathname(pathname: string): string {
  if (pathname === '/patient/dashboard') return 'dashboard';
  if (pathname === '/patient/book-appointment') return 'book-appointment';
  if (pathname === '/patient/appointments') return 'appointments';
  if (pathname.startsWith('/patient/appointments/')) return 'appointment-detail';
  if (pathname === '/patient/queue') return 'queue';
  if (pathname === '/patient/prescriptions') return 'prescriptions';
  if (pathname === '/patient/invoices') return 'invoices';
  if (pathname === '/patient/profile') return 'profile';
  return 'dashboard';
}

function appointmentIdFromPathname(pathname: string): string | undefined {
  const match = pathname.match(/\/patient\/appointments\/([^\/]+)$/);
  return match ? match[1] : undefined;
}

export function PatientAiPanel() {
  const { user } = useAuth();
  const pathname = usePathname();
  const page = pageFromPathname(pathname);
  const appointmentId = appointmentIdFromPathname(pathname);

  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const suggestions = PAGE_SUGGESTIONS[page] ?? [];
  const quickActions = PAGE_QUICK_ACTIONS[page] ?? [];

  const scrollToBottom = useCallback(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  const addMessage = useCallback((message: AiMessage) => {
    setMessages((prev) => [...prev, message]);
  }, []);

  const sendMessage = useCallback(async (message: string, apptId?: string) => {
    if (!message.trim()) return;
    const userMsg: AiMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: message,
      createdAt: new Date().toISOString(),
    };
    addMessage(userMsg);
    setInputValue('');
    setError(null);
    setLoading(true);

    try {
      const result = await apiRequest<{
        output: { summary: string; suggestions: Array<{ text: string; evidenceIds: string[] }> };
        evidence: any[];
        mode: 'live' | 'fallback';
        toolData: Record<string, any>;
        toolsCalled: string[];
      }>('/agents/patient-ai', {
        method: 'POST',
        body: JSON.stringify({ message, page, appointmentId: apptId }),
      });

      const assistantMsg: AiMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: result.output.summary,
        suggestions: result.output.suggestions,
        toolData: result.toolData,
        mode: result.mode,
        createdAt: new Date().toISOString(),
      };
      addMessage(assistantMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to get a response.';
      setError(msg);
      setLoading(false);
    } finally {
      if (!error) setLoading(false);
    }
  }, [page, appointmentId, addMessage, error, loading]);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim() || loading) return;
    await sendMessage(inputValue, appointmentId);
  }, [inputValue, loading, sendMessage, appointmentId]);

  const handleSuggestion = useCallback((s: QuickSuggestion) => {
    setInputValue(s.message);
    void sendMessage(s.message, s.appointmentId);
  }, [sendMessage]);

  const handleRetry = useCallback(() => {
    if (!error || loading) return;
    const lastUser = messages[messages.length - 1];
    if (lastUser?.role === 'user') {
      setRetrying(true);
      setError(null);
      setLoading(true);
      void sendMessage(lastUser.content, appointmentId).finally(() => setRetrying(false));
    }
  }, [error, loading, messages, sendMessage, appointmentId]);

  const handleClear = useCallback(() => {
    setMessages([]);
    setError(null);
    setInputValue('');
  }, []);

  if (!user) return null;

  return (
    <div className="patient-ai-wrapper">
      <button
        className="patient-ai-float"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? 'Close CareFlow AI assistant' : 'Open CareFlow AI assistant'}
      >
        <MessageCircle size={20} />
        <span className="patient-ai-label">CareFlow AI</span>
      </button>

      {open && (
        <div className="patient-ai-panel">
          <div className="patient-ai-header">
            <div>
              <Bot size={18} />
              <span>CareFlow AI Assistant</span>
            </div>
            <button className="patient-ai-close" onClick={() => setOpen(false)} aria-label="Close">
              <X size={18} />
            </button>
          </div>

          <div
            role="note"
            style={{ padding: '10px 14px', background: '#eef8f7', color: '#315b58', fontSize: 11, lineHeight: 1.5, borderBottom: '1px solid var(--border)' }}
          >
            <strong>Privacy:</strong> Your messages and private health records stay in CareFlow. Raw messages, symptoms, medical history, prescriptions, uploaded-report contents, personal details, and appointment IDs are never sent to an external AI provider. External AI, when enabled, receives only fixed instructions, approved intent/page labels, and limited public directory or availability facts.
          </div>

          <div className="patient-ai-suggestions">
            <span className="patient-ai-sugg-title">Suggested questions</span>
            <div className="patient-ai-sugg-list">
              {suggestions.map((s, i) => (
                <button
                  key={i}
                  className="patient-ai-sugg-chip"
                  onClick={() => handleSuggestion(s)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="patient-ai-messages" ref={scrollRef}>
            {messages.length === 0 && (
              <div className="patient-ai-empty">
                <MessageCircle size={24} />
                <p>Ask me about your appointments, prescriptions, bills, or queue status.</p>
              </div>
            )}
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`patient-ai-msg ${msg.role === 'user' ? 'patient-ai-msg-user' : 'patient-ai-msg-assistant'}`}
              >
                {msg.role === 'user' ? (
                  <div className="patient-ai-msg-bubble">{msg.content}</div>
                ) : (
                  <>
                    <div className="patient-ai-msg-bubble">{msg.content}</div>
                    {msg.mode === 'fallback' && (
                      <span className="patient-ai-mode-badge">AI offline — verified records only</span>
                    )}
                    {msg.suggestions && msg.suggestions.length > 0 && (
                      <div className="patient-ai-suggestions-inline">
                        {msg.suggestions.map((s, i) => (
                          <button
                            key={i}
                            className="patient-ai-sugg-chip"
                            onClick={() => {
                              setInputValue(s.text);
                              void sendMessage(s.text, appointmentId);
                            }}
                          >
                            {s.text}
                          </button>
                        ))}
                      </div>
                    )}
                    {msg.toolData && (
                      <div className="patient-ai-tooldata">
                        {msg.toolData.appointments && msg.toolData.appointments.items && msg.toolData.appointments.items.length > 0 && (
                          <div className="patient-ai-section">
                            <span className="patient-ai-section-title">Your appointments</span>
                            <div className="patient-ai-list">
                              {msg.toolData.appointments.items.map((a: any) => (
                                <div key={a.id} className="patient-ai-item">
                                  <div className="patient-ai-item-title">#{a.serialNumber} — {a.status}</div>
                                  <div className="patient-ai-item-sub">{a.appointmentDate} {a.startsAt ? timeLabel(a.startsAt) : '—'}</div>
                                  <div className="patient-ai-item-sub">{a.doctor?.fullName ?? 'Doctor'} · {a.department?.name ?? '—'}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {msg.toolData.prescriptions && msg.toolData.prescriptions.items && msg.toolData.prescriptions.items.length > 0 && (
                          <div className="patient-ai-section">
                            <span className="patient-ai-section-title">Finalized prescriptions</span>
                            <div className="patient-ai-list">
                              {msg.toolData.prescriptions.items.map((p: any) => (
                                <div key={p.id} className="patient-ai-item">
                                  <div className="patient-ai-item-title">Prescription</div>
                                  <div className="patient-ai-item-sub">{p.status} · {p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '—'}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {msg.toolData.payments && msg.toolData.payments.length > 0 && (
                          <div className="patient-ai-section">
                            <span className="patient-ai-section-title">Payments</span>
                            <div className="patient-ai-list">
                              {msg.toolData.payments.map((p: any) => (
                                <div key={p.id} className="patient-ai-item">
                                  <div className="patient-ai-item-title">Payment — {p.status}</div>
                                  <div className="patient-ai-item-sub">${(p.amountMinor / 100).toFixed(2)} {p.currency}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
            {loading && (
              <div className="patient-ai-msg patient-ai-msg-assistant">
                <div className="patient-ai-msg-bubble patient-ai-typing">
                  <Loader2 size={16} className="patient-ai-loader" /> CareFlow AI is thinking…
                </div>
              </div>
            )}
            {error && !loading && (
              <div className="patient-ai-msg patient-ai-msg-assistant">
                <div className="patient-ai-msg-bubble patient-ai-error">
                  {error}
                  <button className="patient-ai-retry" onClick={handleRetry} disabled={retrying}>
                    <RefreshCw size={14} /> {retrying ? 'Retrying…' : 'Retry'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="patient-ai-quick-actions">
            <span className="patient-ai-sugg-title">Quick actions</span>
            <div className="patient-ai-sugg-list">
              {quickActions.map((a, i) => (
                <Link key={i} href={a.href} className="patient-ai-quick-link">
                  <a.icon size={14} />
                  {a.label}
                </Link>
              ))}
            </div>
          </div>

          <form className="patient-ai-form" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              className="patient-ai-input"
              placeholder="Type your question…"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              disabled={loading}
            />
            <button type="submit" className="patient-ai-send" disabled={loading || !inputValue.trim()} aria-label="Send">
              <Send size={16} />
            </button>
          </form>

          <button className="patient-ai-clear" onClick={handleClear} aria-label="Clear conversation">
            Clear
          </button>
        </div>
      )}
    </div>
  );
}

function timeLabel(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toISOString().slice(11, 16);
}
