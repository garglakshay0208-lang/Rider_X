import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Download,
  Printer,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { MonthlyExpenseReport, YearlyExpenseReport } from '../types';

const MONTHS = [
  { v: 1, label: 'January' },
  { v: 2, label: 'February' },
  { v: 3, label: 'March' },
  { v: 4, label: 'April' },
  { v: 5, label: 'May' },
  { v: 6, label: 'June' },
  { v: 7, label: 'July' },
  { v: 8, label: 'August' },
  { v: 9, label: 'September' },
  { v: 10, label: 'October' },
  { v: 11, label: 'November' },
  { v: 12, label: 'December' },
];

export const MonthlyExpenseTracker: React.FC = () => {
  const now = new Date();
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [viewMode, setViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [monthly, setMonthly] = useState<MonthlyExpenseReport | null>(null);
  const [yearly, setYearly] = useState<YearlyExpenseReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [err, setErr] = useState<string>('');

  const loadReports = async (y = year, m = month) => {
    setLoading(true);
    setErr('');
    try {
      const [mRes, yRes] = await Promise.all([
        api.get<MonthlyExpenseReport>('/wallet/analytics/monthly', { params: { year: y, month: m } }),
        api.get<YearlyExpenseReport>('/wallet/analytics/yearly', { params: { year: y } }),
      ]);
      setMonthly(mRes.data);
      setYearly(yRes.data);
    } catch (e: any) {
      setErr(e?.response?.data?.error || 'Could not load monthly expense tracker.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports(year, month);
  }, [year, month]);

  const handleDownloadCsv = async () => {
    try {
      const res = await api.get('/wallet/reports/monthly', {
        params: { year, month, format: 'csv' },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `riderx-expense-${year}-${String(month).padStart(2, '0')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Fallback client CSV build from state
      if (!monthly) return;
      const lines = [
        'Booking,Corridor,Method,Amount (INR),Refund (INR),Status,Timestamp',
        ...monthly.transactions.map(
          (t) =>
            `"${t.booking_code}","${t.corridor}","${t.method}",${t.amount_inr},${t.refund_inr},"${t.status}","${t.settled_at}"`
        ),
      ].join('\n');
      const blob = new Blob([lines], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `riderx-expense-${year}-${String(month).padStart(2, '0')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        Calculating settled travel expenses...
      </div>
    );
  }

  if (err) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        {err}
      </div>
    );
  }

  const maxWeekly = Math.max(1, ...(monthly?.weekly_breakdown || []).map((w) => w.spent_inr));
  const maxTrend = Math.max(1, ...(monthly?.monthly_trends || []).map((t) => t.net_inr));
  const maxYearly = Math.max(1, ...(yearly?.months || []).map((m) => m.net_inr));

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <Calendar className="w-5 h-5 text-sky-600" />
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900"
          >
            {MONTHS.map((m) => (
              <option key={m.v} value={m.v}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900"
          >
            {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(['monthly', 'yearly'] as const).map((vm) => (
              <button
                key={vm}
                type="button"
                onClick={() => setViewMode(vm)}
                className={`rounded-md px-3 py-1 text-xs font-semibold capitalize ${
                  viewMode === vm
                    ? 'bg-white text-sky-700 border border-sky-200 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {vm} View
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Download className="w-4 h-4 text-sky-600" /> Download Monthly CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-yellow-400 hover:bg-yellow-300 px-3.5 py-2 text-xs font-bold text-slate-900"
          >
            <Printer className="w-4 h-4 text-amber-900" /> Print / Save PDF
          </button>
        </div>
      </div>

      {viewMode === 'monthly' && monthly && (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium text-slate-500">Gross Ride Payments</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900">
                {formatINR(monthly.summary.gross_ride_payments_inr)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {monthly.summary.completed_rides} settled payment(s)
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium text-slate-500 flex items-center justify-between">
                Refunds Received <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-amber-700">
                {formatINR(monthly.summary.refunds_received_inr)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Credited back cleanly</div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
              <div className="text-xs font-semibold text-emerald-700 flex items-center justify-between">
                Net Travel Spend <Wallet className="w-3.5 h-3.5 text-emerald-600" />
              </div>
              <div className="mt-1 font-mono text-2xl font-extrabold text-emerald-800">
                {formatINR(monthly.summary.net_expenditure_inr)}
              </div>
              <div className="text-[11px] text-emerald-700 mt-1">{monthly.period.label}</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium text-slate-500">Average Ride Spend</div>
              <div className="mt-1 font-mono text-2xl font-bold text-sky-700">
                {formatINR(monthly.summary.average_per_ride_inr)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Per completed payment</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium text-slate-500 flex items-center justify-between">
                vs {monthly.comparison.label}
                {monthly.comparison.delta_inr > 0 ? (
                  <TrendingUp className="w-4 h-4 text-rose-500" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-emerald-600" />
                )}
              </div>
              <div
                className={`mt-1 font-mono text-xl font-bold ${
                  monthly.comparison.delta_inr > 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {monthly.comparison.delta_inr > 0 ? '+' : ''}
                {formatINR(monthly.comparison.delta_inr)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Prior: {formatINR(monthly.comparison.net_expenditure_inr)} ({monthly.comparison.delta_pct}%)
              </div>
            </div>
          </div>

          {/* Weekly Breakdown + Payment Method Split */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">Weekly Expenditure Breakdown</h3>
              {monthly.weekly_breakdown.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No settled ride payments during {monthly.period.label}.
                </p>
              ) : (
                <div className="space-y-3">
                  {monthly.weekly_breakdown.map((w) => {
                    const pct = Math.max(8, Math.round((w.spent_inr / maxWeekly) * 100));
                    return (
                      <div key={w.week} className="space-y-1 text-xs">
                        <div className="flex justify-between font-medium text-slate-700">
                          <span>
                            {w.label} ({w.rides} rides)
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            {formatINR(w.spent_inr)}
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-sky-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">Payment Method Breakdown</h3>
              {monthly.payment_method_breakdown.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Payment method distribution appears after settled rides.
                </p>
              ) : (
                <div className="space-y-3">
                  {monthly.payment_method_breakdown.map((pm) => (
                    <div key={pm.method} className="space-y-1 text-xs">
                      <div className="flex justify-between font-medium text-slate-700">
                        <span className="uppercase font-semibold">
                          {pm.method} ({pm.rides} rides)
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatINR(pm.total_inr)} ({pm.share_pct}%)
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-400"
                          style={{ width: `${Math.max(5, pm.share_pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 6-Month Spending Trend + Daily Spend History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">6-Month Net Spend Trend</h3>
              <div className="grid grid-cols-6 gap-2 items-end h-40 pt-4 border-b border-slate-200">
                {monthly.monthly_trends.map((t) => {
                  const pct = t.net_inr > 0 ? Math.max(12, Math.round((t.net_inr / maxTrend) * 100)) : 4;
                  return (
                    <div key={t.label} className="flex flex-col items-center justify-end h-full">
                      <div className="text-[10px] font-mono font-semibold text-sky-700 mb-1">
                        {t.net_inr > 0 ? formatINR(t.net_inr) : '₹0'}
                      </div>
                      <div
                        className="w-full max-w-[36px] rounded-t-md bg-yellow-400"
                        style={{ height: `${pct}%` }}
                      />
                      <div className="text-[11px] font-medium text-slate-600 mt-1.5">
                        {t.label.split(' ')[0]}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">Daily Expenditure History</h3>
              {monthly.daily_history.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">No daily spend entries this month.</p>
              ) : (
                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {monthly.daily_history.map((d) => (
                    <div key={d.date} className="py-2 flex items-center justify-between">
                      <span className="font-mono text-slate-700">{d.date}</span>
                      <span className="text-slate-500">{d.rides} ride(s)</span>
                      <span className="font-mono font-bold text-slate-900">{formatINR(d.spent_inr)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Itemized Settled Ride Payments Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Settled Ride Payments — {monthly.period.label}
              </h3>
              <span className="text-xs text-slate-500">Excludes pending or failed attempts</span>
            </div>
            {monthly.transactions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No completed ride payments recorded for {monthly.period.label}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">Booking</th>
                      <th className="px-4 py-2.5">Corridor</th>
                      <th className="px-4 py-2.5">Method</th>
                      <th className="px-4 py-2.5">Amount</th>
                      <th className="px-4 py-2.5">Refund</th>
                      <th className="px-4 py-2.5">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {monthly.transactions.map((t) => (
                      <tr key={t.payment_id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono font-semibold text-sky-700">
                          {t.booking_code}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800">{t.corridor}</td>
                        <td className="px-4 py-2.5 uppercase font-semibold text-slate-700">
                          {t.method}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-900">
                          {formatINR(t.amount_inr)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-amber-700">
                          {t.refund_inr > 0 ? formatINR(t.refund_inr) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {formatDateTime(t.settled_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {viewMode === 'yearly' && yearly && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Yearly Travel Expenditure — {yearly.year}
              </h3>
              <p className="text-xs text-slate-500">
                Gross: {formatINR(yearly.summary.gross_ride_payments_inr)} • Refunds:{' '}
                {formatINR(yearly.summary.refunds_received_inr)} • Net:{' '}
                <strong className="text-emerald-700">
                  {formatINR(yearly.summary.net_expenditure_inr)}
                </strong>{' '}
                ({yearly.summary.completed_rides} rides)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {yearly.months.map((m) => {
              const barPct = m.net_inr > 0 ? Math.max(10, Math.round((m.net_inr / maxYearly) * 100)) : 0;
              return (
                <div
                  key={m.month}
                  onClick={() => {
                    setMonth(m.month);
                    setViewMode('monthly');
                  }}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 hover:bg-sky-50 p-3 space-y-1.5 transition"
                >
                  <div className="text-xs font-bold text-slate-800">{m.label.split(' ')[0]}</div>
                  <div className="font-mono text-sm font-bold text-sky-700">
                    {formatINR(m.net_inr)}
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-500"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500">{m.rides} ride(s)</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
