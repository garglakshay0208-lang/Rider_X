import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  Building2,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  Gift,
  Info,
  MessageSquareWarning,
  PlusCircle,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tag,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { MonthlyExpenseTracker } from '../components/MonthlyExpenseTracker';
import { useAuth } from '../context/AuthContext';
import { isValidIndianPhone } from '../lib/validation';
import {
  AppNotification,
  ComplaintItem,
  PassengerProfile,
  PromoCampaign,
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
  deposit: 'Deposit',
  recharge: 'Recharge',
  topup: 'Recharge',
  ride_payment: 'Ride Payment',
  refund: 'Refund',
  promo_credit: 'Promo Bonus',
  promo_expiry: 'Promo Expired',
  withdrawal: 'Withdrawal',
  admin_adjustment: 'Adjustment',
  credit: 'Credit',
  debit: 'Debit',
};

const FILTER_TYPES = [
  { id: 'all', label: 'All Transactions' },
  { id: 'deposit', label: 'Deposits' },
  { id: 'ride_payment', label: 'Ride Payments' },
  { id: 'refund', label: 'Refunds' },
  { id: 'promo_credit', label: 'Promo Credits' },
  { id: 'withdrawal', label: 'Withdrawals' },
] as const;

type PayChannelType = 'upi_id' | 'upi_qr' | 'gpay' | 'phonepe' | 'bhim' | 'card' | 'netbanking';

export const WalletPage: React.FC = () => {
  const { user, refreshMe } = useAuth();
  const [tab, setTab] = useState<'wallet' | 'expenses' | 'profile' | 'notifications' | 'complaints'>('wallet');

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
    monthly_spend: {
      gross_ride_payments_inr: 0,
      refunds_received_inr: 0,
      net_expenditure_inr: 0,
      completed_rides: 0,
      average_per_ride_inr: 0,
    },
    pagination: { page: 1, limit: 15, total: 0, total_pages: 1 },
    gateway: {
      provider: 'razorpay_sandbox',
      mode: 'sandbox',
      configured: true,
      checkout_key_id: '',
      webhook_enabled: true,
      withdrawals_enabled: false,
      presets_inr: PRESET_AMOUNTS,
    },
    transactions: [],
    recharges: [],
  });

  const [topupAmount, setTopupAmount] = useState<string>('500');
  const [payChannel, setPayChannel] = useState<PayChannelType>('upi_id');
  const [upiId, setUpiId] = useState<string>('');
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');

  const [txTypeFilter, setTxTypeFilter] = useState<string>('all');
  const [txStatusFilter, setTxStatusFilter] = useState<string>('all');
  const [txPage, setTxPage] = useState<number>(1);
  const [selectedTx, setSelectedTx] = useState<WalletTransaction | null>(null);
  const [pendingOrder, setPendingOrder] = useState<WalletRechargeOrder | null>(null);
  const [promos, setPromos] = useState<PromoCampaign[]>([]);
  const [promoCodeInput, setPromoCodeInput] = useState<string>('');
  const [withdrawalNote, setWithdrawalNote] = useState<string>('');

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

  const loadWallet = async (typeF = txTypeFilter, statusF = txStatusFilter, pageF = txPage) => {
    const res = await api.get<WalletDashboardData>('/wallet', {
      params: { type: typeF, status: statusF, page: pageF, limit: 15 },
    });
    setWalletData(res.data);

    // If a recharge in recent orders is pending and we don't already track one locally, pick it up cleanly
    if (!pendingOrder && res.data.recharges?.length) {
      const openOrder = res.data.recharges.find((r) => r.status === 'pending');
      if (openOrder) {
        setPendingOrder(openOrder);
      }
    }
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [wRes, pRes, nRes, cRes, prRes] = await Promise.allSettled([
        api.get<WalletDashboardData>('/wallet', {
          params: { type: txTypeFilter, status: txStatusFilter, page: txPage, limit: 15 },
        }),
        api.get('/passenger/profile'),
        api.get('/passenger/notifications'),
        api.get('/passenger/complaints'),
        api.get('/wallet/promos'),
      ]);
      if (wRes.status === 'fulfilled') {
        setWalletData(wRes.value.data);
        const open = wRes.value.data.recharges?.find((r) => r.status === 'pending');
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
      if (prRes.status === 'fulfilled') {
        setPromos(prRes.value.data.campaigns || []);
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
      loadWallet(txTypeFilter, txStatusFilter, txPage).catch(() => {});
    }
  }, [txTypeFilter, txStatusFilter, txPage]);

  // Generate blue (non-black) UPI QR SVG Data URL when upi_intent_uri changes
  useEffect(() => {
    if (!pendingOrder?.upi_intent_uri) {
      setUpiQrDataUrl('');
      return;
    }
    QRCode.toDataURL(pendingOrder.upi_intent_uri, {
      width: 176,
      margin: 1,
      color: { dark: '#0369a1', light: '#ffffff' },
    })
      .then((url) => setUpiQrDataUrl(url))
      .catch(() => setUpiQrDataUrl(''));
  }, [pendingOrder?.upi_intent_uri, pendingOrder?.gateway_order_id]);

  // Automatically check UPI status while checking wallet when an order is pending
  useEffect(() => {
    if (!pendingOrder || pendingOrder.status !== 'pending' || tab !== 'wallet') return;

    const timer = window.setInterval(async () => {
      try {
        const res = await api.get(`/passenger/wallet/recharges/${pendingOrder.gateway_order_id}/status`);
        const st = res.data.status;
        if (st && st !== 'pending') {
          setPendingOrder(null);
          if (st === 'paid') {
            setFeedback({
              type: 'ok',
              text: `UPI payment confirmed (${res.data.payment_id || pendingOrder.gateway_order_id}). Balance updated to ${formatINR(res.data.balance)}.`,
            });
          } else {
            setFeedback({
              type: 'err',
              text: `UPI order ${pendingOrder.gateway_order_id} marked ${st}.`,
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
          text: `UPI payment verified! Wallet updated to ${formatINR(res.data.balance)}.`,
        });
        await Promise.all([loadWallet(), refreshMe()]);
      } else if (st !== 'pending') {
        setPendingOrder(null);
        setFeedback({ type: 'err', text: `UPI order status: ${st}.` });
        await loadWallet();
      } else {
        setFeedback({
          type: 'pending',
          text: `UPI payment (${orderId}) is still awaiting confirmation...`,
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
        upi_intent_uri: res.data.upi_intent_uri || '',
        status: 'pending',
        failure_reason: '',
        expires_at: res.data.expires_at || '',
        verified_at: '',
        created_at: new Date().toISOString(),
      };

      // Live Razorpay checkout modal when browser script & merchant key are present
      if (window.Razorpay && keyId && orderId.startsWith('order_')) {
        setPendingOrder(orderSummary);
        const rzp = new window.Razorpay({
          key: keyId,
          amount: orderSummary.amount_paise,
          currency: 'INR',
          name: 'Rider X Wallet',
          description: `UPI Wallet Recharge (${orderId})`,
          order_id: orderId,
          prefill: upiId.trim() ? { vpa: upiId.trim() } : undefined,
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
                text: `Added ${formatINR(amt)} via UPI. Available balance: ${formatINR(vRes.data.balance)}.`,
              });
              await Promise.all([loadWallet(), refreshMe()]);
            } catch (vErr: any) {
              setFeedback({
                type: 'err',
                text: vErr?.response?.data?.error || 'Payment verification failed.',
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
              setFeedback({ type: 'err', text: 'UPI recharge cancelled. Balance did not change.' });
              await loadWallet();
            },
          },
        });
        rzp.on('payment.failed', async () => {
          await api
            .post('/passenger/wallet/recharges/verify', {
              order_id: orderId,
              outcome: 'failed',
              failure_reason: 'UPI payment declined',
            })
            .catch(() => {});
          setPendingOrder(null);
          setFeedback({ type: 'err', text: 'UPI payment failed. Please retry.' });
          await loadWallet();
        });
        rzp.open();
      } else {
        setPendingOrder(orderSummary);
        setFeedback({
          type: 'pending',
          text:
            payChannel === 'upi_id'
              ? `UPI request sent to ${upiId.trim()}. Wallet auto-updates once approved.`
              : `UPI QR / App request created for ${formatINR(amt)}. Scan or approve below to update your wallet.`,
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

  const handleClaimPromo = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post('/wallet/promos/claim', { code: clean });
      setFeedback({
        type: 'ok',
        text: `Promo ${clean} claimed (+${formatINR(res.data.credited_inr)} Promo Balance).`,
      });
      setPromoCodeInput('');
      await Promise.all([loadWallet(), loadAll()]);
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err?.response?.data?.error || 'Could not claim promo code.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadReceipt = async (txId: number) => {
    try {
      const res = await api.get(`/wallet/transactions/${txId}/receipt`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `riderx-receipt-TX-${txId}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setFeedback({ type: 'err', text: 'Could not download transaction receipt.' });
    }
  };

  const handleCheckWithdrawals = async () => {
    try {
      await api.get('/wallet/withdrawals');
      setWithdrawalNote('Withdrawals active.');
    } catch (err: any) {
      setWithdrawalNote(
        err?.response?.data?.error ||
          'Customer wallet withdrawals are disabled under RBI PPI compliance and Razorpay Standard Checkout limits.'
      );
    }
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const summary = walletData.summary;
  const gw = walletData.gateway;

  return (
    <div className="max-w-6xl mx-auto px-2 sm:px-4 py-4 space-y-6">
      {/* Header + Quick Action Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Rider X Persistent Wallet &amp; UPI</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Bank-to-wallet UPI top-ups, automatic ride checkout, verified refunds, and monthly expenditure reports.
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <a
              href="#add-money-card"
              onClick={() => setTab('wallet')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-yellow-400 hover:bg-yellow-300 px-3 py-1.5 text-xs font-bold text-slate-900"
            >
              <PlusCircle className="w-3.5 h-3.5" /> Add Money
            </a>
            <Link
              to="/rides"
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 px-3 py-1.5 text-xs font-bold text-sky-800"
            >
              <CreditCard className="w-3.5 h-3.5" /> Pay for Ride
            </Link>
            <a
              href="#tx-history-panel"
              onClick={() => setTab('wallet')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <Receipt className="w-3.5 h-3.5 text-sky-600" /> Transaction History
            </a>
            <button
              type="button"
              onClick={() => setTab('expenses')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-800"
            >
              <BarChart3 className="w-3.5 h-3.5" /> Monthly Analytics
            </button>
          </div>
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
          { id: 'expenses', label: 'Monthly Expenses', icon: BarChart3 },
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
          {tab === 'expenses' && <MonthlyExpenseTracker />}

          {tab === 'wallet' && (
            <div className="space-y-6">
              {/* 4 Clean Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Available Cash <Wallet className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
                    {formatINR(walletData.balance)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Promo: {formatINR(walletData.promo_balance || 0)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Total Deposited <ArrowDownLeft className="w-4 h-4 text-sky-600" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-sky-700">
                    {formatINR(summary?.total_added ?? 0)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {summary?.pending_recharges_count ?? 0} pending order(s)
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    Total Spent &amp; Refunds <ArrowUpRight className="w-4 h-4 text-rose-500" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
                    {formatINR(summary?.total_spent ?? 0)}
                  </div>
                  <div className="mt-1 text-[11px] text-amber-700 font-medium">
                    Refunded: {formatINR(summary?.total_refunded ?? 0)}
                  </div>
                </div>

                <div
                  onClick={() => setTab('expenses')}
                  className="cursor-pointer rounded-xl border border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50 p-4 shadow-sm transition"
                >
                  <div className="flex items-center justify-between text-xs font-medium text-emerald-800">
                    This Month Spend <BarChart3 className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-800">
                    {formatINR(walletData.monthly_spend?.net_expenditure_inr ?? 0)}
                  </div>
                  <div className="mt-1 text-[11px] text-emerald-700">
                    {walletData.monthly_spend?.completed_rides ?? 0} rides • Open Tracker →
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Add Money via UPI Card */}
                <div id="add-money-card" className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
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
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                    >
                      {gw?.mode === 'live'
                        ? 'UPI Live'
                        : gw?.mode === 'sandbox'
                        ? 'UPI Sandbox'
                        : 'Gateway Paused'}
                    </span>
                  </div>

                  {/* Supported Payment Channels (UPI ID / QR / GPay / PhonePe / BHIM / Card / NetBanking) */}
                  <div className="grid grid-cols-4 gap-1.5 rounded-lg bg-slate-50 p-1.5 border border-slate-200">
                    {[
                      { id: 'upi_id', label: 'UPI ID', icon: Smartphone },
                      { id: 'upi_qr', label: 'UPI QR', icon: QrCode },
                      { id: 'gpay', label: 'GPay', icon: Smartphone },
                      { id: 'phonepe', label: 'PhonePe', icon: Smartphone },
                      { id: 'bhim', label: 'BHIM', icon: Smartphone },
                      { id: 'card', label: 'Card', icon: CreditCard },
                      { id: 'netbanking', label: 'NetBank', icon: Building2 },
                    ].map((opt) => {
                      const OptIcon = opt.icon;
                      const active = payChannel === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPayChannel(opt.id as PayChannelType)}
                          className={`flex items-center justify-center gap-1 rounded-md py-1.5 px-1 text-[11px] font-semibold transition ${
                            active
                              ? 'bg-white text-sky-700 border border-sky-200 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <OptIcon className="w-3 h-3 shrink-0" />
                          <span className="truncate">{opt.label}</span>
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

                    {(payChannel === 'upi_qr' ||
                      payChannel === 'gpay' ||
                      payChannel === 'phonepe' ||
                      payChannel === 'bhim') && (
                      <p className="rounded-lg bg-sky-50 border border-sky-200 p-2.5 text-xs text-sky-800">
                        Generates a UPI QR code and direct intent link for GPay, PhonePe, or BHIM. Wallet credits only after backend payment signature confirmation.
                      </p>
                    )}

                    {(payChannel === 'card' || payChannel === 'netbanking') && (
                      <p className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800">
                        Proceeds via Razorpay checkout ({payChannel === 'card' ? 'Debit / Credit Card' : 'NetBanking'}).
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={busy || !gw?.configured}
                      className="w-full rounded-lg bg-yellow-400 hover:bg-yellow-300 py-2.5 text-sm font-bold text-slate-900 flex items-center justify-center gap-2 disabled:opacity-50 transition"
                    >
                      <Smartphone className="w-4 h-4 text-amber-800" />
                      {busy
                        ? 'Creating Order...'
                        : payChannel === 'card' || payChannel === 'netbanking'
                        ? `Pay ${formatINR(Number(topupAmount || 0))} (${payChannel.toUpperCase()})`
                        : `Pay ${formatINR(Number(topupAmount || 0))} via UPI`}
                    </button>
                  </form>

                  {/* Live UPI Status & Auto-Sync Panel */}
                  {pendingOrder && (
                    <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-sky-900 flex items-center gap-1.5">
                          <RefreshCw className="w-3.5 h-3.5 text-sky-600 animate-spin" />
                          Awaiting UPI Confirmation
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

                      {upiQrDataUrl && (
                        <div className="flex flex-col items-center rounded-lg border border-sky-200 bg-white p-3 space-y-2">
                          <img
                            src={upiQrDataUrl}
                            alt="UPI Payment QR Code"
                            className="w-36 h-36 rounded"
                          />
                          {pendingOrder.upi_intent_uri && (
                            <a
                              href={pendingOrder.upi_intent_uri}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline"
                            >
                              Open UPI App <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => checkPendingUpiNow(pendingOrder.gateway_order_id)}
                        className="w-full rounded-lg border border-sky-300 bg-white py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        Check UPI Status Now (Auto-syncing)
                      </button>

                      {gw?.mode === 'sandbox' && (
                        <div className="pt-2 border-t border-sky-200 space-y-2">
                          <div className="text-[11px] font-medium text-sky-800">
                            Sandbox Test Controls (No Real Money):
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleSandboxOutcome(pendingOrder.gateway_order_id, 'paid')
                            }
                            className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-bold text-white flex items-center justify-center gap-1.5"
                          >
                            <CheckCircle2 className="w-4 h-4" /> Approve UPI Payment (Test)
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
                              Decline UPI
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
                </div>

                {/* Simple Light Transaction History */}
                <div id="tx-history-panel" className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-slate-900">Transaction History</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={txStatusFilter}
                        onChange={(e) => {
                          setTxStatusFilter(e.target.value);
                          setTxPage(1);
                        }}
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
                        onClick={() => {
                          setTxTypeFilter(f.id);
                          setTxPage(1);
                        }}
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

                  {/* Pagination */}
                  {(walletData.pagination?.total_pages ?? 1) > 1 && (
                    <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-xs text-slate-600">
                      <span>
                        Page {walletData.pagination?.page || txPage} of {walletData.pagination?.total_pages || 1} ({walletData.pagination?.total || 0} records)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={txPage <= 1}
                          onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 disabled:opacity-40"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" /> Prev
                        </button>
                        <button
                          type="button"
                          disabled={txPage >= (walletData.pagination?.total_pages || 1)}
                          onClick={() => setTxPage((p) => p + 1)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 disabled:opacity-40"
                        >
                          Next <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Promo Rewards & Withdrawal Policy Strip */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <Tag className="w-4 h-4 text-amber-600" /> Promotional Credits (Non-Withdrawable)
                    </span>
                    <span className="text-[11px] font-medium text-amber-800">
                      Max 20% discount per ride
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={promoCodeInput}
                      onChange={(e) => setPromoCodeInput(e.target.value)}
                      placeholder="Enter promo code (e.g. WELCOME50)"
                      className="flex-1 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs font-mono uppercase text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={busy || !promoCodeInput.trim()}
                      onClick={() => handleClaimPromo(promoCodeInput)}
                      className="rounded-lg bg-amber-400 hover:bg-amber-300 px-3.5 py-1.5 text-xs font-bold text-slate-900 disabled:opacity-40"
                    >
                      Claim
                    </button>
                  </div>
                  {promos.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {promos.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          disabled={busy || p.redeemed}
                          onClick={() => handleClaimPromo(p.code)}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                            p.redeemed
                              ? 'border-slate-200 bg-white text-slate-400 line-through'
                              : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                          }`}
                        >
                          {p.code} (+₹{p.amount_inr})
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Info className="w-4 h-4 text-sky-600" /> Bank Withdrawal Status
                    </span>
                    <button
                      type="button"
                      onClick={handleCheckWithdrawals}
                      className="rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                    >
                      View Regulatory Policy
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    {withdrawalNote ||
                      'Rider X Wallet balances stay permanently linked to your account for ride fares and refunds. Cash-to-bank customer withdrawals remain disabled pending RBI PPI authorization.'}
                  </p>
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
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleDownloadReceipt(selectedTx.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 border border-sky-200 hover:bg-sky-100 px-3.5 py-2 text-xs font-bold text-sky-800"
              >
                <Download className="w-3.5 h-3.5" /> Download Receipt
              </button>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="rounded-lg bg-slate-100 hover:bg-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
