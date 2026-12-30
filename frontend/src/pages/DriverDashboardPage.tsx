import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BadgeCheck,
  Car,
  CheckCircle2,
  FileCheck,
  KeyRound,
  Power,
  Star,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { Ride } from '../types';
import { useAuth } from '../context/AuthContext';

interface DriverDashPayload {
  driver: {
    id: number;
    vehicle_category_name: string;
    vehicle_slug: string;
    seating_capacity: number;
    vehicle_model: string;
    vehicle_number: string;
    vehicle_color: string;
    license_number: string;
    verification_status: 'pending' | 'verified' | 'rejected';
    is_available: boolean;
    rating_avg: number;
    total_trips: number;
    total_earnings: number;
  };
  documents: {
    id: number;
    doc_type: string;
    doc_number: string;
    status: string;
    submitted_at: string;
  }[];
  rides: Ride[];
}

export const DriverDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<DriverDashPayload | null>(null);
  const [otpInputs, setOtpInputs] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    api
      .get('/driver/dashboard')
      .then((res) => setData(res.data))
      .catch((e) => setErr(e?.response?.data?.error || 'Could not load driver console.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const toggleAvailability = async () => {
    if (!data) return;
    try {
      await api.post('/driver/availability', { is_available: !data.driver.is_available });
      load();
    } catch (e: any) {
      setErr(e?.response?.data?.error || 'Update failed.');
    }
  };

  const acceptRide = async (rideId: number) => {
    try {
      setErr('');
      await api.post(`/driver/rides/${rideId}/accept`, {});
      setMsg('Ride accepted! Head to pickup and verify passenger OTP.');
      load();
    } catch (e: any) {
      setErr(e?.response?.data?.error || 'Could not accept ride.');
    }
  };

  const declineRide = async (rideId: number) => {
    try {
      await api.post(`/driver/rides/${rideId}/decline`, {});
      setMsg('Ride declined and returned to queue.');
      load();
    } catch (e: any) {
      setErr(e?.response?.data?.error || 'Could not decline ride.');
    }
  };

  const verifyOtpAndStart = async (rideId: number) => {
    try {
      setErr('');
      await api.post(`/rides/${rideId}/verify-otp`, { otp: (otpInputs[rideId] || '').trim() });
      setMsg('OTP verified! Trip started.');
      load();
    } catch (e: any) {
      setErr(e?.response?.data?.error || 'Invalid OTP.');
    }
  };

  const completeRide = async (rideId: number) => {
    try {
      await api.post(`/rides/${rideId}/complete`, {});
      setMsg('Trip completed and earnings credited!');
      load();
    } catch (e: any) {
      setErr(e?.response?.data?.error || 'Could not complete trip.');
    }
  };

  if (loading) {
    return <div className="glass-card rounded-2xl p-10 text-center text-slate-400">Loading Driver Console...</div>;
  }

  if (!data) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center text-rose-300">
        {err || 'No driver profile associated with this account.'}
      </div>
    );
  }

  const { driver, documents, rides } = data;
  const activeRides = rides.filter((r) => ['requested', 'accepted', 'arriving', 'in_progress'].includes(r.status));
  const completedRides = rides.filter((r) => r.status === 'completed');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Car className="h-6 w-6 text-emerald-400" />
            Driver Operations & Earnings Console
          </h1>
          <p className="text-sm text-slate-400">
            {driver.vehicle_model} ({driver.vehicle_number}) • {driver.vehicle_category_name} ({driver.seating_capacity}S)
          </p>
        </div>

        <button
          onClick={toggleAvailability}
          className={`inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm font-bold transition-colors ${
            driver.is_available
              ? 'rx-btn-primary'
              : 'border border-slate-700 bg-slate-900 text-slate-300'
          }`}
        >
          <Power className="h-4 w-4" />
          {driver.is_available ? 'Online • Accepting Rides' : 'Offline • Go Online'}
        </button>
      </div>

      {(!user?.two_factor_enabled || user?.email_verified === false) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <div>
            <strong>Driver Security Policy ({user?.driver_2fa_policy === 'required' ? 'Mandatory' : 'Recommended'}):</strong>{' '}
            {user?.email_verified === false && 'Verify your email address. '}
            {!user?.two_factor_enabled && 'Set up Google/Microsoft Authenticator 2FA to protect your driver earnings.'}
          </div>
          <Link to="/security" className="font-bold text-amber-800 underline">
            Manage 2FA &amp; Email →
          </Link>
        </div>
      )}

      {msg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-200">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-200">
          {err}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            Verification Status <BadgeCheck className="h-4 w-4 text-cyan-400" />
          </div>
          <div
            className={`mt-2 text-xl font-extrabold uppercase ${
              driver.verification_status === 'verified'
                ? 'text-emerald-400'
                : driver.verification_status === 'pending'
                ? 'text-amber-400'
                : 'text-rose-400'
            }`}
          >
            {driver.verification_status}
          </div>
          <div className="text-xs text-slate-400 mt-1">License: {driver.license_number}</div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            Total Earnings <Wallet className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">
            {formatINR(driver.total_earnings)}
          </div>
          <div className="text-xs text-slate-400 mt-1">Net payouts settled</div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            Completed Trips <CheckCircle2 className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-white">{driver.total_trips}</div>
          <div className="text-xs text-slate-400 mt-1">Active queue: {activeRides.length}</div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            Driver Rating <Star className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold text-amber-300">
            {driver.rating_avg} ★
          </div>
          <div className="text-xs text-slate-400 mt-1">Passenger feedback average</div>
        </div>
      </div>

      {/* Active Requests & Trips */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 glass-card rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-white">Ride Requests & Active Trips</h2>
          {activeRides.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              No active ride requests right now. Keep availability Online to receive dispatches.
            </div>
          ) : (
            <div className="space-y-3">
              {activeRides.map((r) => (
                <div
                  key={r.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-cyan-300">{r.booking_code}</span>
                      <span className="ml-2 text-xs text-slate-400">Passenger: {r.passenger_name}</span>
                    </div>
                    <span className="font-mono text-base font-extrabold text-emerald-400">
                      {formatINR(r.estimated_fare)}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-white">
                    {r.pickup_name} → {r.drop_name}
                  </div>
                  <div className="text-xs text-slate-400">
                    {r.selected_route_name} • {r.distance_km} km • {r.estimated_duration_min} min • Status:{' '}
                    <strong className="uppercase text-cyan-300">{r.status.replace('_', ' ')}</strong>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
                    {(r.status.toUpperCase() === 'REQUESTED' || r.status.toUpperCase() === 'DRIVER_ASSIGNED') && (
                      <button
                        onClick={() => acceptRide(r.id)}
                        className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        Accept Ride
                      </button>
                    )}

                    {(r.status.toUpperCase() === 'DRIVER_ASSIGNED' ||
                      r.status.toUpperCase() === 'ACCEPTED' ||
                      r.status === 'arriving' ||
                      r.status === 'accepted') &&
                      !r.otp_verified && (
                      <>
                        <div className="flex items-center gap-2">
                          <KeyRound className="h-4 w-4 text-amber-400" />
                          <input
                            value={otpInputs[r.id] || ''}
                            onChange={(e) =>
                              setOtpInputs((prev) => ({ ...prev, [r.id]: e.target.value }))
                            }
                            placeholder={r.otp_code ? `OTP (demo: ${r.otp_code})` : 'Enter Passenger OTP'}
                            className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
                          />
                          <button
                            onClick={() => verifyOtpAndStart(r.id)}
                            className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950"
                          >
                            Verify & Start
                          </button>
                        </div>
                        <button
                          onClick={() => declineRide(r.id)}
                          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Decline
                        </button>
                      </>
                    )}

                    {(r.status.toUpperCase() === 'RIDE_STARTED' ||
                      r.status.toUpperCase() === 'OTP_VERIFIED' ||
                      r.status === 'in_progress') && (
                      <button
                        onClick={() => completeRide(r.id)}
                        className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        Complete Trip & Collect Fare
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* KYC Documents & Completed Summary */}
        <div className="lg:col-span-4 space-y-4">
          <div className="glass-card rounded-2xl p-5">
            <h2 className="text-sm font-bold text-white flex items-center justify-between gap-2 mb-3">
              <span className="flex items-center gap-2">
                <FileCheck className="h-4 w-4 text-cyan-400" /> KYC & Live GPS Beacon
              </span>
              <button
                type="button"
                onClick={async () => {
                  const sendCoords = async (lat: number, lng: number) => {
                    try {
                      await api.post('/driver/location', { lat, lng });
                      alert(`Live GPS coordinates updated (${lat.toFixed(4)}, ${lng.toFixed(4)}).`);
                    } catch {
                      alert('Could not update GPS coordinates.');
                    }
                  };
                  if (navigator.geolocation) {
                    navigator.geolocation.getCurrentPosition(
                      (pos) => sendCoords(pos.coords.latitude, pos.coords.longitude),
                      () => sendCoords(28.625, 77.215),
                      { timeout: 4000 }
                    );
                  } else {
                    sendCoords(28.625, 77.215);
                  }
                }}
                className="rounded-lg bg-cyan-500/20 border border-cyan-400/40 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
              >
                Ping GPS Location
              </button>
            </h2>
            {documents.length === 0 ? (
              <div className="text-xs text-slate-400">Standard fleet verification active.</div>
            ) : (
              <div className="space-y-2">
                {documents.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-200 uppercase">{d.doc_type.replace('_', ' ')}</div>
                      <div className="font-mono text-[11px] text-slate-400">{d.doc_number}</div>
                    </div>
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold capitalize ${
                        d.status === 'approved'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : d.status === 'rejected'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-card rounded-2xl p-5">
            <h2 className="text-sm font-bold text-white mb-3">Recent Completed Payouts</h2>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {completedRides.slice(0, 6).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate font-semibold text-slate-200">
                      {r.pickup_name} → {r.drop_name}
                    </div>
                    <div className="text-[11px] text-slate-500">{formatDateTime(r.completed_at)}</div>
                  </div>
                  <span className="font-mono font-bold text-emerald-400 shrink-0">
                    +{formatINR(r.final_fare)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
