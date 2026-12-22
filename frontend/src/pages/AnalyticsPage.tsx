import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, Compass, Route, Sparkles, TrendingUp, Wallet } from 'lucide-react';
import { api, formatINR } from '../api';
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

  if (loading || !data) {
    return (
      <div className="glass-card rounded-2xl p-12 text-center text-slate-400">
        Loading expense analytics...
      </div>
    );
  }

  const maxMonthly = Math.max(1, ...data.monthly.map((m) => m.spent));
  const maxRoute = Math.max(1, ...data.by_route.map((r) => r.spent));
  const totalVehicleSpend = Math.max(1, data.by_vehicle.reduce((acc, v) => acc + v.spent, 0));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
          <BarChart3 className="h-6 w-6 text-cyan-400" />
          Expense Analytics & Route Spend Intelligence
        </h1>
        <p className="text-sm text-slate-400">
          Track total commute spending, monthly trends, route-wise expenditure, and AI-driven fare savings.
        </p>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs font-semibold text-slate-400 flex items-center justify-between">
            Total Ride Spend <Wallet className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">
            {formatINR(data.summary.total_spent)}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            Across {data.summary.completed_rides} completed trips
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs font-semibold text-slate-400 flex items-center justify-between">
            Average Trip Fare <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-emerald-400">
            {formatINR(data.summary.avg_fare)}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {Number(data.summary.total_km).toFixed(1)} total km travelled
          </div>
        </div>

        <div className="glass-card rounded-lg p-5">
          <div className="text-xs font-medium text-slate-400 flex items-center justify-between">
            AI Route Fare Saved <Sparkles className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-cyan-300">
            {formatINR(data.ai_insights.estimated_fare_saved || 0)}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {data.ai_insights.estimated_minutes_saved || 0} mins saved avoiding bottlenecks
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs font-semibold text-slate-400 flex items-center justify-between">
            Corridors Analyzed <Route className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">
            {data.by_route.length}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            Avg pace across completed trips
          </div>
        </div>
      </div>

      {/* Monthly Spend Bar Chart + Vehicle Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 glass-card rounded-2xl p-5">
          <h2 className="text-base font-bold text-white mb-4">Monthly Expenditure Trend</h2>
          {data.monthly.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700/70 bg-slate-900/30 py-10 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-cyan-500/15 text-cyan-300 mb-3">
                <BarChart3 className="h-6 w-6" />
              </div>
              <div className="text-sm font-bold text-white">No Completed Spend Recorded Yet</div>
              <p className="mt-1 max-w-sm text-xs text-slate-400">
                Complete your first smart-routed trip to unlock monthly expenditure bars, vehicle cost shares, and corridor-wise savings.
              </p>
              <Link to="/book" className="rx-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs">
                <Compass className="h-3.5 w-3.5" /> Plan & Book First Ride <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <div className="flex items-end gap-4 h-60 pt-6 pb-2 border-b border-slate-800">
              {data.monthly.map((m) => {
                const pct = Math.max(10, Math.round((m.spent / maxMonthly) * 100));
                return (
                  <div key={m.month_key} className="flex-1 flex flex-col items-center h-full justify-end group">
                    <div className="mb-1.5 font-mono text-[11px] font-bold text-cyan-300">
                      {formatINR(m.spent)}
                    </div>
                    <div
                      className="w-full max-w-[54px] rounded-t-md transition-opacity group-hover:opacity-85"
                      style={{ height: `${pct}%`, backgroundColor: 'var(--rx-accent)' }}
                    />
                    <div className="mt-2 text-xs font-semibold text-slate-300">{m.month_label}</div>
                    <div className="text-[10px] text-slate-500">{m.trips} trips</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 glass-card rounded-2xl p-5">
          <h2 className="text-base font-bold text-white mb-4">Spend by Vehicle Tier</h2>
          {data.by_vehicle.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700/70 bg-slate-900/30 py-10 px-5 text-center">
              <Wallet className="h-8 w-8 text-amber-300 mb-2 opacity-80" />
              <div className="text-xs font-semibold text-white">Vehicle breakdown awaits trips</div>
              <p className="mt-1 text-[11px] text-slate-400">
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
                      <span className="font-semibold text-slate-200">
                        {v.vehicle_name} <span className="text-slate-500">({v.trips} rides)</span>
                      </span>
                      <span className="font-mono font-bold text-white">
                        {formatINR(v.spent)} ({share}%)
                      </span>
                    </div>
                    <div className="h-2 rounded bg-slate-900 overflow-hidden">
                      <div
                        className="h-full rounded"
                        style={{ width: `${share}%`, backgroundColor: 'var(--rx-accent)' }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Route-Wise Spend Breakdown */}
      <div className="glass-card rounded-2xl p-5">
        <h2 className="text-base font-bold text-white mb-4">Route-Wise Expense Breakdown</h2>
        <div className="space-y-3">
          {data.by_route.map((r, i) => {
            const pct = Math.max(8, Math.round((r.spent / maxRoute) * 100));
            return (
              <div
                key={`${r.corridor}-${i}`}
                className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div>
                    <div className="text-sm font-bold text-white">{r.corridor}</div>
                    <div className="text-xs text-slate-400">
                      Route: {r.route_name} • Avg {Number(r.avg_km).toFixed(1)} km •{' '}
                      {Math.round(r.avg_min)} min • {r.trips} trip(s)
                    </div>
                  </div>
                  <div className="font-mono text-base font-extrabold text-emerald-400">
                    {formatINR(r.spent)}
                  </div>
                </div>
                <div className="h-2 rounded bg-slate-950 overflow-hidden">
                  <div
                    className="h-full rounded bg-emerald-400"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
