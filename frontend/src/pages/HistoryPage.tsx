import React, { useEffect, useState } from 'react';
import { Download, History, Search, Star } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, formatDateTime } from '../api';
import { getFareDisplay, getPaymentDisplay, getRideStatusStyle, isRideCancelled } from '../lib/rideStatus';
import { Ride } from '../types';

export const HistoryPage: React.FC = () => {
  const [rides, setRides] = useState<Ride[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/rides?status=all')
      .then((res) => setRides(res.data.rides || []))
      .finally(() => setLoading(false));
  }, []);

  const filtered = rides.filter((r) => {
    const q = query.toLowerCase();
    return (
      !q ||
      r.pickup_name.toLowerCase().includes(q) ||
      r.drop_name.toLowerCase().includes(q) ||
      r.booking_code.toLowerCase().includes(q) ||
      r.selected_route_name.toLowerCase().includes(q) ||
      r.vehicle_name.toLowerCase().includes(q)
    );
  });

  const exportCsv = () => {
    const header = [
      'BookingCode',
      'Pickup',
      'Destination',
      'Route',
      'Vehicle',
      'DistanceKm',
      'FareINR',
      'Status',
      'PaymentMethod',
      'PaymentTimestamp',
      'CreatedAt',
    ];
    const rows = filtered.map((r) => [
      r.booking_code,
      `"${r.pickup_name}"`,
      `"${r.drop_name}"`,
      `"${r.selected_route_name}"`,
      `"${r.vehicle_name}"`,
      r.distance_km,
      r.final_fare,
      r.status,
      r.payment_method || r.payment_status,
      `"${r.paid_at || ''}"`,
      `"${r.created_at}"`,
    ]);
    const csv = [header.join(','), ...rows.map((x) => x.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'riderx_travel_history.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <History className="h-6 w-6 text-cyan-400" />
            Travel History & Payment Ledger
          </h1>
          <p className="text-sm text-slate-400">
            Complete audit trail of origins, destinations, distance, fares, and exact payment timestamps.
          </p>
        </div>

        <button
          onClick={exportCsv}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs font-bold text-cyan-300 hover:border-cyan-400 transition"
        >
          <Download className="h-4 w-4" /> Export CSV
        </button>
      </div>

      <div className="glass-card rounded-2xl p-4 flex items-center gap-3">
        <Search className="h-4 w-4 text-slate-400 shrink-0" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by pickup, destination, route name, vehicle, or booking ID..."
          className="w-full bg-transparent text-sm text-white focus:outline-none"
        />
      </div>

      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 text-slate-400 font-semibold border-b border-slate-800">
              <tr>
                <th className="px-4 py-3.5">Booking</th>
                <th className="px-4 py-3.5">From → To</th>
                <th className="px-4 py-3.5">Route & Vehicle</th>
                <th className="px-4 py-3.5">Distance</th>
                <th className="px-4 py-3.5">Fare</th>
                <th className="px-4 py-3.5">Payment & Timestamp</th>
                <th className="px-4 py-3.5">Status / Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    Loading travel history...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    No matching trips found.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const payInfo = getPaymentDisplay(r);
                  const fareInfo = getFareDisplay(r);
                  return (
                    <tr key={r.id} className="hover:bg-slate-900/40 transition">
                      <td className="px-4 py-3.5 font-mono font-bold text-cyan-300">{r.booking_code}</td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-white">{r.pickup_name}</div>
                        <div className="text-slate-400">→ {r.drop_name}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="text-slate-200 font-medium">{r.selected_route_name}</div>
                        <div className="text-slate-400">{r.vehicle_name}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-200">{r.distance_km} km</td>
                      <td className="px-4 py-3.5">
                        <div
                          className={`font-mono font-bold ${
                            isRideCancelled(r.status) ? 'text-slate-400' : 'text-emerald-400'
                          }`}
                        >
                          {fareInfo.main}
                        </div>
                        {fareInfo.sub && <div className="text-[10px] text-slate-500">{fareInfo.sub}</div>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${payInfo.badgeClass}`}>
                          {payInfo.label}
                        </span>
                        <div className="mt-1 text-slate-400">{formatDateTime(r.paid_at || r.created_at)}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold capitalize ${getRideStatusStyle(r.status)}`}>
                          {r.status.replace('_', ' ')}
                        </span>
                        {r.rating_stars && (
                          <div className="mt-1 flex items-center gap-0.5 text-amber-400">
                          <Star className="h-3 w-3 fill-current" />
                          <span>{r.rating_stars}</span>
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {!loading && filtered.length === 0 && (
          <div className="px-4 pb-8 pt-2 text-center">
            <Link to="/book" className="rx-btn-primary inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs">
              Book a Smart Ride
            </Link>
          </div>
        )}
      </div>
    </div>
  );
};
