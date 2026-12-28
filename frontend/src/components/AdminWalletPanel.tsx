import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, ShieldAlert, Wallet } from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';

interface AdminWalletTx {
  id: number;
  user_id: number;
  user_name: string;
  user_email: string;
  tx_type: string;
  category: string;
  balance_bucket: string;
  status: string;
  amount: number;
  balance_after: number;
  description: string;
  gateway_ref: string;
  booking_code: string;
  created_at: string;
}

interface ReconcileReport {
  reconciled_wallets: number;
  discrepancy_count: number;
  discrepancies: {
    wallet_id: number;
    user_id: number;
    email: string;
    wallet_balance_paise: number;
    ledger_net_paise: number;
    drift_paise: number;
  }[];
  gateway_recharges: Record<string, { count: number; total_inr: number }>;
}

export const AdminWalletPanel: React.FC = () => {
  const [txs, setTxs] = useState<AdminWalletTx[]>([]);
  const [reconcile, setReconcile] = useState<ReconcileReport | null>(null);
  const [adjUserId, setAdjUserId] = useState('');
  const [adjBucket, setAdjBucket] = useState<'cash' | 'promo'>('cash');
  const [adjDir, setAdjDir] = useState<'credit' | 'debit'>('credit');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [refBookingId, setRefBookingId] = useState('');
  const [refReason, setRefReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadFinance = async () => {
    try {
      const [tRes, rRes] = await Promise.all([
        api.get('/admin/wallet/transactions'),
        api.get('/admin/wallet/reconcile'),
      ]);
      setTxs(tRes.data.transactions || []);
      setReconcile(rRes.data);
    } catch {
      // Optional on static demo host
    }
  };

  useEffect(() => {
    loadFinance();
  }, []);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post('/admin/wallet/adjust', {
        user_id: Number(adjUserId),
        bucket: adjBucket,
        direction: adjDir,
        amount: Number(adjAmount),
        reason: adjReason.trim(),
      });
      setMsg({
        ok: true,
        text: `Audited adjustment TX-${res.data.tx_id} recorded. Cash: ${formatINR(res.data.balance)} • Promo: ${formatINR(res.data.promo_balance)}.`,
      });
      setAdjAmount('');
      setAdjReason('');
      await loadFinance();
    } catch (err: any) {
      setMsg({ ok: false, text: err?.response?.data?.error || 'Adjustment failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRefundBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.post(`/admin/refunds/${Number(refBookingId)}`, {
        reason: refReason.trim(),
      });
      setMsg({
        ok: true,
        text: `Controlled refund #${res.data.refund_id} credited ${formatINR(res.data.refund_inr)} cleanly.`,
      });
      setRefBookingId('');
      setRefReason('');
      await loadFinance();
    } catch (err: any) {
      setMsg({ ok: false, text: err?.response?.data?.error || 'Controlled refund rejected.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-5 border-t border-slate-800 space-y-5 bg-slate-950/40">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Wallet className="w-4 h-4 text-amber-400" />
            Wallet Reconciliation, Audited Adjustments &amp; Controlled Refunds
          </h3>
          <p className="text-xs text-slate-400">
            Requires Finance/Super Admin RBAC + recent MFA (&le;5 min). Every action writes immutable audit logs.
          </p>
        </div>
        <button
          type="button"
          onClick={loadFinance}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:text-white"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Run Reconciliation
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            msg.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      {reconcile && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-slate-400">Wallets Reconciled</div>
            <div className="mt-1 font-mono text-xl font-bold text-white">{reconcile.reconciled_wallets}</div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-slate-400">Ledger Discrepancies</div>
            <div
              className={`mt-1 font-mono text-xl font-bold ${
                reconcile.discrepancy_count === 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {reconcile.discrepancy_count}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-slate-400">Settled / Pending Recharges</div>
            <div className="mt-1 font-mono text-sm font-bold text-cyan-300">
              Paid: {reconcile.gateway_recharges?.paid?.count ?? 0} • Pending:{' '}
              {reconcile.gateway_recharges?.pending?.count ?? 0} • Failed:{' '}
              {reconcile.gateway_recharges?.failed?.count ?? 0}
            </div>
          </div>
        </div>
      )}

      {reconcile && reconcile.discrepancy_count > 0 && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          Warning: {reconcile.discrepancy_count} wallet(s) show ledger drift. Inspect before settling payouts.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form onSubmit={handleAdjust} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5 text-xs">
          <div className="font-bold text-slate-200">Audited Wallet Adjustment</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <input
              type="number"
              required
              placeholder="User ID"
              value={adjUserId}
              onChange={(e) => setAdjUserId(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
            <select
              value={adjBucket}
              onChange={(e) => setAdjBucket(e.target.value as 'cash' | 'promo')}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value="cash">Cash</option>
              <option value="promo">Promo</option>
            </select>
            <select
              value={adjDir}
              onChange={(e) => setAdjDir(e.target.value as 'credit' | 'debit')}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value="credit">Credit</option>
              <option value="debit">Debit</option>
            </select>
            <input
              type="number"
              step="0.01"
              required
              placeholder="INR"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
          </div>
          <input
            required
            placeholder="Mandatory audit reason (min 5 chars)"
            value={adjReason}
            onChange={(e) => setAdjReason(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-amber-500 px-3.5 py-1.5 font-bold text-slate-950 disabled:opacity-50"
          >
            Record Audited Adjustment
          </button>
        </form>

        <form onSubmit={handleRefundBooking} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5 text-xs">
          <div className="font-bold text-slate-200 flex items-center gap-1.5">
            <RotateCcw className="w-3.5 h-3.5 text-cyan-400" /> Controlled Dispute Refund
          </div>
          <input
            type="number"
            required
            placeholder="Booking ID (integer)"
            value={refBookingId}
            onChange={(e) => setRefBookingId(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
          />
          <input
            required
            placeholder="Approved refund justification (min 5 chars)"
            value={refReason}
            onChange={(e) => setRefReason(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-cyan-500 px-3.5 py-1.5 font-bold text-slate-950 disabled:opacity-50"
          >
            Issue Controlled Refund (Duplicate-Safe)
          </button>
        </form>
      </div>

      {txs.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900 text-slate-400 uppercase border-b border-slate-800">
              <tr>
                <th className="px-3 py-2.5">TX ID</th>
                <th className="px-3 py-2.5">User</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Amount</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {txs.slice(0, 20).map((t) => (
                <tr key={t.id} className="hover:bg-slate-900/40">
                  <td className="px-3 py-2 font-mono text-cyan-300">TX-{t.id}</td>
                  <td className="px-3 py-2 text-white">
                    {t.user_name} <span className="text-slate-500">(#{t.user_id})</span>
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {t.category} ({t.balance_bucket})
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-emerald-300">
                    {t.tx_type === 'debit' ? '-' : '+'}
                    {formatINR(t.amount)}
                  </td>
                  <td className="px-3 py-2 uppercase text-[10px] font-bold text-slate-200">{t.status}</td>
                  <td className="px-3 py-2 text-slate-400">{formatDateTime(t.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
