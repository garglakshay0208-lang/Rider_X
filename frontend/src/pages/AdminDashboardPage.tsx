import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { Ride } from '../types';
import { AdminOpsPanels } from '../components/AdminOpsPanels';

interface AdminOverview {
  kpis: {
    total_users: number;
    total_passengers: number;
    total_drivers: number;
    pending_drivers: number;
    verified_drivers: number;
    total_rides: number;
    active_rides: number;
    completed_rides: number;
    total_revenue: number;
  };
  users: {
    id: number;
    full_name: string;
    email: string;
    phone: string;
    role: string;
    wallet_balance: number;
    is_active: boolean;
  }[];
  drivers: {
    id: number;
    full_name: string;
    email: string;
    vehicle_category_name: string;
    vehicle_model: string;
    vehicle_number: string;
    license_number: string;
    verification_status: 'pending' | 'verified' | 'rejected';
    is_available: boolean;
    rating_avg: number;
    total_trips: number;
    total_earnings: number;
  }[];
  rides: Ride[];
  payments: {
    id: number;
    booking_code: string;
    passenger_name: string;
    amount: number;
    method: string;
    payment_timing: string;
    transaction_ref: string;
    status: string;
    paid_at: string;
  }[];
}

export const AdminDashboardPage: React.FC = () => {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [tab, setTab] = useState<'drivers' | 'users' | 'bookings' | 'payments' | 'vehicles' | 'complaints'>('drivers');
  const [loading, setLoading] = useState(true);

  const load = () => {
    api
      .get('/admin/overview')
      .then((res) => setData(res.data))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const verifyDriver = async (driverId: number, status: 'verified' | 'rejected') => {
    await api.post(`/admin/drivers/${driverId}/verify`, { status });
    load();
  };

  const toggleUser = async (userId: number) => {
    await api.post(`/admin/users/${userId}/toggle`, {});
    load();
  };

  if (loading || !data) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center text-slate-400">
        Loading Admin Command Center...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-amber-400" />
            Admin Command Center
          </h1>
          <p className="text-sm text-slate-400">
            Manage platform users, KYC driver approvals, bookings, payments, and live telemetry.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-900 p-1 border border-slate-800">
          {(['drivers', 'users', 'bookings', 'payments', 'vehicles', 'complaints'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold capitalize transition ${
                tab === t ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex justify-between">
            Platform Revenue <Wallet className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-emerald-400">
            {formatINR(data.kpis.total_revenue)}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {data.kpis.completed_rides} completed rides
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex justify-between">
            Fleet & KYC Queue <ShieldCheck className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">
            {data.kpis.verified_drivers} / {data.kpis.total_drivers}
          </div>
          <div className="text-xs text-amber-300 mt-1">
            {data.kpis.pending_drivers} pending verification
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex justify-between">
            Registered Users <Users className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">
            {data.kpis.total_users}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {data.kpis.total_passengers} passengers
          </div>
        </div>

        <div className="glass-card rounded-lg p-5">
          <div className="text-xs text-slate-400 flex justify-between">
            Live & Total Bookings <Activity className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">
            {data.kpis.total_rides}
          </div>
          <div className="text-xs text-cyan-300 mt-1">
            {data.kpis.active_rides} currently active
          </div>
        </div>
      </div>

      {/* Tab Content */}
      <div className="glass-card rounded-2xl overflow-hidden">
        {tab === 'drivers' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3.5">Driver</th>
                  <th className="px-4 py-3.5">Vehicle & Plate</th>
                  <th className="px-4 py-3.5">License</th>
                  <th className="px-4 py-3.5">Trips / Rating</th>
                  <th className="px-4 py-3.5">Earnings</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.drivers.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3.5">
                      <div className="font-bold text-white">{d.full_name}</div>
                      <div className="text-slate-400">{d.email}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-slate-200">{d.vehicle_model}</div>
                      <div className="text-slate-400">
                        {d.vehicle_category_name} • <span className="font-mono">{d.vehicle_number}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-300">{d.license_number}</td>
                    <td className="px-4 py-3.5">
                      {d.total_trips} trips • <span className="text-amber-300">{d.rating_avg}★</span>
                    </td>
                    <td className="px-4 py-3.5 font-mono font-bold text-emerald-400">
                      {formatINR(d.total_earnings)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold capitalize ${
                          d.verification_status === 'verified'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : d.verification_status === 'pending'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {d.verification_status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right space-x-1.5">
                      {d.verification_status !== 'verified' && (
                        <button
                          onClick={() => verifyDriver(d.id, 'verified')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-slate-950"
                        >
                          <Check className="h-3 w-3" /> Approve
                        </button>
                      )}
                      {d.verification_status !== 'rejected' && (
                        <button
                          onClick={() => verifyDriver(d.id, 'rejected')}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-bold text-rose-300"
                        >
                          <X className="h-3 w-3" /> Reject
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'users' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3.5">Name</th>
                  <th className="px-4 py-3.5">Email</th>
                  <th className="px-4 py-3.5">Phone</th>
                  <th className="px-4 py-3.5">Role</th>
                  <th className="px-4 py-3.5">Wallet</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3.5 font-bold text-white">{u.full_name}</td>
                    <td className="px-4 py-3.5 text-slate-300">{u.email}</td>
                    <td className="px-4 py-3.5 text-slate-400">{u.phone}</td>
                    <td className="px-4 py-3.5 uppercase font-semibold text-cyan-300">{u.role}</td>
                    <td className="px-4 py-3.5 font-mono text-slate-200">{formatINR(u.wallet_balance)}</td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          u.is_active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {u.is_active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {u.role !== 'admin' && (
                        <button
                          onClick={() => toggleUser(u.id)}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-[11px] font-semibold text-slate-200 hover:border-amber-400"
                        >
                          {u.is_active ? 'Suspend' : 'Reactivate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'bookings' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3.5">Code</th>
                  <th className="px-4 py-3.5">Passenger</th>
                  <th className="px-4 py-3.5">Corridor</th>
                  <th className="px-4 py-3.5">Route</th>
                  <th className="px-4 py-3.5">Fare</th>
                  <th className="px-4 py-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.rides.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3.5 font-mono font-bold text-cyan-300">{r.booking_code}</td>
                    <td className="px-4 py-3.5 text-white font-semibold">{r.passenger_name}</td>
                    <td className="px-4 py-3.5 text-slate-300">
                      {r.pickup_name} → {r.drop_name}
                    </td>
                    <td className="px-4 py-3.5 text-slate-400">{r.selected_route_name}</td>
                    <td className="px-4 py-3.5 font-mono font-bold text-emerald-400">
                      {formatINR(r.final_fare)}
                    </td>
                    <td className="px-4 py-3.5 uppercase font-bold text-slate-200">{r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'payments' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3.5">Transaction Ref</th>
                  <th className="px-4 py-3.5">Booking</th>
                  <th className="px-4 py-3.5">Passenger</th>
                  <th className="px-4 py-3.5">Method & Timing</th>
                  <th className="px-4 py-3.5">Amount</th>
                  <th className="px-4 py-3.5">Paid At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.payments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3.5 font-mono text-cyan-300">{p.transaction_ref}</td>
                    <td className="px-4 py-3.5 font-mono font-bold text-white">{p.booking_code}</td>
                    <td className="px-4 py-3.5 text-slate-200">{p.passenger_name}</td>
                    <td className="px-4 py-3.5 uppercase text-slate-300">
                      {p.method} • {p.payment_timing.replace('_', '-')}
                    </td>
                    <td className="px-4 py-3.5 font-mono font-bold text-emerald-400">
                      {formatINR(p.amount)}
                    </td>
                    <td className="px-4 py-3.5 text-slate-400">{formatDateTime(p.paid_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(tab === 'vehicles' || tab === 'complaints') && (
          <AdminOpsPanels activeTab={tab} />
        )}
      </div>
    </div>
  );
};
