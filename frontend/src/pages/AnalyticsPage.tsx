import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, Route, Sparkles, TrendingUp, Wallet } from 'lucide-react';
import { api, formatINR } from '../api';
import { MonthlyExpenseTracker } from '../components/MonthlyExpenseTracker';
import { ExpenseAnalytics } from '../types';

export const AnalyticsPage: React.FC = () => {
  const [data, setData] = useState<ExpenseAnalytics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/analytics/expenses')
      .then((res) => setData(res.data))
      .finally(() => setLoading(false));
  }, []);

  const maxMonthly = Math.max(1, ...(data?.monthly || []).map((m) => m.spent));
  const maxRoute = Math.max(1, ...(data?.by_route || []).map((r) => r.spent));
  const totalVehicleSpend = Math.max(1, (data?.by_vehicle || []).reduce((acc, v) => acc + v.spent, 0));

  return (
    <div className="max-w-6xl mx-auto px-2 sm:px-4 py-4 space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
          <BarChart3 className="h-6 w-6 text-sky-600" />
          Monthly Travel Expense Tracker &amp; Route Intelligence
        </h1>
        <p className="text-sm text-slate-600">
          Track monthly &amp; yearly settled ride payments, refunds, downloadable reports, and corridor-wise fare savings.
        </p>
      </div>

      {/* Authoritative Monthly & Yearly Travel Expense Tracker */}
      <MonthlyExpenseTracker />

      {loading || !data ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading corridor &amp; vehicle insights...
        </div>
      ) : (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                All-Time Completed Spend <Wallet className="h-4 w-4 text-sky-600" />
              </div>
              <div className="mt-2 font-mono text-2xl font-extrabold text-slate-900">
                {formatINR(data.summary.total_spent)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Across {data.summary.completed_rides} completed trips
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                Average Trip Fare <TrendingUp className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 font-mono text-2xl font-extrabold text-emerald-700">
                {formatINR(data.summary.avg_fare)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {Number(data.summary.total_km).toFixed(1)} total km travelled
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500 flex items-center justify-between">
                AI Route Fare Saved <Sparkles className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-2 font-mono text-2xl font-extrabold text-sky-700">
                {formatINR(data.ai_insights.estimated_fare_saved || 0)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {data.ai_insights.estimated_minutes_saved || 0} mins saved avoiding bottlenecks
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                Corridors Analyzed <Route className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-2 font-mono text-2xl font-extrabold text-slate-900">
                {data.by_route.length}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Avg pace across completed trips
              </div>
            </div>
          </div>

          {/* Monthly Spend Bar Chart + Vehicle Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold text-slate-900 mb-4">Trip Fare History by Month</h2>
              {data.monthly.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 space-y-2">
                  <div className="text-sm font-bold text-slate-900">No completed spend recorded yet</div>
                  <p className="max-w-md text-xs text-slate-600">
                    Complete your first trip to track monthly expenditure bars, vehicle cost shares, and corridor savings.
                  </p>
                  <Link
                    to="/book"
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-yellow-400 hover:bg-yellow-300 px-4 py-2 text-xs font-bold text-slate-900"
                  >
                    Plan First Ride <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="flex items-end gap-4 h-60 pt-6 pb-2 border-b border-slate-200">
                  {data.monthly.map((m) => {
                    const pct = Math.max(10, Math.round((m.spent / maxMonthly) * 100));
                    return (
                      <div key={m.month_key} className="flex-1 flex flex-col items-center h-full justify-end group">
                        <div className="mb-1.5 font-mono text-[11px] font-bold text-sky-700">
                          {formatINR(m.spent)}
                        </div>
                        <div
                          className="w-full max-w-[54px] rounded-t-md bg-sky-500 transition-opacity group-hover:opacity-85"
                          style={{ height: `${pct}%` }}
                        />
                        <div className="mt-2 text-xs font-semibold text-slate-700">{m.month_label}</div>
                        <div className="text-[10px] text-slate-500">{m.trips} trips</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold text-slate-900 mb-4">Spend by Vehicle Tier</h2>
              {data.by_vehicle.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-800">Vehicle breakdown awaits trips</div>
                  <p className="text-[11px] text-slate-600">
                    Spend shares across Moto Bike, Auto, EV, and Cars appear after your first completed ride.
                  </p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {data.by_vehicle.map((v) => {
                    const share = Math.round((v.spent / totalVehicleSpend) * 100);
                    return (
                      <div key={v.vehicle_name}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-slate-800">
                            {v.vehicle_name} <span className="text-slate-500">({v.trips} rides)</span>
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            {formatINR(v.spent)} ({share}%)
                          </span>
                        </div>
                        <div className="h-2 rounded bg-slate-100 overflow-hidden">
                          <div className="h-full rounded bg-sky-500" style={{ width: `${share}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Route-Wise Spend Breakdown */}
          {data.by_route.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold text-slate-900 mb-4">Route-Wise Expense Breakdown</h2>
              <div className="space-y-3">
                {data.by_route.map((r, i) => {
                  const pct = Math.max(8, Math.round((r.spent / maxRoute) * 100));
                  return (
                    <div
                      key={`${r.corridor}-${i}`}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">{r.corridor}</div>
                          <div className="text-xs text-slate-600">
                            Route: {r.route_name} • Avg {Number(r.avg_km).toFixed(1)} km •{' '}
                            {Math.round(r.avg_min)} min • {r.trips} trip(s)
                          </div>
                        </div>
                        <div className="font-mono text-base font-extrabold text-emerald-700">
                          {formatINR(r.spent)}
                        </div>
                      </div>
                      <div className="h-2 rounded bg-slate-200 overflow-hidden">
                        <div className="h-full rounded bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
