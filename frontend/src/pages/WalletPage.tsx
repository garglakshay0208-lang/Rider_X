import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Gift,
  MessageSquareWarning,
  PlusCircle,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
  Wallet,
  X,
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
const UPI_HANDLES = ['@okicici', '@oksbi', '@ybl', '@paytm'];

const CATEGORY_LABELS: Record<string, string> = {
  recharge: 'Recharge',
  topup: 'Recharge',
  ride_payment: 'Ride Payment',
  refund: 'Refund',
  promo_credit: 'Promo Bonus',
  promo_expiry: 'Promo Expired',
  admin_adjustment: 'Adjustment',
  credit: 'Credit',
  debit: 'Debit',
};

const FILTER_TYPES = [
  { id: 'all', label: 'All' },
  { id: 'credit', label: 'Credits' },
  { id: 'debit', label: 'Debits' },
  { id: 'recharge', label: 'Recharges' },
  { id: 'ride_payment', label: 'Rides' },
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
      provider: 'unconfigured',
      mode: 'disabled',
      configured: false,
      live_ready: false,
      regulatory_approved: false,
      block_reason: '',
      checkout_key_id: '',
      webhook_enabled: false,
      merchant_vpa_configured: false,
      presets_inr: PRESET_AMOUNTS,
    },
    transactions: [],
    recharges: [],
  });

  const [topupAmount, setTopupAmount] = useState<string>('500');
  const [payChannel, setPayChannel] = useState<'upi_id' | 'upi_qr' | 'gateway'>('upi_id');
  const [upiId, setUpiId] = useState<string>('');

  const [txTypeFilter, setTxTypeFilter] = useState<string>('all');
  const [txStatusFilter, setTxStatusFilter] = useState<string>('all');
  const [selectedTx, setSelectedTx] = useState<WalletTransaction | null>(null);
  const [pendingOrder, setPendingOrder] = useState<WalletRechargeOrder | null>(null);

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

    // Pick up any open CREATED or PENDING recharge order cleanly
    if (!pendingOrder && res.data.recharges?.length) {
      const openOrder = res.data.recharges.find((r) => r.status === 'pending' || r.status === 'created');
      if (openOrder) {
        setPendingOrder(openOrder);
      }
    }
  };

  const ensureRazorpayCheckoutScript = async (): Promise<boolean> => {
    if (window.Razorpay) return true;
    return new Promise((resolve) => {
      const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)));
        existing.addEventListener('error', () => resolve(false));
        setTimeout(() => resolve(Boolean(window.Razorpay)), 2500);
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve(Boolean(window.Razorpay));
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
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
        const open = wRes.value.data.recharges?.find((r) => r.status === 'pending' || r.status === 'created');
        if (open) setPendingOrder(open);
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

  // Automatically poll live/sandbox order status while checking wallet when CREATED or PENDING
  useEffect(() => {
    if (!pendingOrder || !['pending', 'created'].includes(pendingOrder.status) || tab !== 'wallet') return;

    const timer = window.setInterval(async () => {
      try {
        const res = await api.get(`/passenger/wallet/recharges/${pendingOrder.gateway_order_id}/status`);
        const st = res.data.status;
        if (st && st !== 'pending' && st !== 'created') {
          setPendingOrder(null);
          if (st === 'paid') {
            setFeedback({
              type: 'ok',
              text: `Payment SUCCESSFUL (${res.data.payment_id || pendingOrder.gateway_order_id}). Balance updated to ${formatINR(res.data.balance)}.`,
            });
          } else {
            setFeedback({
              type: 'err',
              text: `Payment FAILED (${pendingOrder.gateway_order_id}: ${st}). Balance did not change.`,
            });
          }
          await Promise.all([loadWallet(), refreshMe()]);
        }
      } catch {
        // Silent retry on next interval
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [pendingOrder?.gateway_order_id, pendingOrder?.status, tab]);

  const checkPendingUpiNow = async (orderId: string) => {
    setBusy(true);
    try {
      const res = await api.get(`/passenger/wallet/recharges/${orderId}/status`);
      const st = res.data.status;
      if (st === 'paid') {
        setPendingOrder(null);
        setFeedback({
          type: 'ok',
          text: `Payment SUCCESSFUL! Wallet updated to ${formatINR(res.data.balance)}.`,
        });
        await Promise.all([loadWallet(), refreshMe()]);
      } else if (st !== 'pending' && st !== 'created') {
        setPendingOrder(null);
        setFeedback({ type: 'err', text: `Payment FAILED (${st}). Balance did not change.` });
        await loadWallet();
      } else {
        setFeedback({
          type: 'pending',
          text: `Order ${orderId} state is ${res.data.payment_state || 'PENDING'}. Awaiting confirmation...`,
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not refresh UPI status.' });
    } finally {
      setBusy(false);
    }
  };

  const applyUpiSuffix = (suffix: string) => {
    const clean = upiId.trim();
    const base = clean.includes('@') ? clean.split('@')[0] : clean;
    setUpiId((base || 'yourname') + suffix);
  };

  const handleInitiateRecharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(topupAmount);
    if (!Number.isFinite(amt) || amt < 1 || amt > 50000) {
      setFeedback({ type: 'err', text: 'Please enter an amount between ₹1 and ₹50,000.' });
      return;
    }
    if (payChannel === 'upi_id' && !/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(upiId.trim())) {
      setFeedback({ type: 'err', text: 'Please enter a valid UPI ID (example: aarav@okicici).' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const idemKey = `rx-rec-${user?.id || 0}-${Math.round(amt * 100)}-${Date.now()}`;
      const res = await api.post(
        '/passenger/wallet/recharges',
        {
          amount: amt,
          payment_channel: payChannel,
          upi_id: payChannel === 'upi_id' ? upiId.trim() : '',
          defer_open: gw?.mode === 'live',
        },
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
        payment_channel: res.data.payment_channel || payChannel,
        upi_id: res.data.upi_id || '',
        upi_intent_uri: '',
        qr_image_url: res.data.qr_image_url || '',
        status: res.data.status || 'created',
        payment_state: res.data.payment_state || 'CREATED',
        failure_reason: '',
        expires_at: res.data.expires_at || '',
        verified_at: '',
        created_at: new Date().toISOString(),
      };

      if (gw?.mode === 'live') {
        const scriptReady = await ensureRazorpayCheckoutScript();
        if (!scriptReady || !window.Razorpay || !keyId || !orderId.startsWith('order_')) {
          setPendingOrder(orderSummary);
          setFeedback({
            type: 'err',
            text: 'Could not load Razorpay Checkout script (checkout.razorpay.com). Never falling back to sandbox.',
          });
          await loadWallet();
          return;
        }

        // Transition CREATED -> PENDING when Razorpay Checkout modal opens
        await api.post(`/passenger/wallet/recharges/${orderId}/pending`, {}).catch(() => {});
        setPendingOrder({ ...orderSummary, status: 'pending', payment_state: 'PENDING' });
        const rzp = new window.Razorpay({
          key: keyId,
          amount: orderSummary.amount_paise,
          currency: 'INR',
          name: 'Rider X Wallet',
          description: `Wallet Deposit (${orderId})`,
          order_id: orderId,
          prefill: upiId.trim() ? { vpa: upiId.trim() } : undefined,
          method: payChannel === 'upi_id' || payChannel === 'upi_qr' ? { upi: true } : undefined,
          handler: async (resp: Record<string, string>) => {
            try {
              const vRes = await api.post('/passenger/wallet/recharges/verify', {
                order_id: resp.razorpay_order_id || orderId,
                payment_id: resp.razorpay_payment_id,
                signature: resp.razorpay_signature,
              });
              setPendingOrder(null);
              setFeedback({
                type: 'ok',
                text: `Payment SUCCESSFUL. Added ${formatINR(amt)} via Razorpay UPI. Available balance: ${formatINR(vRes.data.balance)}.`,
              });
              await Promise.all([loadWallet(), refreshMe()]);
            } catch (vErr: any) {
              setPendingOrder(null);
              setFeedback({
                type: 'err',
                text: vErr?.response?.data?.error || 'Payment verification FAILED.',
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
                  failure_reason: 'Cancelled before completion',
                })
                .catch(() => {});
              setPendingOrder(null);
              setFeedback({ type: 'err', text: 'Payment FAILED / Cancelled. Wallet balance did not change.' });
              await loadWallet();
            },
          },
        });
        rzp.on('payment.failed', async (errResp: Record<string, any>) => {
          await api
            .post('/passenger/wallet/recharges/verify', {
              order_id: orderId,
              outcome: 'failed',
              failure_reason: errResp?.error?.description || 'UPI payment declined by bank/app',
            })
            .catch(() => {});
          setPendingOrder(null);
          setFeedback({ type: 'err', text: 'Payment FAILED. Wallet was not credited.' });
          await loadWallet();
        });
        rzp.open();
      } else {
        setPendingOrder(orderSummary);
        setFeedback({
          type: 'pending',
          text: `Sandbox order ${orderId} PENDING (${formatINR(amt)}). Use Sandbox Test Controls below to verify or fail without real money.`,
        });
        await loadWallet();
      }
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err?.response?.data?.error || 'Could not start UPI recharge right now.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxOutcome = async (
    orderId: string,
    outcome: 'paid' | 'failed' | 'cancelled'
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post('/passenger/wallet/recharges/sandbox-complete', {
        order_id: orderId,
        outcome,
      });
      setPendingOrder(null);
      if (res.data.status === 'paid') {
        setFeedback({
          type: 'ok',
          text: `UPI verified (${res.data.payment_id || orderId}). Wallet updated to ${formatINR(res.data.balance)}.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text: `UPI recharge ${res.data.status}. No funds were added.`,
        });
      }
      await Promise.all([loadWallet(), refreshMe()]);
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err?.response?.data?.error || 'Could not update UPI order.',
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
      setFeedback({ type: 'ok', text: 'Profile and preferences updated.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not save profile.' });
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
      setFeedback({ type: 'err', text: 'Please enter at least 10 characters explaining the issue.' });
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
      setFeedback({ type: 'ok', text: 'Support ticket submitted successfully.' });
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
    <div className="max-w-6xl mx-auto px-2 sm:px-4 py-4 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Wallet &amp; UPI Top-Up</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Add funds via UPI ID or QR, monitor live status updates, and review every transaction.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-2.5">
            <div className="text-xs font-medium text-emerald-700">Available Cash</div>
            <div className="font-mono text-2xl font-extrabold text-emerald-800">
              {formatINR(walletData.balance)}
            </div>
          </div>
          {(walletData.promo_balance ?? 0) > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5">
              <div className="text-xs font-medium text-amber-700 flex items-center gap-1">
                <Gift className="w-3.5 h-3.5 text-amber-600" /> Promo Credits
              </div>
              <div className="font-mono text-xl font-extrabold text-amber-800">
                {formatINR(walletData.promo_balance || 0)}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Simple Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'wallet', label: 'Wallet & UPI', icon: Wallet },
          { id: 'profile', label: 'Profile', icon: UserIcon },
          { id: 'notifications', label: `Alerts (${unreadCount})`, icon: Bell },
          { id: 'complaints', label: 'Support', icon: MessageSquareWarning },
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
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition ${
                active
                  ? 'bg-yellow-400 text-slate-900 shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-amber-900' : 'text-sky-600'}`} />
              {item.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-sm font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedback.type === 'pending'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          Loading your wallet...
        </div>
      ) : (
        <>
          {tab === 'wallet' && (
            <div className="space-y-6">
              {/* 4 Clean Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Available Balance <Wallet className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
                    {formatINR(walletData.balance)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Total Added via UPI <ArrowDownLeft className="w-4 h-4 text-sky-600" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-sky-700">
                    {formatINR(summary?.total_added ?? 0)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Total Ride Spend <ArrowUpRight className="w-4 h-4 text-rose-500" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
                    {formatINR(summary?.total_spent ?? 0)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Total Refunds <RotateCcw className="w-4 h-4 text-amber-600" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-amber-700">
                    {formatINR(summary?.total_refunded ?? 0)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Add Money via UPI Card */}
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <PlusCircle className="w-5 h-5 text-amber-500" /> Add Money via UPI
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-xs font-semibold ${
                        gw?.mode === 'live'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : gw?.mode === 'sandbox'
                          ? 'bg-sky-50 text-sky-700 border border-sky-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {gw?.mode === 'live'
                        ? 'Razorpay Live'
                        : gw?.mode === 'sandbox'
                        ? 'Sandbox Test Mode'
                        : gw?.mode === 'live_blocked'
                        ? 'Live Review Required'
                        : 'Gateway Disabled'}
                    </span>
                  </div>

                  {!gw?.configured && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        Real-Money Deposits Paused
                      </div>
                      <p>
                        {gw?.block_reason ||
                          'Razorpay merchant keys (RIDERX_PAYMENT_MODE, RIDERX_RAZORPAY_KEY_ID, RIDERX_RAZORPAY_KEY_SECRET, RIDERX_RAZORPAY_WEBHOOK_SECRET) and regulatory sign-off (RIDERX_WALLET_LIVE_APPROVED=true) must be enabled on the backend before accepting real UPI deposits.'}
                      </p>
                    </div>
                  )}

                  {/* UPI Payment Channel Tabs */}
                  <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-50 p-1 border border-slate-200">
                    {[
                      { id: 'upi_id', label: 'UPI ID', icon: Smartphone },
                      { id: 'upi_qr', label: 'UPI QR / App', icon: QrCode },
                      { id: 'gateway', label: 'Other', icon: CreditCard },
                    ].map((opt) => {
                      const OptIcon = opt.icon;
                      const active = payChannel === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPayChannel(opt.id as typeof payChannel)}
                          className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-semibold transition ${
                            active
                              ? 'bg-white text-sky-700 border border-sky-200 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <OptIcon className="w-3.5 h-3.5" />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <form onSubmit={handleInitiateRecharge} className="space-y-3">
                    <div className="grid grid-cols-4 gap-2">
                      {(gw?.presets_inr || PRESET_AMOUNTS).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTopupAmount(String(preset))}
                          className={`py-2 rounded-lg text-xs font-bold border transition ${
                            Number(topupAmount) === preset
                              ? 'bg-yellow-400 text-slate-900 border-yellow-500'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          ₹{preset.toLocaleString('en-IN')}
                        </button>
                      ))}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Amount (₹1 – ₹50,000)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50000}
                        step="0.01"
                        value={topupAmount}
                        onChange={(e) => setTopupAmount(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-400 focus:outline-none"
                        placeholder="Enter amount in ₹"
                      />
                    </div>

                    {payChannel === 'upi_id' && (
                      <div className="space-y-2">
                        <label className="block text-xs font-medium text-slate-600">
                          Your UPI ID (GPay / PhonePe / Paytm / BHIM)
                        </label>
                        <input
                          type="text"
                          value={upiId}
                          onChange={(e) => setUpiId(e.target.value)}
                          placeholder="yourname@okicici"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-400 focus:outline-none"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          {UPI_HANDLES.map((h) => (
                            <button
                              key={h}
                              type="button"
                              onClick={() => applyUpiSuffix(h)}
                              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-50"
                            >
                              {h}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {payChannel === 'upi_qr' && (
                      <p className="rounded-lg bg-sky-50 border border-sky-200 p-2.5 text-xs text-sky-800">
                        {gw?.mode === 'live'
                          ? 'Opens Razorpay UPI Checkout with supported dynamic UPI QR, UPI Intent, GPay, PhonePe, and BHIM options. Wallet credits only after Razorpay capture verification.'
                          : gw?.mode === 'sandbox'
                          ? 'Sandbox Test Mode does not generate fake UPI QR codes. Use Sandbox Test Controls after creating an order to verify state transitions.'
                          : 'UPI QR & App deposits activate once live Razorpay merchant credentials and regulatory approval are enabled.'}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={busy || !gw?.configured}
                      className="w-full rounded-lg bg-yellow-400 hover:bg-yellow-300 py-2.5 text-sm font-bold text-slate-900 flex items-center justify-center gap-2 disabled:opacity-50 transition"
                    >
                      <Smartphone className="w-4 h-4 text-amber-800" />
                      {!gw?.configured
                        ? 'Deposits Require Merchant & Regulatory Setup'
                        : busy
                        ? 'Creating Order...'
                        : payChannel === 'gateway'
                        ? `Pay ${formatINR(Number(topupAmount || 0))}`
                        : `Pay ${formatINR(Number(topupAmount || 0))} via UPI`}
                    </button>
                  </form>

                  {/* Order Status & Razorpay Verification Panel (No fake local QR codes!) */}
                  {pendingOrder && (
                    <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-sky-900 flex items-center gap-1.5">
                          <RefreshCw className="w-3.5 h-3.5 text-sky-600 animate-spin" />
                          State: {pendingOrder.payment_state || (pendingOrder.status === 'created' ? 'CREATED' : 'PENDING')}
                        </span>
                        <span className="font-mono font-bold text-sky-800">
                          {formatINR(pendingOrder.amount)}
                        </span>
                      </div>

                      <div className="text-xs text-sky-800 space-y-0.5">
                        <div>
                          Order: <span className="font-mono">{pendingOrder.gateway_order_id}</span>
                        </div>
                        {pendingOrder.upi_id && (
                          <div>
                            UPI ID: <span className="font-semibold">{pendingOrder.upi_id}</span>
                          </div>
                        )}
                      </div>

                      {gw?.mode === 'live' && pendingOrder.qr_image_url && (
                        <div className="flex flex-col items-center rounded-lg border border-sky-200 bg-white p-3 space-y-2">
                          <img
                            src={pendingOrder.qr_image_url}
                            alt="Razorpay Official UPI QR Code"
                            className="w-40 h-40 rounded object-contain"
                          />
                          <span className="text-[11px] font-medium text-sky-700">
                            Razorpay Live UPI QR (Single Use)
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => checkPendingUpiNow(pendingOrder.gateway_order_id)}
                        className="w-full rounded-lg border border-sky-300 bg-white py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        Verify Order Status with Backend
                      </button>

                      {gw?.mode === 'sandbox' && (
                        <div className="pt-2 border-t border-sky-200 space-y-2">
                          <div className="text-[11px] font-medium text-sky-800">
                            Sandbox Test Controls (Development Only — No Real Money):
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleSandboxOutcome(pendingOrder.gateway_order_id, 'paid')
                            }
                            className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-bold text-white flex items-center justify-center gap-1.5"
                          >
                            <CheckCircle2 className="w-4 h-4" /> Approve Test Payment (SUCCESSFUL)
                          </button>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleSandboxOutcome(pendingOrder.gateway_order_id, 'failed')
                              }
                              className="rounded-lg border border-rose-200 bg-white py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              Fail Payment
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleSandboxOutcome(pendingOrder.gateway_order_id, 'cancelled')
                              }
                              className="rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Recent Recharge Order States (CREATED / PENDING / SUCCESSFUL / FAILED) */}
                  {(walletData.recharges?.length ?? 0) > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <div className="text-xs font-semibold text-slate-600">Recent Recharge States</div>
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {walletData.recharges?.slice(0, 4).map((r) => {
                          const pState =
                            r.payment_state ||
                            (r.status === 'paid'
                              ? 'SUCCESSFUL'
                              : r.status === 'created'
                              ? 'CREATED'
                              : r.status === 'pending'
                              ? 'PENDING'
                              : 'FAILED');
                          return (
                            <div
                              key={r.id}
                              className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                            >
                              <div className="truncate max-w-[140px]">
                                <span className="font-mono font-semibold text-slate-700">
                                  {r.gateway_order_id}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono font-bold text-slate-900">
                                  {formatINR(r.amount)}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    pState === 'SUCCESSFUL'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : pState === 'FAILED'
                                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                                  }`}
                                >
                                  {pState}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Simple Light Transaction History */}
                <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-slate-900">Transaction History</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={txStatusFilter}
                        onChange={(e) => setTxStatusFilter(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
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
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-sky-600" /> Refresh
                      </button>
                    </div>
                  </div>

                  {/* Filter Buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    {FILTER_TYPES.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTxTypeFilter(f.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          txTypeFilter === f.id
                            ? 'bg-sky-100 text-sky-800 border border-sky-300'
                            : 'bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {walletData.transactions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-12 text-center space-y-2">
                      <Clock className="w-8 h-8 text-amber-500 mx-auto" />
                      <div className="text-sm font-semibold text-slate-800">No transactions yet</div>
                      <p className="text-xs text-slate-500 max-w-xs mx-auto">
                        UPI recharges, ride payments, and cancellation refunds appear here automatically.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 border-y border-slate-200 text-slate-600 font-semibold">
                          <tr>
                            <th className="py-2.5 px-3">Date &amp; ID</th>
                            <th className="py-2.5 px-3">Type</th>
                            <th className="py-2.5 px-3">Description</th>
                            <th className="py-2.5 px-3">Amount</th>
                            <th className="py-2.5 px-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {walletData.transactions.map((tx) => {
                            const isDebit = tx.tx_type === 'debit';
                            const st = tx.status || 'completed';
                            return (
                              <tr
                                key={tx.id}
                                onClick={() => setSelectedTx(tx)}
                                className="hover:bg-slate-50 cursor-pointer transition"
                              >
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <div className="font-mono font-semibold text-sky-700">TX-{tx.id}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {formatDateTime(tx.created_at)}
                                  </div>
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap font-medium text-slate-800">
                                  {CATEGORY_LABELS[tx.category || tx.tx_type] || tx.tx_type}
                                </td>
                                <td className="py-3 px-3 text-slate-600 max-w-[220px] truncate">
                                  {tx.description}
                                </td>
                                <td
                                  className={`py-3 px-3 font-mono font-bold whitespace-nowrap ${
                                    st !== 'completed'
                                      ? 'text-slate-500'
                                      : isDebit
                                      ? 'text-rose-600'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {isDebit ? '-' : '+'}
                                  {formatINR(tx.amount)}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <span
                                    className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                                      st === 'completed'
                                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                        : st === 'pending'
                                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                                    }`}
                                  >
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
            <form
              onSubmit={handleSaveProfile}
              className="rounded-xl border border-slate-200 bg-white p-6 max-w-2xl space-y-4 shadow-sm"
            >
              <div className="flex items-center gap-2 text-slate-900 font-bold text-lg">
                <ShieldCheck className="w-5 h-5 text-emerald-600" /> Passenger Profile &amp; Preferences
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                  <input
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    value={profile.full_name}
                    onChange={(e) => setProfile({ ...profile, full_name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
                  <input
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                    value={profile.email}
                    disabled
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Phone</label>
                  <input
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                    value={profile.phone}
                    disabled
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Default Payment Method
                  </label>
                  <select
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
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
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  value={profile.home_address}
                  onChange={(e) => setProfile({ ...profile, home_address: e.target.value })}
                  placeholder="Sector 18, Noida, UP"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Emergency SOS Phone
                </label>
                <input
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  value={profile.emergency_contact}
                  onChange={(e) => setProfile({ ...profile, emergency_contact: e.target.value })}
                  placeholder="10-digit emergency phone"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-yellow-400 hover:bg-yellow-300 px-5 py-2.5 text-sm font-bold text-slate-900"
              >
                {busy ? 'Saving...' : 'Save Preferences'}
              </button>
            </form>
          )}

          {tab === 'notifications' && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-900">Alerts &amp; Updates</h2>
                <button
                  type="button"
                  onClick={handleMarkNotificationsRead}
                  disabled={busy || unreadCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40"
                >
                  <CheckCheck className="w-4 h-4 text-emerald-600" /> Mark All Read
                </button>
              </div>
              {notifications.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">No alerts yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-xl border p-4 ${
                        n.is_read
                          ? 'border-slate-200 bg-slate-50/70'
                          : 'border-sky-200 bg-sky-50'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-900">{n.title}</span>
                        <span className="text-slate-500">{formatDateTime(n.created_at)}</span>
                      </div>
                      <p className="text-xs text-slate-700 mt-1">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'complaints' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleSubmitComplaint}
                className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm"
              >
                <h2 className="text-lg font-bold text-slate-900">Raise a Support Ticket</h2>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
                  <select
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    value={compCategory}
                    onChange={(e) => setCompCategory(e.target.value)}
                  >
                    <option value="fare_dispute">Fare / Wallet Issue</option>
                    <option value="driver_behavior">Driver Conduct</option>
                    <option value="route_delay">Route / Traffic Issue</option>
                    <option value="safety">Safety Concern</option>
                    <option value="general">General Inquiry</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={4}
                    value={compDesc}
                    onChange={(e) => setCompDesc(e.target.value)}
                    placeholder="Share your trip code or wallet question..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-yellow-400 hover:bg-yellow-300 px-5 py-2.5 text-sm font-bold text-slate-900"
                >
                  {busy ? 'Submitting...' : 'Submit Ticket'}
                </button>
              </form>

              <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3 shadow-sm">
                <h2 className="text-lg font-bold text-slate-900">Recent Tickets</h2>
                {complaints.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">No support tickets logged.</p>
                ) : (
                  <div className="space-y-2.5">
                    {complaints.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold capitalize text-amber-700">
                            {c.category.replace('_', ' ')}
                          </span>
                          <span className="rounded bg-white border border-slate-200 px-2 py-0.5 text-[11px] capitalize text-slate-700">
                            {c.status}
                          </span>
                        </div>
                        <p className="text-slate-700 mt-1">{c.description}</p>
                        {c.resolution_notes && (
                          <p className="text-emerald-700 mt-1.5">Resolution: {c.resolution_notes}</p>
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

      {/* Clean Light Transaction Detail Modal */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-slate-500/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 font-mono">
                Transaction TX-{selectedTx.id}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Type</span>
                <span className="font-semibold text-slate-900">
                  {CATEGORY_LABELS[selectedTx.category || selectedTx.tx_type] || selectedTx.tx_type}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Amount</span>
                <span className="font-mono font-bold text-sky-700">
                  {selectedTx.tx_type === 'debit' ? '-' : '+'}
                  {formatINR(selectedTx.amount)}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Balance After</span>
                <span className="font-mono text-slate-900">{formatINR(selectedTx.balance_after)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Status</span>
                <span className="capitalize font-semibold text-emerald-700">
                  {selectedTx.status || 'completed'}
                </span>
              </div>
              {selectedTx.booking_code && (
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Booking</span>
                  <span className="font-mono text-slate-900">{selectedTx.booking_code}</span>
                </div>
              )}
              {selectedTx.gateway_ref && (
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Reference</span>
                  <span className="font-mono text-slate-700">{selectedTx.gateway_ref}</span>
                </div>
              )}
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Date &amp; Time</span>
                <span className="text-slate-700">{formatDateTime(selectedTx.created_at)}</span>
              </div>
              <div className="pt-1">
                <span className="text-slate-500 block mb-1">Description</span>
                <p className="text-slate-800 rounded-lg bg-slate-50 p-2.5 border border-slate-200">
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
