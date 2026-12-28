import React, { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  CheckCheck,
  Clock,
  CreditCard,
  Gift,
  MessageSquareWarning,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  User as UserIcon,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { useAuth } from '../context/AuthContext';
import { isValidIndianPhone } from '../lib/validation';
import {
  AppNotification,
  ComplaintItem,
  PassengerProfile,
  WalletDashboardData,
  WalletRechargeOrder,
  WalletTransaction,
} from '../types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: Record<string, any>) => void) => void;
    };
  }
}

const PRESET_AMOUNTS = [100, 500, 1000, 2000];

const CATEGORY_LABELS: Record<string, string> = {
  recharge: 'Wallet Recharge',
  topup: 'Wallet Recharge',
  ride_payment: 'Ride Payment',
  refund: 'Refund Credit',
  promo_credit: 'Promo Credit',
  promo_expiry: 'Promo Expiry',
  admin_adjustment: 'Admin Adjustment',
  credit: 'Credit',
  debit: 'Debit',
};

const FILTER_TYPES = [
  { id: 'all', label: 'All' },
  { id: 'credit', label: 'Credits' },
  { id: 'debit', label: 'Debits' },
  { id: 'recharge', label: 'Recharges' },
  { id: 'ride_payment', label: 'Ride Payments' },
  { id: 'refund', label: 'Refunds' },
] as const;

export const WalletPage: React.FC = () => {
  const { user, refreshMe } = useAuth();
  const [tab, setTab] = useState<'wallet' | 'profile' | 'notifications' | 'complaints'>('wallet');

  const [walletData, setWalletData] = useState<WalletDashboardData>({
    balance: user?.wallet_balance ?? 0,
    promo_balance: 0,
    currency: 'INR',
    summary: {
      total_added: 0,
      total_added_paise: 0,
      total_spent: 0,
      total_spent_paise: 0,
      total_refunded: 0,
      total_refunded_paise: 0,
      pending_recharges_count: 0,
    },
    gateway: {
      provider: 'razorpay',
      mode: 'disabled',
      configured: false,
      checkout_key_id: '',
      webhook_enabled: false,
      presets_inr: PRESET_AMOUNTS,
    },
    transactions: [],
    recharges: [],
  });

  const [topupAmount, setTopupAmount] = useState<string>('500');
  const [txTypeFilter, setTxTypeFilter] = useState<string>('all');
  const [txStatusFilter, setTxStatusFilter] = useState<string>('all');
  const [selectedTx, setSelectedTx] = useState<WalletTransaction | null>(null);
  const [activeOrder, setActiveOrder] = useState<WalletRechargeOrder | null>(null);
  const [verifyPaymentId, setVerifyPaymentId] = useState('');
  const [verifySignature, setVerifySignature] = useState('');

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
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'pending' | 'err'; text: string } | null>(null);

  const loadWallet = async (typeF = txTypeFilter, statusF = txStatusFilter) => {
    const res = await api.get<WalletDashboardData>('/passenger/wallet', {
      params: { type: typeF, status: statusF, limit: 80 },
    });
    setWalletData(res.data);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [wRes, pRes, nRes, cRes] = await Promise.allSettled([
        api.get<WalletDashboardData>('/passenger/wallet', {
          params: { type: txTypeFilter, status: txStatusFilter, limit: 80 },
        }),
        api.get('/passenger/profile'),
        api.get('/passenger/notifications'),
        api.get('/passenger/complaints'),
      ]);
      if (wRes.status === 'fulfilled') {
        setWalletData(wRes.value.data);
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

  useEffect(() => {
    if (!loading) {
      loadWallet(txTypeFilter, txStatusFilter).catch(() => {});
    }
  }, [txTypeFilter, txStatusFilter]);

  const handleInitiateRecharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(topupAmount);
    if (!Number.isFinite(amt) || amt < 1 || amt > 50000) {
      setFeedback({ type: 'err', text: 'Enter a valid recharge amount between ₹1 and ₹50,000.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const idemKey = `rx-rec-${user?.id || 0}-${Math.round(amt * 100)}-${Math.floor(Date.now() / 5000)}`;
      const res = await api.post(
        '/passenger/wallet/recharges',
        { amount: amt },
        { headers: { 'Idempotency-Key': idemKey } }
      );

      const orderId: string = res.data.order_id;
      const keyId: string = res.data.key_id || '';

      const orderSummary: WalletRechargeOrder = {
        id: res.data.recharge_id,
        gateway_order_id: orderId,
        gateway_payment_id: '',
        amount: amt,
        amount_paise: res.data.amount_paise || Math.round(amt * 100),
        currency: 'INR',
        provider: res.data.provider || 'razorpay',
        status: 'pending',
        failure_reason: '',
        expires_at: res.data.expires_at || '',
        verified_at: '',
        created_at: new Date().toISOString(),
      };
      setActiveOrder(orderSummary);
      setVerifyPaymentId('');
      setVerifySignature('');

      // If Razorpay Checkout script + public key are present, open official gateway modal
      if (window.Razorpay && keyId && orderId.startsWith('order_')) {
        const rzp = new window.Razorpay({
          key: keyId,
          amount: orderSummary.amount_paise,
          currency: 'INR',
          name: 'Rider X Smart Mobility',
          description: `Wallet Recharge (${orderId})`,
          order_id: orderId,
          handler: async (resp: Record<string, string>) => {
            try {
              const vRes = await api.post('/passenger/wallet/recharges/verify', {
                order_id: resp.razorpay_order_id || orderId,
                payment_id: resp.razorpay_payment_id,
                signature: resp.razorpay_signature,
              });
              setActiveOrder(null);
              setFeedback({
                type: 'ok',
                text: `Payment verified (${resp.razorpay_payment_id}). New balance: ${formatINR(vRes.data.balance)}.`,
              });
              await Promise.all([loadWallet(), refreshMe()]);
            } catch (vErr: any) {
              setFeedback({
                type: 'err',
                text: vErr?.response?.data?.error || 'Signature verification rejected.',
              });
              await loadWallet();
            }
          },
          modal: {
            ondismiss: async () => {
              await api
                .post('/passenger/wallet/recharges/verify', {
                  order_id: orderId,
                  outcome: 'cancelled',
                  failure_reason: 'Checkout dismissed by passenger',
                })
                .catch(() => {});
              setActiveOrder(null);
              setFeedback({ type: 'err', text: 'Recharge cancelled before completion. Wallet was not credited.' });
              await loadWallet();
            },
          },
        });
        rzp.on('payment.failed', async (failResp: Record<string, any>) => {
          await api
            .post('/passenger/wallet/recharges/verify', {
              order_id: orderId,
              outcome: 'failed',
              failure_reason: failResp?.error?.description || 'Gateway declined payment',
            })
            .catch(() => {});
          setFeedback({
            type: 'err',
            text: `Payment failed: ${failResp?.error?.description || 'Gateway declined transaction'}.`,
          });
          await loadWallet();
        });
        rzp.open();
      } else {
        setFeedback({
          type: 'pending',
          text: `Order ${orderId} created (${res.data.mode} mode). Submit signed gateway verification or webhook before wallet balance is credited.`,
        });
        await loadWallet();
      }
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err?.response?.data?.error || 'Could not initiate recharge order.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOrderOutcome = async (
    orderId: string,
    outcome: 'verify' | 'failed' | 'cancelled'
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const payload =
        outcome === 'verify'
          ? {
              order_id: orderId,
              outcome: 'verify',
              payment_id: verifyPaymentId.trim(),
              signature: verifySignature.trim(),
            }
          : {
              order_id: orderId,
              outcome,
              failure_reason:
                outcome === 'cancelled' ? 'Cancelled by passenger' : 'Marked failed during checkout',
            };
      const res = await api.post('/passenger/wallet/recharges/verify', payload);
      if (res.data.status === 'paid') {
        setFeedback({
          type: 'ok',
          text: res.data.already_processed
            ? `Order ${orderId} already settled cleanly (no duplicate credit).`
            : `Order ${orderId} verified & credited. Balance: ${formatINR(res.data.balance)}.`,
        });
        setActiveOrder(null);
      } else {
        setFeedback({
          type: 'err',
          text: `Order ${orderId} marked ${res.data.status}. No funds added.`,
        });
        setActiveOrder(null);
      }
      await Promise.all([loadWallet(), refreshMe()]);
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err?.response?.data?.error || 'Order verification rejected.',
      });
      await loadWallet();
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
  const summary = walletData.summary;
  const gw = walletData.gateway;

  return (
    <div className="rx-adaptive max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">Wallet, Profile &amp; Support</h1>
          <p className="text-sm text-slate-400 mt-1">
            Audited integer-paise wallet ledger, verified recharges, ride checkout, and support tickets.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="glass-card rounded-lg px-5 py-3">
            <p className="text-xs text-slate-400 font-semibold">Cash Balance</p>
            <p className="font-mono text-2xl font-extrabold text-white">{formatINR(walletData.balance)}</p>
          </div>
          {(walletData.promo_balance ?? 0) > 0 && (
            <div className="glass-card rounded-lg px-4 py-3 border border-amber-500/30">
              <p className="text-xs text-amber-300 font-semibold flex items-center gap-1">
                <Gift className="w-3.5 h-3.5" /> Promo Credits
              </p>
              <p className="font-mono text-xl font-extrabold text-amber-200">
                {formatINR(walletData.promo_balance || 0)}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-3" style={{ borderColor: 'var(--rx-border-subtle)' }}>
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
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold transition-colors ${
                active
                  ? 'rx-btn-primary'
                  : 'border border-slate-700/60 bg-slate-900/40 text-slate-300 hover:text-white'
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
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : feedback.type === 'pending'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="glass-card rounded-xl p-10 text-center text-sm text-slate-400">
          Loading wallet ledger &amp; account records...
        </div>
      ) : (
        <>
          {tab === 'wallet' && (
            <div className="space-y-6">
              {/* Wallet Summary KPIs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-card rounded-xl p-4">
                  <div className="text-xs text-slate-400 flex items-center justify-between">
                    Available Cash <Wallet className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-extrabold text-white">
                    {formatINR(walletData.balance)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Stored in paise ({walletData.balance_paise ?? Math.round(walletData.balance * 100)} p)
                  </div>
                </div>

                <div className="glass-card rounded-xl p-4">
                  <div className="text-xs text-slate-400 flex items-center justify-between">
                    Total Money Added <ArrowDownLeft className="w-4 h-4 text-cyan-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-extrabold text-cyan-300">
                    {formatINR(summary?.total_added ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    {summary?.pending_recharges_count ?? 0} pending order(s)
                  </div>
                </div>

                <div className="glass-card rounded-xl p-4">
                  <div className="text-xs text-slate-400 flex items-center justify-between">
                    Total Ride Spend <ArrowUpRight className="w-4 h-4 text-rose-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-extrabold text-white">
                    {formatINR(summary?.total_spent ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">Completed ride checkouts</div>
                </div>

                <div className="glass-card rounded-xl p-4">
                  <div className="text-xs text-slate-400 flex items-center justify-between">
                    Total Refunds Credited <RotateCcw className="w-4 h-4 text-amber-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-extrabold text-amber-300">
                    {formatINR(summary?.total_refunded ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Promo bucket: {formatINR(walletData.promo_balance ?? 0)} (max 20%/trip)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Add Money Card */}
                <div className="glass-card rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-white flex items-center gap-2">
                      <PlusCircle className="w-5 h-5 text-amber-400" /> Add Money
                    </h2>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase ${
                        gw?.mode === 'live'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : gw?.mode === 'sandbox'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {gw?.mode === 'live'
                        ? 'Razorpay Live'
                        : gw?.mode === 'sandbox'
                        ? 'Razorpay Sandbox'
                        : 'Gateway Unconfigured'}
                    </span>
                  </div>

                  {!gw?.configured ? (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200 space-y-1.5">
                      <div className="font-bold">Merchant Onboarding Required</div>
                      <p>
                        Gateway credentials (<code>RIDERX_RAZORPAY_KEY_ID</code> /{' '}
                        <code>RIDERX_RAZORPAY_KEY_SECRET</code>) are not configured on this backend. Wallet
                        top-ups require verified payment signatures and cannot be simulated without credentials.
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Initiates a Razorpay order in INR. Balance updates strictly after server-side HMAC-SHA256
                      payment verification or webhook delivery.
                    </p>
                  )}

                  <form onSubmit={handleInitiateRecharge} className="space-y-3">
                    <div className="grid grid-cols-4 gap-2">
                      {(gw?.presets_inr || PRESET_AMOUNTS).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTopupAmount(String(preset))}
                          className={`py-2 rounded-lg text-xs font-bold border transition ${
                            Number(topupAmount) === preset
                              ? 'bg-amber-400 text-slate-950 border-amber-400'
                              : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                          }`}
                        >
                          ₹{preset.toLocaleString('en-IN')}
                        </button>
                      ))}
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                        Custom Amount (₹1 – ₹50,000)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50000}
                        step="0.01"
                        value={topupAmount}
                        onChange={(e) => setTopupAmount(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        placeholder="Enter INR amount"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !gw?.configured}
                      className="rx-btn-primary w-full rounded-lg py-2.5 text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <CreditCard className="w-4 h-4" />
                      {busy
                        ? 'Creating Order...'
                        : `Proceed to Add ${formatINR(Number(topupAmount || 0))}`}
                    </button>
                  </form>

                  {/* Pending Order Verification / Outcome Panel */}
                  {activeOrder && (
                    <div className="rounded-lg border border-cyan-500/30 bg-slate-950/80 p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-cyan-300">Pending Order: {activeOrder.gateway_order_id}</span>
                        <span className="font-mono text-white">{formatINR(activeOrder.amount)}</span>
                      </div>
                      <input
                        value={verifyPaymentId}
                        onChange={(e) => setVerifyPaymentId(e.target.value)}
                        placeholder="Gateway payment_id (e.g. pay_...)"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white font-mono"
                      />
                      <input
                        value={verifySignature}
                        onChange={(e) => setVerifySignature(e.target.value)}
                        placeholder="HMAC-SHA256 signature"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white font-mono"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy || !verifyPaymentId || !verifySignature}
                          onClick={() => handleOrderOutcome(activeOrder.gateway_order_id, 'verify')}
                          className="flex-1 rounded bg-emerald-500 px-2.5 py-1.5 text-[11px] font-bold text-slate-950 disabled:opacity-50"
                        >
                          Verify Signature
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleOrderOutcome(activeOrder.gateway_order_id, 'failed')}
                          className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300"
                        >
                          Mark Failed
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleOrderOutcome(activeOrder.gateway_order_id, 'cancelled')}
                          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-300"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Recent Gateway Orders */}
                  {(walletData.recharges?.length ?? 0) > 0 && (
                    <div className="pt-2 border-t border-slate-800 space-y-2">
                      <div className="text-xs font-bold text-slate-300">Recent Gateway Orders</div>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {walletData.recharges!.slice(0, 5).map((r) => (
                          <div
                            key={r.id}
                            className="flex items-center justify-between text-[11px] rounded border border-slate-800 bg-slate-950/60 px-2.5 py-1.5"
                          >
                            <div className="truncate pr-2">
                              <div className="font-mono text-slate-200 truncate">{r.gateway_order_id}</div>
                              <div className="text-slate-500">{formatDateTime(r.created_at)}</div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono font-bold text-white">{formatINR(r.amount)}</div>
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                  r.status === 'paid'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : r.status === 'pending'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                {r.status}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Transaction History Card */}
                <div className="lg:col-span-2 glass-card rounded-xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-white">Transaction History</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={txStatusFilter}
                        onChange={(e) => setTxStatusFilter(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                      >
                        <option value="all">All Statuses</option>
                        <option value="completed">Completed</option>
                        <option value="pending">Pending</option>
                        <option value="failed">Failed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => loadWallet()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Refresh
                      </button>
                    </div>
                  </div>

                  {/* Filter Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {FILTER_TYPES.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTxTypeFilter(f.id)}
                        className={`px-3 py-1 rounded-md text-xs font-semibold transition ${
                          txTypeFilter === f.id
                            ? 'bg-cyan-500 text-slate-950'
                            : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {walletData.transactions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center space-y-2">
                      <Clock className="w-8 h-8 text-slate-600 mx-auto" />
                      <div className="text-sm font-semibold text-slate-300">No matching wallet transactions</div>
                      <p className="text-xs text-slate-500">
                        Verified wallet recharges, ride checkouts, and cancellation refunds appear here with full audit IDs.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="border-b border-slate-800 text-slate-400 uppercase">
                          <tr>
                            <th className="py-2.5 pr-3">ID &amp; Date</th>
                            <th className="py-2.5 pr-3">Category</th>
                            <th className="py-2.5 pr-3">Description</th>
                            <th className="py-2.5 pr-3">Amount</th>
                            <th className="py-2.5 pr-3">Balance</th>
                            <th className="py-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {walletData.transactions.map((tx) => {
                            const isDebit = tx.tx_type === 'debit';
                            const st = tx.status || 'completed';
                            return (
                              <tr
                                key={tx.id}
                                onClick={() => setSelectedTx(tx)}
                                className="hover:bg-slate-900/50 cursor-pointer transition"
                              >
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  <div className="font-mono font-bold text-cyan-300">TX-{tx.id}</div>
                                  <div className="text-[11px] text-slate-500">{formatDateTime(tx.created_at)}</div>
                                </td>
                                <td className="py-3 pr-3 whitespace-nowrap">
                                  <span className="font-semibold text-slate-200">
                                    {CATEGORY_LABELS[tx.category || tx.tx_type] || tx.tx_type}
                                  </span>
                                  {tx.balance_bucket === 'promo' && (
                                    <span className="ml-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                                      Promo
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 pr-3 text-slate-300 max-w-[240px] truncate">{tx.description}</td>
                                <td
                                  className={`py-3 pr-3 font-mono font-bold whitespace-nowrap ${
                                    st !== 'completed'
                                      ? 'text-slate-400'
                                      : isDebit
                                      ? 'text-rose-400'
                                      : 'text-emerald-400'
                                  }`}
                                >
                                  {isDebit ? '-' : '+'}
                                  {formatINR(tx.amount)}
                                </td>
                                <td className="py-3 pr-3 font-mono text-slate-300 whitespace-nowrap">
                                  {formatINR(tx.balance_after)}
                                </td>
                                <td className="py-3 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                      st === 'completed'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : st === 'pending'
                                        ? 'bg-amber-500/20 text-amber-300'
                                        : 'bg-rose-500/20 text-rose-300'
                                    }`}
                                  >
                                    {st === 'failed' || st === 'cancelled' ? (
                                      <XCircle className="w-3 h-3" />
                                    ) : null}
                                    {st}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="glass-card rounded-xl p-6 max-w-2xl space-y-4">
              <div className="flex items-center gap-2 text-white font-bold text-lg">
                <ShieldCheck className="w-5 h-5 text-emerald-400" /> Passenger Profile &amp; Safety Preferences
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Full Name</label>
                  <input
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    value={profile.full_name}
                    onChange={(e) => setProfile({ ...profile, full_name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Email (Account ID)</label>
                  <input
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-400"
                    value={profile.email}
                    disabled
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Phone</label>
                  <input
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-400"
                    value={profile.phone}
                    disabled
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Default Payment Method</label>
                  <select
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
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
                <label className="block text-xs font-semibold text-slate-400 mb-1">Home Address</label>
                <input
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  value={profile.home_address}
                  onChange={(e) => setProfile({ ...profile, home_address: e.target.value })}
                  placeholder="Sector 18, Noida, UP"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">Emergency SOS Contact Phone</label>
                <input
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  value={profile.emergency_contact}
                  onChange={(e) => setProfile({ ...profile, emergency_contact: e.target.value })}
                  placeholder="10-digit emergency phone"
                />
              </div>
              <button type="submit" disabled={busy} className="rx-btn-primary rounded-lg px-5 py-2.5 text-sm font-bold">
                {busy ? 'Saving...' : 'Save Preferences'}
              </button>
            </form>
          )}

          {tab === 'notifications' && (
            <div className="glass-card rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-white">Trip &amp; Wallet Alerts</h2>
                <button
                  type="button"
                  onClick={handleMarkNotificationsRead}
                  disabled={busy || unreadCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
                >
                  <CheckCheck className="w-4 h-4" /> Mark All Read
                </button>
              </div>
              {notifications.length === 0 ? (
                <p className="text-sm text-slate-400 py-6 text-center">No notifications yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-xl border p-4 ${
                        n.is_read ? 'border-slate-800 bg-slate-950/40' : 'border-cyan-500/40 bg-cyan-500/5'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-white">{n.title}</span>
                        <span className="text-slate-500">{formatDateTime(n.created_at)}</span>
                      </div>
                      <p className="text-xs text-slate-300 mt-1">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'complaints' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleSubmitComplaint} className="glass-card rounded-xl p-6 space-y-4">
                <h2 className="text-lg font-bold text-white">Raise a Support Ticket</h2>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Issue Category</label>
                  <select
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    value={compCategory}
                    onChange={(e) => setCompCategory(e.target.value)}
                  >
                    <option value="fare_dispute">Fare / Wallet Dispute</option>
                    <option value="driver_behavior">Driver Conduct</option>
                    <option value="route_delay">Route / Traffic Issue</option>
                    <option value="safety">Safety Concern</option>
                    <option value="general">General Inquiry</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Description</label>
                  <textarea
                    rows={4}
                    value={compDesc}
                    onChange={(e) => setCompDesc(e.target.value)}
                    placeholder="Describe your trip, booking code, or wallet payment reference..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <button type="submit" disabled={busy} className="rx-btn-primary rounded-lg px-5 py-2.5 text-sm font-bold">
                  {busy ? 'Submitting...' : 'Submit Ticket'}
                </button>
              </form>

              <div className="glass-card rounded-xl p-6 space-y-3">
                <h2 className="text-lg font-bold text-white">Recent Tickets</h2>
                {complaints.length === 0 ? (
                  <p className="text-sm text-slate-400 py-6 text-center">No support tickets logged.</p>
                ) : (
                  <div className="space-y-2.5">
                    {complaints.map((c) => (
                      <div key={c.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold uppercase text-amber-300">{c.category}</span>
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] uppercase text-slate-200">
                            {c.status}
                          </span>
                        </div>
                        <p className="text-slate-300 mt-1">{c.description}</p>
                        {c.resolution_notes && (
                          <p className="text-emerald-300 mt-1.5">Resolution: {c.resolution_notes}</p>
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

      {/* Transaction Detail Modal */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white font-mono">Transaction TX-{selectedTx.id}</h3>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-800">
                <span className="text-slate-400">Category / Bucket</span>
                <span className="font-semibold text-white">
                  {CATEGORY_LABELS[selectedTx.category || selectedTx.tx_type] || selectedTx.tx_type} (
                  {selectedTx.balance_bucket || 'cash'})
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800">
                <span className="text-slate-400">Amount</span>
                <span className="font-mono font-bold text-cyan-300">
                  {selectedTx.tx_type === 'debit' ? '-' : '+'}
                  {formatINR(selectedTx.amount)}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800">
                <span className="text-slate-400">Balance After</span>
                <span className="font-mono text-white">{formatINR(selectedTx.balance_after)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800">
                <span className="text-slate-400">Status</span>
                <span className="uppercase font-bold text-emerald-300">{selectedTx.status || 'completed'}</span>
              </div>
              {selectedTx.booking_code && (
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">Linked Booking</span>
                  <span className="font-mono text-white">{selectedTx.booking_code}</span>
                </div>
              )}
              {selectedTx.gateway_ref && (
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">Gateway / Ledger Ref</span>
                  <span className="font-mono text-slate-200">{selectedTx.gateway_ref}</span>
                </div>
              )}
              <div className="flex justify-between py-1.5 border-b border-slate-800">
                <span className="text-slate-400">Timestamp</span>
                <span className="text-slate-300">{formatDateTime(selectedTx.created_at)}</span>
              </div>
              <div className="pt-1">
                <span className="text-slate-400 block mb-1">Description</span>
                <p className="text-slate-200 rounded bg-slate-950 p-2.5 border border-slate-800">
                  {selectedTx.description}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
