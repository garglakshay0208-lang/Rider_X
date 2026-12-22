import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCheck,
  CreditCard,
  MessageSquareWarning,
  PlusCircle,
  ShieldCheck,
  User as UserIcon,
  Wallet,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { useAuth } from '../context/AuthContext';
import { isValidIndianPhone } from '../lib/validation';
import { AppNotification, ComplaintItem, PassengerProfile, WalletTransaction } from '../types';

export const WalletPage: React.FC = () => {
  const { user, refreshMe } = useAuth();
  const [tab, setTab] = useState<'wallet' | 'profile' | 'notifications' | 'complaints'>('wallet');

  const [balance, setBalance] = useState<number>(user?.wallet_balance ?? 0);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [topupAmount, setTopupAmount] = useState<string>('500');
  const [profile, setProfile] = useState<PassengerProfile>({
    full_name: user?.full_name || '',
    email: user?.email || '',
    phone: user?.phone || '',
    role: user?.role || 'passenger',
    default_payment_method: 'upi',
    home_address: '',
    emergency_contact: '',
  });
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [compCategory, setCompCategory] = useState<string>('fare_dispute');
  const [compDesc, setCompDesc] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [wRes, pRes, nRes, cRes] = await Promise.allSettled([
        api.get('/passenger/wallet'),
        api.get('/passenger/profile'),
        api.get('/passenger/notifications'),
        api.get('/passenger/complaints'),
      ]);
      if (wRes.status === 'fulfilled') {
        setBalance(wRes.value.data.balance ?? user?.wallet_balance ?? 0);
        setTransactions(wRes.value.data.transactions || []);
      }
      if (pRes.status === 'fulfilled' && pRes.value.data.profile) {
        setProfile(pRes.value.data.profile);
      }
      if (nRes.status === 'fulfilled') {
        setNotifications(nRes.value.data.notifications || []);
      }
      if (cRes.status === 'fulfilled') {
        setComplaints(cRes.value.data.complaints || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(topupAmount);
    if (!Number.isFinite(amt) || amt < 1 || amt > 50000) {
      setFeedback({ type: 'err', text: 'Enter a valid amount between ₹1 and ₹50,000.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post('/passenger/wallet/topup', { amount: amt });
      setBalance(res.data.balance);
      setFeedback({ type: 'ok', text: `Added ${formatINR(amt)} to your Rider X Wallet (Demo Ledger).` });
      await Promise.all([loadAll(), refreshMe()]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Wallet top-up failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile.full_name.trim()) {
      setFeedback({ type: 'err', text: 'Full name cannot be empty.' });
      return;
    }
    if (profile.emergency_contact.trim() && !isValidIndianPhone(profile.emergency_contact)) {
      setFeedback({ type: 'err', text: 'Enter a valid 10-digit Indian phone number for emergency contact.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await api.put('/passenger/profile', {
        full_name: profile.full_name,
        home_address: profile.home_address,
        emergency_contact: profile.emergency_contact,
        default_payment_method: profile.default_payment_method,
      });
      await refreshMe();
      setFeedback({ type: 'ok', text: 'Profile & safety preferences saved.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Failed updating profile.' });
    } finally {
      setBusy(false);
    }
  };

  const handleMarkNotificationsRead = async () => {
    setBusy(true);
    try {
      await api.post('/passenger/notifications/read', {});
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (compDesc.trim().length < 10) {
      setFeedback({ type: 'err', text: 'Please provide at least 10 characters describing the issue.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await api.post('/passenger/complaints', {
        category: compCategory,
        description: compDesc.trim(),
      });
      setCompDesc('');
      setFeedback({ type: 'ok', text: 'Support ticket submitted. An Admin reviewer will respond.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not submit ticket.' });
    } finally {
      setBusy(false);
    }
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider px-3 py-1 rounded-full bg-amber-500/15 text-amber-700 border border-amber-500/30">
            <Wallet className="w-3.5 h-3.5" /> Account Hub
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mt-2">
            Wallet, Profile & Support
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage wallet ledger funds, saved commute settings, trip alerts, and support tickets.
          </p>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 px-5 py-3 flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-amber-400/20 text-amber-700 flex items-center justify-center">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">Available Wallet</p>
            <p className="text-2xl font-extrabold text-slate-900">{formatINR(balance)}</p>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'wallet', label: 'Wallet & Ledger', icon: Wallet },
          { id: 'profile', label: 'Profile & Settings', icon: UserIcon },
          { id: 'notifications', label: `Notifications (${unreadCount})`, icon: Bell },
          { id: 'complaints', label: 'Support & Complaints', icon: MessageSquareWarning },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id as typeof tab);
                setFeedback(null);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition ${
                active
                  ? 'bg-yellow-400 text-slate-950 shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-sm font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="glass-card p-10 text-center text-sm text-slate-600">Loading account data...</div>
      ) : (
        <>
          {tab === 'wallet' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="glass-card p-6 space-y-4">
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <PlusCircle className="w-5 h-5 text-amber-600" /> Instant Top-Up
                </h2>
                <p className="text-xs text-slate-500">
                  Demo Ledger Mode: Adds sandbox INR balance for instant pre-ride wallet settlements & automated cancellation refunds.
                </p>
                <form onSubmit={handleTopup} className="space-y-3">
                  <div className="flex gap-2">
                    {['250', '500', '1000', '2000'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTopupAmount(preset)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                          topupAmount === preset
                            ? 'bg-yellow-400 text-slate-950 border-yellow-500'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        ₹{preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={50000}
                    value={topupAmount}
                    onChange={(e) => setTopupAmount(e.target.value)}
                    className="input-field"
                    placeholder="Enter amount (₹)"
                  />
                  <button type="submit" disabled={busy} className="btn-primary w-full justify-center">
                    {busy ? 'Processing...' : `Add ${formatINR(Number(topupAmount || 0))} to Wallet`}
                  </button>
                </form>
              </div>

              <div className="lg:col-span-2 glass-card p-6">
                <h2 className="text-lg font-bold text-slate-900 mb-4">Transaction Ledger</h2>
                {transactions.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">No wallet transactions recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-slate-600 text-xs uppercase">
                        <tr>
                          <th className="py-2.5 pr-3">Type</th>
                          <th className="py-2.5 pr-3">Description</th>
                          <th className="py-2.5 pr-3">Amount</th>
                          <th className="py-2.5 pr-3">Balance After</th>
                          <th className="py-2.5">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-2.5 pr-3 font-semibold uppercase text-xs">{tx.tx_type}</td>
                            <td className="py-2.5 pr-3 text-slate-700">{tx.description}</td>
                            <td
                              className={`py-2.5 pr-3 font-bold ${
                                tx.tx_type === 'debit' ? 'text-rose-600' : 'text-emerald-600'
                              }`}
                            >
                              {tx.tx_type === 'debit' ? '-' : '+'}
                              {formatINR(tx.amount)}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-700">{formatINR(tx.balance_after)}</td>
                            <td className="py-2.5 text-xs text-slate-500">{formatDateTime(tx.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="glass-card p-6 max-w-2xl space-y-4">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-lg">
                <ShieldCheck className="w-5 h-5 text-emerald-600" /> Passenger Profile & Safety Preferences
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                  <input
                    className="input-field"
                    value={profile.full_name}
                    onChange={(e) => setProfile({ ...profile, full_name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Email (Account ID)</label>
                  <input className="input-field opacity-70" value={profile.email} disabled />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Phone</label>
                  <input className="input-field opacity-70" value={profile.phone} disabled />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Default Payment Method</label>
                  <select
                    className="input-field"
                    value={profile.default_payment_method}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        default_payment_method: e.target.value as 'upi' | 'cash' | 'wallet',
                      })
                    }
                  >
                    <option value="upi">UPI Express</option>
                    <option value="wallet">Rider X Wallet</option>
                    <option value="cash">Cash</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Home Address</label>
                <input
                  className="input-field"
                  value={profile.home_address}
                  onChange={(e) => setProfile({ ...profile, home_address: e.target.value })}
                  placeholder="Sector 18, Noida, UP"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Emergency SOS Contact Phone</label>
                <input
                  className="input-field"
                  value={profile.emergency_contact}
                  onChange={(e) => setProfile({ ...profile, emergency_contact: e.target.value })}
                  placeholder="10-digit emergency phone"
                />
              </div>
              <button type="submit" disabled={busy} className="btn-primary">
                {busy ? 'Saving...' : 'Save Preferences'}
              </button>
            </form>
          )}

          {tab === 'notifications' && (
            <div className="glass-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-900">Booking & Account Notifications</h2>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleMarkNotificationsRead}
                    className="btn-secondary text-xs inline-flex items-center gap-1.5"
                  >
                    <CheckCheck className="w-4 h-4" /> Mark All Read
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">No notifications yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-4 rounded-xl border ${
                        n.is_read
                          ? 'bg-white border-slate-200'
                          : 'bg-amber-500/10 border-amber-400/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-slate-900">{n.title}</span>
                        <span className="text-xs text-slate-500">{formatDateTime(n.created_at)}</span>
                      </div>
                      <p className="text-sm text-slate-700 mt-1">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'complaints' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleSubmitComplaint} className="glass-card p-6 space-y-4">
                <h2 className="text-lg font-bold text-slate-900">File a Support / Safety Issue</h2>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Issue Category</label>
                  <select
                    className="input-field"
                    value={compCategory}
                    onChange={(e) => setCompCategory(e.target.value)}
                  >
                    <option value="fare_dispute">Fare Calculation Dispute</option>
                    <option value="driver_conduct">Driver Conduct</option>
                    <option value="route_issue">Route Deviation / Navigation</option>
                    <option value="safety">Safety & Emergency</option>
                    <option value="app_bug">Platform / Payment Issue</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Detailed Description</label>
                  <textarea
                    rows={4}
                    className="input-field"
                    value={compDesc}
                    onChange={(e) => setCompDesc(e.target.value)}
                    placeholder="Describe your issue clearly..."
                    required
                  />
                </div>
                <button type="submit" disabled={busy} className="btn-primary">
                  {busy ? 'Submitting...' : 'Submit Ticket'}
                </button>
              </form>

              <div className="glass-card p-6 space-y-3">
                <h2 className="text-lg font-bold text-slate-900">Your Support Tickets</h2>
                {complaints.length === 0 ? (
                  <p className="text-sm text-slate-500 py-8 text-center">No open complaints.</p>
                ) : (
                  <div className="space-y-3">
                    {complaints.map((c) => (
                      <div key={c.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase text-amber-700">{c.category}</span>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            {c.status}
                          </span>
                        </div>
                        <p className="text-sm text-slate-800">{c.description}</p>
                        {c.resolution_notes && (
                          <p className="text-xs text-emerald-700 bg-emerald-500/10 p-2 rounded-lg">
                            Admin Resolution: {c.resolution_notes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
