import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

interface SupportTicket {
  id: number;
  subject: string;
  category: string;
  message: string;
  status: string;
  created_at: string;
}

export const ContactPage: React.FC = () => {
  const { user } = useAuth();
  const [name, setName] = useState(user?.full_name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [category, setCategory] = useState('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      setName(user.full_name);
      setEmail(user.email);
      api
        .get('/contact')
        .then((res) => setTickets(res.data.tickets || []))
        .catch(() => {});
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    setErrMsg('');
    if (!user) {
      setErrMsg('No guest data is stored in the database. Sign in with your details first to save a ticket.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post('/contact', { name, email, category, subject, message });
      setTickets((prev) => [res.data.ticket, ...prev]);
      setSubject('');
      setMessage('');
      setStatusMsg('Support ticket saved to your account.');
    } catch (err: any) {
      setErrMsg(err?.response?.data?.error || 'Could not submit ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-8">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold">Contact & support</h1>
          <p className="text-sm opacity-75 mt-1">
            Reach our rider support desk, captain onboarding team, or raise an account-linked ticket.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 space-y-4">
            <div className="glass-card rounded-lg p-5">
              <div className="font-semibold text-sm">24/7 Rider & Safety Helpline</div>
              <div className="font-mono text-base rx-accent-text mt-1">+91 1800-120-7433</div>
              <div className="text-xs opacity-65 mt-0.5">Toll-free across India</div>
            </div>

            <div className="glass-card rounded-lg p-5">
              <div className="font-semibold text-sm">Support & Fleet Partnerships</div>
              <div className="text-sm opacity-85 mt-1">support@riderx.ai · captains@riderx.ai</div>
            </div>

            <div className="glass-card rounded-lg p-5">
              <div className="font-semibold text-sm">Command HQ</div>
              <div className="text-xs opacity-75 mt-1 leading-relaxed">
                Tower B, Connaught Place Innovation Hub, New Delhi – 110001
              </div>
            </div>

            {!user && (
              <div className="glass-card rounded-lg p-5 space-y-3">
                <div className="text-sm font-bold">Sign in to save support tickets</div>
                <p className="text-xs opacity-75 leading-relaxed">
                  Rider X keeps PostgreSQL free of anonymous guest entries. Log in or create an account to submit and track tickets.
                </p>
                <Link to="/auth" className="rx-btn-primary inline-block rounded-md px-4 py-2 text-xs">
                  Login or Register
                </Link>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 space-y-6">
            <div className="glass-card rounded-lg p-6">
              <h2 className="text-lg font-bold mb-4">Submit a support ticket</h2>

              {statusMsg && (
                <div className="mb-4 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-medium text-emerald-300">
                  {statusMsg}
                </div>
              )}
              {errMsg && (
                <div className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/15 px-4 py-3 text-xs font-medium text-amber-300">
                  {errMsg}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Full Name"
                    className="rounded-md border bg-slate-950/70 px-3.5 py-2.5 text-sm text-white"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email Address"
                    className="rounded-md border bg-slate-950/70 px-3.5 py-2.5 text-sm text-white"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="rounded-md border bg-slate-950/70 px-3.5 py-2.5 text-sm text-white"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  >
                    <option value="general">General Ride Support</option>
                    <option value="safety">Safety Escalation</option>
                    <option value="billing">Payment / UPI / Refund</option>
                    <option value="captain">Captain Onboarding</option>
                  </select>
                  <input
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    className="rounded-md border bg-slate-950/70 px-3.5 py-2.5 text-sm text-white"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                </div>

                <textarea
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe your issue or request..."
                  className="w-full rounded-md border bg-slate-950/70 px-3.5 py-2.5 text-sm text-white"
                  style={{ borderColor: 'var(--rx-border-subtle)' }}
                />

                <button
                  type="submit"
                  disabled={submitting}
                  className="rx-btn-primary rounded-md px-5 py-2.5 text-xs"
                >
                  {submitting ? 'Saving...' : user ? 'Save Ticket' : 'Sign In Required'}
                </button>
              </form>
            </div>

            {user && tickets.length > 0 && (
              <div className="glass-card rounded-lg p-5 space-y-3">
                <div className="text-sm font-bold">Your Saved Tickets</div>
                {tickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-md border p-3 text-xs space-y-1"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  >
                    <div className="flex justify-between font-semibold">
                      <span>{t.subject}</span>
                      <span className="rx-accent-text">{t.status}</span>
                    </div>
                    <div className="opacity-75">{t.message}</div>
                    <div className="text-[11px] opacity-55">{formatDateTime(t.created_at)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
