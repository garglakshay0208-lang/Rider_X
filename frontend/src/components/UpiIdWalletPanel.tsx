import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  PlusCircle,
  QrCode,
  RefreshCw,
  Send,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { UpiWalletData, UpiWalletTx } from '../types';

const PRESET_AMOUNTS = [100, 500, 1000, 2000];
const UPI_HANDLES = ['@okicici', '@oksbi', '@ybl', '@paytm', '@riderx'];
const RECENT_UPI_STORAGE_KEY = 'riderx_recent_upi_wallets';

export const UpiIdWalletPanel: React.FC<{ defaultName?: string }> = ({ defaultName = '' }) => {
  const [upiInput, setUpiInput] = useState<string>('');
  const [holderName, setHolderName] = useState<string>(defaultName);
  const [recentUpis, setRecentUpis] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_UPI_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [walletData, setWalletData] = useState<UpiWalletData | null>(null);
  const [receiveQrUrl, setReceiveQrUrl] = useState<string>('');
  const [orderQrUrl, setOrderQrUrl] = useState<string>('');
  const [pendingOrder, setPendingOrder] = useState<{
    order_id: string;
    amount: number;
    upi_intent_uri: string;
  } | null>(null);

  const [topupAmount, setTopupAmount] = useState<string>('500');
  const [payAmount, setPayAmount] = useState<string>('150');
  const [payNote, setPayNote] = useState<string>('Ride payment from UPI Wallet');
  const [txFilter, setTxFilter] = useState<'all' | 'credit' | 'debit' | 'pending'>('all');

  const [busy, setBusy] = useState<boolean>(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'pending' | 'err'; text: string } | null>(null);

  const saveRecentUpi = (vpa: string) => {
    const next = [vpa, ...recentUpis.filter((x) => x !== vpa)].slice(0, 6);
    setRecentUpis(next);
    try {
      localStorage.setItem(RECENT_UPI_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const applySuffix = (suffix: string) => {
    const clean = upiInput.trim();
    const base = clean.includes('@') ? clean.split('@')[0] : clean;
    setUpiInput((base || 'yourname') + suffix);
  };

  const loadWalletForUpi = async (vpa: string) => {
    const res = await api.get<UpiWalletData>('/upi-wallet', { params: { upi_id: vpa } });
    setWalletData(res.data);
    if (!pendingOrder && res.data.pending_orders?.length) {
      const p = res.data.pending_orders[0];
      setPendingOrder({
        order_id: p.order_id,
        amount: p.amount,
        upi_intent_uri: p.upi_intent_uri,
      });
    }
  };

  const handleCreateOrOpen = async (e?: React.FormEvent, targetUpi?: string) => {
    if (e) e.preventDefault();
    const cleanUpi = (targetUpi ?? upiInput).trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,}@[a-z]{2,}$/.test(cleanUpi)) {
      setMsg({ type: 'err', text: 'Enter a valid UPI ID (example: rahul@okicici).' });
      return;
    }
    setBusy(true);
    setMsg(null);
    setPendingOrder(null);
    try {
      const res = await api.post<UpiWalletData>('/upi-wallet/create', {
        upi_id: cleanUpi,
        holder_name: holderName.trim(),
      });
      setUpiInput(cleanUpi);
      setWalletData(res.data);
      saveRecentUpi(cleanUpi);
      if (res.data.pending_orders?.length) {
        const p = res.data.pending_orders[0];
        setPendingOrder({
          order_id: p.order_id,
          amount: p.amount,
          upi_intent_uri: p.upi_intent_uri,
        });
      }
      setMsg({
        type: 'ok',
        text: res.data.created
          ? `Created new UPI Wallet for ${cleanUpi} (Balance: ₹0.00).`
          : `Opened UPI Wallet for ${cleanUpi} (${formatINR(res.data.wallet.balance)}).`,
      });
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Could not create UPI wallet.' });
    } finally {
      setBusy(false);
    }
  };

  // Sky-blue (#0369a1) receive QR for this UPI ID Wallet (no black foreground!)
  useEffect(() => {
    const uri = walletData?.wallet?.receive_qr_uri;
    if (!uri) {
      setReceiveQrUrl('');
      return;
    }
    QRCode.toDataURL(uri, {
      width: 152,
      margin: 1,
      color: { dark: '#0369a1', light: '#ffffff' },
    })
      .then(setReceiveQrUrl)
      .catch(() => setReceiveQrUrl(''));
  }, [walletData?.wallet?.receive_qr_uri]);

  // Sky-blue QR for active add-money order
  useEffect(() => {
    if (!pendingOrder?.upi_intent_uri) {
      setOrderQrUrl('');
      return;
    }
    QRCode.toDataURL(pendingOrder.upi_intent_uri, {
      width: 168,
      margin: 1,
      color: { dark: '#0369a1', light: '#ffffff' },
    })
      .then(setOrderQrUrl)
      .catch(() => setOrderQrUrl(''));
  }, [pendingOrder?.upi_intent_uri, pendingOrder?.order_id]);

  // Auto-sync wallet balance when checking while a UPI order is pending
  useEffect(() => {
    if (!pendingOrder || !walletData?.wallet?.upi_id) return;
    const upiId = walletData.wallet.upi_id;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.get(`/upi-wallet/recharges/${pendingOrder.order_id}/status`);
        const st = res.data.status;
        if (st && st !== 'pending') {
          setPendingOrder(null);
          if (st === 'paid') {
            setMsg({
              type: 'ok',
              text: `UPI verified (${res.data.payment_id || pendingOrder.order_id})! Balance updated to ${formatINR(res.data.balance)}.`,
            });
          } else {
            setMsg({ type: 'err', text: `UPI recharge ${st}. Balance did not change.` });
          }
          await loadWalletForUpi(upiId);
        }
      } catch {
        // retry cleanly
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [pendingOrder?.order_id, walletData?.wallet?.upi_id]);

  const handleStartAddMoney = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walletData) return;
    const amt = Number(topupAmount);
    if (!Number.isFinite(amt) || amt < 1 || amt > 50000) {
      setMsg({ type: 'err', text: 'Enter an amount between ₹1 and ₹50,000.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/upi-wallet/recharges', {
        upi_id: walletData.wallet.upi_id,
        amount: amt,
      });
      setPendingOrder({
        order_id: res.data.order_id,
        amount: amt,
        upi_intent_uri: res.data.upi_intent_uri,
      });
      setMsg({
        type: 'pending',
        text: `UPI request for ${formatINR(amt)} created for ${walletData.wallet.upi_id}. Auto-updating once paid.`,
      });
      await loadWalletForUpi(walletData.wallet.upi_id);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Could not start UPI deposit.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxOutcome = async (outcome: 'paid' | 'failed' | 'cancelled') => {
    if (!pendingOrder || !walletData) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/upi-wallet/recharges/sandbox-complete', {
        order_id: pendingOrder.order_id,
        outcome,
      });
      setPendingOrder(null);
      if (res.data.status === 'paid') {
        setMsg({
          type: 'ok',
          text: `Added ${formatINR(pendingOrder.amount)} to ${walletData.wallet.upi_id}. Balance: ${formatINR(res.data.balance)}.`,
        });
      } else {
        setMsg({ type: 'err', text: `UPI order ${res.data.status}. No funds added.` });
      }
      await loadWalletForUpi(walletData.wallet.upi_id);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Could not update UPI order.' });
    } finally {
      setBusy(false);
    }
  };

  const handlePayFromUpiWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walletData) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMsg({ type: 'err', text: 'Enter a valid payment amount greater than ₹0.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/upi-wallet/pay', {
        upi_id: walletData.wallet.upi_id,
        amount: amt,
        note: payNote.trim() || `Paid from ${walletData.wallet.upi_id}`,
      });
      setWalletData(res.data);
      setMsg({
        type: 'ok',
        text: `Paid ${formatINR(amt)} from ${walletData.wallet.upi_id} (Ref: ${res.data.payment_ref}). Remaining balance: ${formatINR(res.data.wallet.balance)}.`,
      });
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Payment failed.' });
    } finally {
      setBusy(false);
    }
  };

  const filteredTxs: UpiWalletTx[] = (walletData?.transactions || []).filter((t) => {
    if (txFilter === 'all') return true;
    if (txFilter === 'pending') return t.status === 'pending';
    if (txFilter === 'credit') return t.tx_type === 'topup' || t.tx_type === 'credit';
    if (txFilter === 'debit') return t.tx_type === 'debit';
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Create / Open Wallet for UPI ID Card */}
      <div className="rounded-xl border border-sky-200 bg-white p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-sky-600" />
              Create or Open Wallet by UPI ID
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Enter only a UPI ID to create or open its persistent Rider X wallet balance.
            </p>
          </div>
          {walletData && (
            <span className="rounded-md bg-sky-50 border border-sky-200 px-3 py-1 text-xs font-mono font-bold text-sky-800">
              Active: {walletData.wallet.upi_id}
            </span>
          )}
        </div>

        <form onSubmit={(e) => handleCreateOrOpen(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600">UPI ID *</label>
            <input
              type="text"
              value={upiInput}
              onChange={(e) => setUpiInput(e.target.value)}
              placeholder="rahul@okicici"
              required
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-4 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600">Wallet Name (Optional)</label>
            <input
              type="text"
              value={holderName}
              onChange={(e) => setHolderName(e.target.value)}
              placeholder="Rahul Sharma"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-yellow-400 hover:bg-yellow-300 py-2.5 px-4 text-sm font-bold text-slate-900 disabled:opacity-50 transition"
            >
              {busy ? 'Opening...' : 'Create / Open Wallet'}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Quick handles:</span>
          {UPI_HANDLES.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => applySuffix(h)}
              className="rounded-md border border-slate-200 bg-slate-50 hover:bg-sky-50 px-2.5 py-1 font-medium text-sky-700"
            >
              {h}
            </button>
          ))}
        </div>

        {recentUpis.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500">Recent UPI Wallets:</span>
            {recentUpis.map((vpa) => (
              <button
                key={vpa}
                type="button"
                onClick={() => handleCreateOrOpen(undefined, vpa)}
                className={`rounded-md border px-2.5 py-1 font-mono font-semibold transition ${
                  walletData?.wallet.upi_id === vpa
                    ? 'border-sky-400 bg-sky-50 text-sky-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {vpa}
              </button>
            ))}
          </div>
        )}
      </div>

      {msg && (
        <div
          className={`p-3.5 rounded-xl text-sm font-medium border ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : msg.type === 'pending'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {walletData && (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-emerald-800">
                UPI Wallet Balance <Wallet className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-1.5 font-mono text-2xl font-extrabold text-emerald-900">
                {formatINR(walletData.wallet.balance)}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-emerald-700">
                <span className="font-mono truncate">{walletData.wallet.upi_id}</span>
                <button
                  type="button"
                  onClick={() => loadWalletForUpi(walletData.wallet.upi_id)}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <RefreshCw className="w-3 h-3" /> Sync
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                Total Added via UPI <ArrowDownLeft className="w-4 h-4 text-sky-600" />
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-sky-700">
                {formatINR(walletData.wallet.total_added)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {walletData.gateway.mode === 'live' ? 'Razorpay UPI Live' : 'UPI Sandbox Mode'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                Total Spent <ArrowUpRight className="w-4 h-4 text-rose-500" />
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
                {formatINR(walletData.wallet.total_spent)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {walletData.wallet.holder_name || 'Direct UPI Wallet'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Add Money + Pay Panel */}
            <div className="lg:col-span-5 space-y-5">
              {/* Add Money Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <PlusCircle className="w-4 h-4 text-amber-500" /> Add Money to {walletData.wallet.upi_id}
                </h3>

                <div className="grid grid-cols-4 gap-2">
                  {PRESET_AMOUNTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setTopupAmount(String(p))}
                      className={`py-2 rounded-lg text-xs font-bold border transition ${
                        Number(topupAmount) === p
                          ? 'bg-yellow-400 text-slate-900 border-yellow-500'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      ₹{p.toLocaleString('en-IN')}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleStartAddMoney} className="space-y-3">
                  <input
                    type="number"
                    min={1}
                    max={50000}
                    step="0.01"
                    value={topupAmount}
                    onChange={(e) => setTopupAmount(e.target.value)}
                    placeholder="Enter amount ₹"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={busy || !walletData.gateway.configured}
                    className="w-full rounded-lg bg-yellow-400 hover:bg-yellow-300 py-2.5 text-sm font-bold text-slate-900 disabled:opacity-50"
                  >
                    Add {formatINR(Number(topupAmount || 0))} via UPI
                  </button>
                </form>

                {pendingOrder ? (
                  <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs font-bold text-sky-900">
                      <span className="flex items-center gap-1.5">
                        <RefreshCw className="w-3.5 h-3.5 text-sky-600 animate-spin" />
                        Waiting for UPI Payment
                      </span>
                      <span className="font-mono">{formatINR(pendingOrder.amount)}</span>
                    </div>
                    {orderQrUrl && (
                      <div className="flex flex-col items-center rounded-lg border border-sky-200 bg-white p-3 space-y-1.5">
                        <img src={orderQrUrl} alt="UPI Deposit QR" className="w-36 h-36" />
                        <a
                          href={pendingOrder.upi_intent_uri}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline"
                        >
                          Open UPI App <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                    {walletData.gateway.mode === 'sandbox' && (
                      <div className="space-y-2 pt-1 border-t border-sky-200">
                        <div className="text-[11px] font-medium text-sky-800">
                          Sandbox Test Verification:
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSandboxOutcome('paid')}
                          className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-bold text-white flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2 className="w-4 h-4" /> Approve UPI Payment (Test)
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSandboxOutcome('failed')}
                            className="rounded-lg border border-rose-200 bg-white py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSandboxOutcome('cancelled')}
                            className="rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  receiveQrUrl && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center gap-3">
                      <img src={receiveQrUrl} alt="Wallet Receive UPI QR" className="w-20 h-20 rounded bg-white p-1 border border-slate-200" />
                      <div className="text-xs text-slate-600 space-y-1">
                        <div className="font-bold text-slate-800 flex items-center gap-1">
                          <QrCode className="w-3.5 h-3.5 text-sky-600" /> UPI Wallet QR
                        </div>
                        <p className="text-[11px]">
                          Linked handle <strong className="font-mono text-sky-700">{walletData.wallet.upi_id}</strong> ready for deposits.
                        </p>
                      </div>
                    </div>
                  )
                )}
              </div>

              {/* Pay from UPI Wallet Card */}
              <form
                onSubmit={handlePayFromUpiWallet}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm"
              >
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Send className="w-4 h-4 text-sky-600" /> Pay from UPI Wallet
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    min={1}
                    max={50000}
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="Amount ₹"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                  <input
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder="Purpose / booking ref"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 py-2 text-xs font-bold text-sky-800 disabled:opacity-50"
                >
                  Pay {formatINR(Number(payAmount || 0))} using Wallet
                </button>
              </form>
            </div>

            {/* Transaction Ledger for Active UPI ID */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  UPI Wallet Transactions ({filteredTxs.length})
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'credit', label: 'Added' },
                    { id: 'debit', label: 'Paid' },
                    { id: 'pending', label: 'Pending' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTxFilter(f.id as typeof txFilter)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition ${
                        txFilter === f.id
                          ? 'bg-sky-100 text-sky-800 border-sky-300'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTxs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-12 text-center space-y-2">
                  <Clock className="w-7 h-7 text-amber-500 mx-auto" />
                  <div className="text-sm font-semibold text-slate-800">No UPI wallet transactions yet</div>
                  <p className="text-xs text-slate-500">
                    Add money via UPI to see credits and payments here.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-y border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">Date &amp; ID</th>
                        <th className="py-2.5 px-3">Description</th>
                        <th className="py-2.5 px-3">Amount</th>
                        <th className="py-2.5 px-3">Balance</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredTxs.map((t) => {
                        const isDebit = t.tx_type === 'debit';
                        return (
                          <tr key={t.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-mono font-semibold text-sky-700">UPI-{t.id}</div>
                              <div className="text-[11px] text-slate-500">{formatDateTime(t.created_at)}</div>
                            </td>
                            <td className="py-2.5 px-3 text-slate-700 max-w-[210px] truncate">{t.description}</td>
                            <td
                              className={`py-2.5 px-3 font-mono font-bold whitespace-nowrap ${
                                t.status !== 'completed'
                                  ? 'text-slate-500'
                                  : isDebit
                                  ? 'text-rose-600'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {isDebit ? '-' : '+'}
                              {formatINR(t.amount)}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                              {formatINR(t.balance_after)}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                                  t.status === 'completed'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : t.status === 'pending'
                                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                                }`}
                              >
                                {t.status}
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
        </>
      )}
    </div>
  );
};
