import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  KeyRound,
  Navigation,
  Phone,
  Play,
  Star,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, formatDateTime, formatINR } from '../api';
import { RideMap } from '../components/RideMap';
import { useAuth } from '../context/AuthContext';
import { getVehicleMedia } from '../lib/vehicleMedia';
import {
  getFareDisplay,
  getPaymentDisplay,
  getRideStatusStyle,
  isRideCancelled,
  isRideCompleted,
  isRideInProgress,
} from '../lib/rideStatus';
import { useTrackingSocket } from '../hooks/useTrackingSocket';
import { Ride } from '../types';

export const RidesPage: React.FC = () => {
  const { user } = useAuth();
  const [tab, setTab] = useState<'all' | 'active' | 'upcoming' | 'completed' | 'cancelled'>('all');
  const [rides, setRides] = useState<Ride[]>([]);
  const [selected, setSelected] = useState<Ride | null>(null);
  const [loading, setLoading] = useState(true);

  // OTP state
  const [otpInput, setOtpInput] = useState('');
  const [showDriverSim, setShowDriverSim] = useState(false);
  // Payment state
  const [payMethod, setPayMethod] = useState<'upi' | 'wallet' | 'cash'>('upi');
  const [upiId, setUpiId] = useState('');
  const [walletBalance, setWalletBalance] = useState<number>(user?.wallet_balance ?? 0);
  const [promoBalance, setPromoBalance] = useState<number>(0);

  const refreshWalletBalance = async () => {
    try {
      const res = await api.get('/wallet/balance');
      if (typeof res.data.balance === 'number') setWalletBalance(res.data.balance);
      if (typeof res.data.promo_balance === 'number') setPromoBalance(res.data.promo_balance);
    } catch {
      // keep existing snapshot
    }
  };
  // Rating state
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>(['Smooth Driving', 'AI Route Saved Time']);
  // Cancel state
  const [cancelReason, setCancelReason] = useState('Change of plans');
  const [autoSim, setAutoSim] = useState(false);

  const { wsConnected } = useTrackingSocket(selected?.id, (frame) => {
    setRides((prev) =>
      prev.map((r) =>
        r.id === (frame.booking_id ?? selected?.id)
          ? {
              ...r,
              live_progress_pct: frame.progress_pct ?? r.live_progress_pct,
              current_lat: frame.lat ?? r.current_lat,
              current_lng: frame.lng ?? r.current_lng,
              status: (frame.status as Ride['status']) ?? r.status,
            }
          : r
      )
    );
  });
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadRides = async (keepId?: number) => {
    setLoading(true);
    try {
      const res = await api.get(`/rides?status=${tab}`);
      const list: Ride[] = res.data.rides || [];
      setRides(list);
      const target =
        (keepId && list.find((r) => r.id === keepId)) ||
        list.find((r) => ['in_progress', 'arriving', 'accepted', 'requested', 'DRIVER_ASSIGNED', 'RIDE_STARTED', 'REQUESTED', 'ACCEPTED'].includes(r.status)) ||
        list[0] ||
        null;
      setSelected(target);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRides();
    refreshWalletBalance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Live auto-simulation when user toggles "Simulate Live Drive"
  useEffect(() => {
    if (!autoSim || !selected || !isRideInProgress(selected.status)) return;
    const timer = setInterval(async () => {
      try {
        if (selected.live_progress_pct >= 100) {
          setAutoSim(false);
          return;
        }
        const res = await api.post(`/rides/${selected.id}/progress`, {});
        const updated: Ride = res.data.ride;
        setSelected(updated);
        setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        if (updated.live_progress_pct >= 100) {
          setAutoSim(false);
        }
      } catch {
        setAutoSim(false);
      }
    }, 1800);
    return () => clearInterval(timer);
  }, [autoSim, selected]);

  const notify = (msg: string) => {
    setErrorMsg('');
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(''), 4000);
  };

  const handleVerifyOtp = async () => {
    if (!selected) return;
    try {
      const res = await api.post(`/rides/${selected.id}/verify-otp`, {
        otp: otpInput.trim(),
        demo_driver_simulation: user?.role === 'passenger',
      });
      const updated: Ride = res.data.ride;
      setSelected(updated);
      setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setOtpInput('');
      setShowDriverSim(false);
      notify('OTP verified by driver console! Journey has officially started.');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'OTP verification failed.');
    }
  };

  const handleAdvanceProgress = async () => {
    if (!selected) return;
    try {
      const res = await api.post(`/rides/${selected.id}/progress`, {});
      const updated: Ride = res.data.ride;
      setSelected(updated);
      setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Could not update live tracking.');
    }
  };

  const handleCompleteRide = async () => {
    if (!selected) return;
    try {
      setAutoSim(false);
      const res = await api.post(`/rides/${selected.id}/complete`, {});
      const updated: Ride = res.data.ride;
      setSelected(updated);
      setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      notify('Ride completed! You can now settle payment (if pending) and leave a rating.');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Could not complete ride.');
    }
  };

  const handlePay = async () => {
    if (!selected) return;
    try {
      const timing = isRideCompleted(selected.status) ? 'post_ride' : 'pre_ride';
      const idemKey = `ride-pay-${selected.id}-${payMethod}-${selected.final_fare}`;
      const res = await api.post(
        `/rides/${selected.id}/pay`,
        {
          method: payMethod,
          payment_timing: timing,
          upi_id: payMethod === 'upi' ? upiId : '',
        },
        { headers: { 'Idempotency-Key': idemKey } }
      );
      const updated: Ride = res.data.ride;
      setSelected(updated);
      setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (payMethod === 'wallet' && res.data.promo_applied_paise > 0) {
        notify(
          `Wallet payment settled (${res.data.transaction_ref})! Used ₹${(res.data.cash_applied_paise / 100).toFixed(2)} Cash + ₹${(res.data.promo_applied_paise / 100).toFixed(2)} Promo.`
        );
      } else {
        notify(`Payment successful (${res.data.transaction_ref})!`);
      }
      refreshWalletBalance();
    } catch (err: any) {
      const data = err?.response?.data;
      if (data?.code === 'INSUFFICIENT_WALLET_BALANCE' && typeof data.shortfall_inr === 'number') {
        setErrorMsg(
          `Insufficient Wallet Balance (Shortfall: ${formatINR(data.shortfall_inr)}). Add money in Wallet or switch to UPI / Cash.`
        );
      } else {
        setErrorMsg(data?.error || 'Payment failed.');
      }
    }
  };

  const handleRate = async () => {
    if (!selected) return;
    try {
      const res = await api.post(`/rides/${selected.id}/rate`, {
        stars,
        tags: selectedTags,
        comment,
      });
      const updated: Ride = res.data.ride;
      setSelected(updated);
      setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      notify('Thank you! Your rating & feedback have been saved.');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Rating submission failed.');
    }
  };

  const handleCancel = async () => {
    if (!selected) return;
    try {
      const res = await api.post(`/rides/${selected.id}/cancel`, { reason: cancelReason });
      const updated: Ride = res.data.ride;
      setSelected(updated);
      setRides((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      const rp = res.data?.refund_policy;
      notify(rp?.explanation ? `Ride cancelled. ${rp.explanation}` : 'Ride cancelled cleanly.');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Cancellation failed.');
    }
  };

  const tagOptions = ['Smooth Driving', 'AI Route Saved Time', 'Clean Cabin', 'Polite Driver', 'Punctual'];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Navigation className="h-6 w-6 text-emerald-400" />
            Bookings Schedule, OTP & Live Tracking
          </h1>
          <p className="text-sm text-slate-400">
            Manage upcoming, active, completed & cancelled bookings with real-time journey telemetry.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-900 p-1 border border-slate-800">
          {(['all', 'active', 'upcoming', 'completed', 'cancelled'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                tab === t ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-200">
          {feedbackMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Bookings List */}
        <div className="lg:col-span-5 space-y-3 max-h-[760px] overflow-y-auto pr-1">
          {loading ? (
            <div className="glass-card rounded-2xl p-8 text-center text-sm text-slate-400">
              Loading bookings...
            </div>
          ) : rides.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center text-sm text-slate-400">
              No bookings in this category.
            </div>
          ) : (
            rides.map((r) => {
              const active = selected?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelected(r);
                    setAutoSim(false);
                    setErrorMsg('');
                  }}
                  className={`w-full text-left rounded-lg border p-4 transition-colors ${
                    active
                      ? 'rx-accent-pill'
                      : 'border-slate-800/90 bg-slate-900/50 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-cyan-300">{r.booking_code}</span>
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold capitalize ${getRideStatusStyle(r.status)}`}
                    >
                      {r.status.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="mt-2 text-sm font-bold text-white">
                    {r.pickup_name} → {r.drop_name}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {r.vehicle_name} • {r.selected_route_name}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-xs border-t border-slate-800/70 pt-2">
                    <span className="text-slate-400">
                      {r.scheduled_at ? `Sched: ${formatDateTime(r.scheduled_at)}` : formatDateTime(r.created_at)}
                    </span>
                    <span className={`font-mono font-bold ${isRideCancelled(r.status) ? 'text-slate-400' : 'text-white'}`}>
                      {getFareDisplay(r).main}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right: Selected Ride Detail, OTP, Live Map, Payment, Rating */}
        <div className="lg:col-span-7 space-y-4">
          {selected ? (
            <>
              <RideMap
                pickup={{ name: selected.pickup_name, lat: selected.pickup_lat, lng: selected.pickup_lng }}
                drop={{ name: selected.drop_name, lat: selected.drop_lat, lng: selected.drop_lng }}
                routes={[
                  {
                    id: 'active_route',
                    name: selected.selected_route_name,
                    route_type: selected.route_type,
                    distance_km: selected.distance_km,
                    estimated_duration_min: selected.estimated_duration_min,
                    estimated_fare: selected.estimated_fare,
                    traffic_level: (selected.traffic_level as any) || 'Smooth',
                    delay_risk_pct: 12,
                    ai_score: 94,
                    ai_confidence: selected.ai_confidence,
                    is_shortest_distance: false,
                    is_ai_recommended: true,
                    color: '#06B6D4',
                    polyline:
                      selected.route_polyline && selected.route_polyline.length >= 2
                        ? selected.route_polyline
                        : [
                            [selected.pickup_lat, selected.pickup_lng],
                            [selected.drop_lat, selected.drop_lng],
                          ],
                    ai_explanation: selected.ai_reason,
                  },
                ]}
                selectedRouteId="active_route"
                liveVehicle={
                  isRideInProgress(selected.status) || selected.status === 'arriving' || selected.status === 'DRIVER_ASSIGNED'
                    ? {
                        lat: selected.current_lat,
                        lng: selected.current_lng,
                        label: `${selected.driver_name || 'Driver'} • ${selected.live_progress_pct}% complete`,
                      }
                    : null
                }
                heightClass="h-[320px]"
              />

              {/* Ride Telemetry & Driver Info */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                {!isRideCancelled(selected.status) && (
                  <div className="grid grid-cols-5 gap-1.5 text-center text-[10px] font-semibold pb-2 border-b border-slate-800/60">
                    {[
                      { label: 'Booked', done: true },
                      { label: 'Driver Ready', done: Boolean(selected.driver_name) || ['accepted', 'arriving', 'in_progress', 'completed', 'DRIVER_ASSIGNED', 'ACCEPTED', 'RIDE_STARTED', 'RIDE_COMPLETED', 'PAYMENT_COMPLETED'].includes(selected.status) },
                      { label: 'PIN Verified', done: selected.otp_verified },
                      { label: 'On Trip', done: isRideInProgress(selected.status) || isRideCompleted(selected.status) },
                      { label: 'Done', done: isRideCompleted(selected.status) },
                    ].map((st, i) => (
                      <div key={st.label} className="space-y-1">
                        <div
                          className={`mx-auto h-1.5 rounded-full ${
                            st.done ? 'bg-emerald-400' : 'bg-slate-700/60'
                          }`}
                        />
                        <div className={st.done ? 'text-emerald-300' : 'text-slate-400'}>
                          {i + 1}. {st.label}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <img
                      src={getVehicleMedia(selected.vehicle_slug).image}
                      alt={selected.vehicle_name}
                      className="h-14 w-20 rounded-lg border border-slate-200 bg-white object-contain p-1 shrink-0"
                    />
                    <div>
                      <div className="text-xs text-slate-400">
                        Booking <span className="font-mono text-cyan-300 font-bold">{selected.booking_code}</span> •{' '}
                        {selected.vehicle_name}
                      </div>
                      <h2 className="text-lg font-extrabold text-white mt-0.5">
                        {selected.pickup_name} → {selected.drop_name}
                      </h2>
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`font-mono text-xl font-extrabold ${
                        isRideCancelled(selected.status) ? 'text-slate-400' : 'text-emerald-400'
                      }`}
                    >
                      {getFareDisplay(selected).main}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {selected.distance_km} km • {selected.estimated_duration_min} min
                    </div>
                  </div>
                </div>

                {selected.driver_name && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-400">Assigned Driver</div>
                      <div className="text-sm font-bold text-white">
                        {selected.driver_name} <span className="text-amber-300">★ {selected.driver_rating}</span>
                      </div>
                      <div className="text-xs text-slate-400">
                        {selected.vehicle_model} • <span className="font-mono">{selected.vehicle_number}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-slate-300 border border-slate-800">
                        <Phone className="h-3.5 w-3.5 text-emerald-400" />
                        {selected.driver_phone}
                      </span>
                      {user?.role !== 'driver' && selected.status !== 'cancelled' && (
                        <div className="rounded-md border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-center">
                          <div className="text-[10px] font-semibold text-cyan-300 uppercase tracking-wide">
                            Your Private PIN
                          </div>
                          <div className="font-mono text-base font-bold text-white">{selected.otp_code}</div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* OTP Verification Flow (Separated: Passenger shares PIN -> Driver submits on /driver) */}
                {!selected.otp_verified && !isRideCompleted(selected.status) && !isRideCancelled(selected.status) && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                        <KeyRound className="h-4 w-4" />
                        {user?.role === 'driver' || user?.role === 'admin'
                          ? 'Driver Boarding Verification (Ask Passenger for 4-Digit PIN)'
                          : 'Share Private Boarding PIN With Your Driver'}
                      </div>
                      <span className="text-[10px] font-mono text-amber-200/80">
                        Attempts left: {selected.otp_attempts_left ?? 5} · 15m TTL
                      </span>
                    </div>

                    {user?.role === 'driver' || user?.role === 'admin' ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          value={otpInput}
                          onChange={(e) => setOtpInput(e.target.value)}
                          placeholder="4-digit PIN"
                          maxLength={4}
                          className="w-36 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm font-bold text-white"
                        />
                        <button
                          type="button"
                          onClick={handleVerifyOtp}
                          className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 transition"
                        >
                          Verify Passenger PIN & Start
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs text-slate-300">
                          Read your private PIN <strong className="font-mono text-white">{selected.otp_code}</strong> to your driver at pickup. Your driver submits it from their Driver Console (`/driver`) to start the trip.
                        </p>
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowDriverSim((v) => !v)}
                            className="text-[11px] font-semibold text-amber-300 underline hover:text-amber-200"
                          >
                            {showDriverSim
                              ? 'Hide Demo Mode: Driver App Simulator'
                              : 'Testing single-account? Open Demo Driver PIN Simulator'}
                          </button>
                          {showDriverSim && (
                            <div className="mt-2 rounded-lg border border-amber-500/30 bg-slate-950/60 p-3 space-y-2">
                              <div className="text-[10px] uppercase tracking-wider font-semibold text-amber-300">
                                Demo Simulation Only (Driver Console Action)
                              </div>
                              <div className="flex flex-wrap gap-2">
                                <input
                                  value={otpInput}
                                  onChange={(e) => setOtpInput(e.target.value)}
                                  placeholder="Enter passenger PIN"
                                  maxLength={4}
                                  className="w-36 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs font-bold text-white"
                                />
                                <button
                                  type="button"
                                  onClick={handleVerifyOtp}
                                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 transition"
                                >
                                  Simulate Driver Verify
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Live Progress Controls */}
                {isRideInProgress(selected.status) && (
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-300">
                        {wsConnected ? 'Live WebSocket Telemetry' : 'Route Telemetry'} • {selected.live_progress_pct}% Complete
                      </span>
                      <span className="font-mono text-xs text-slate-300">
                        Remaining: {Math.max(0, Math.round(selected.estimated_duration_min * (1 - selected.live_progress_pct / 100)))} min
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded bg-slate-900 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-500"
                        style={{ width: `${selected.live_progress_pct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAutoSim((s) => !s)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-bold text-slate-950"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {autoSim ? 'Pause Demo Telemetry' : 'Demo GPS Simulation'}
                      </button>
                      <button
                        type="button"
                        onClick={handleAdvanceProgress}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:border-cyan-400"
                      >
                        Step +18% (Demo)
                      </button>
                      <span className="text-[11px] text-amber-300 font-medium">
                        Demo telemetry unless driver GPS ping is active
                      </span>
                      <button
                        type="button"
                        onClick={handleCompleteRide}
                        className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        <CheckCircle2 className="h-4 w-4" /> Complete Journey
                      </button>
                    </div>
                  </div>
                )}

                {/* Cancelled State Banner (Payment cleanly Waived or Refunded) */}
                {isRideCancelled(selected.status) && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-rose-300">Booking Cancelled</div>
                      <div className="text-xs text-slate-300 mt-0.5">
                        Reason: {selected.cancel_reason || 'Cancelled by user'}
                      </div>
                    </div>
                    <span className={`rounded px-2.5 py-1 text-[11px] font-semibold ${getPaymentDisplay(selected).badgeClass}`}>
                      {getPaymentDisplay(selected).label}
                    </span>
                  </div>
                )}

                {/* Payment Section (Pre or Post Ride, UPI or Cash) */}
                {!isRideCancelled(selected.status) && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <CreditCard className="h-4 w-4 text-cyan-400" />
                        Payment Status
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold capitalize ${
                          selected.payment_status === 'paid'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {selected.payment_status} ({selected.payment_timing.replace('_', '-')})
                      </span>
                    </div>

                    {selected.payment_status === 'paid' ? (
                      <div className="text-xs text-slate-400">
                        Paid via <strong className="uppercase text-white">{selected.payment_method || 'UPI'}</strong> • Ref:{' '}
                        <span className="font-mono text-cyan-300">{selected.transaction_ref || 'SETTLED'}</span> •{' '}
                        {formatDateTime(selected.paid_at)}
                      </div>
                    ) : (
                      <div className="space-y-2.5 mt-2">
                        <div className="flex flex-wrap gap-2">
                          {(['upi', 'wallet', 'cash'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setPayMethod(m)}
                              className={`rounded-lg border px-4 py-1.5 text-xs font-bold uppercase ${
                                payMethod === m
                                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                                  : 'border-slate-800 bg-slate-900 text-slate-400'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                          {payMethod === 'upi' && (
                            <input
                              value={upiId}
                              onChange={(e) => setUpiId(e.target.value)}
                              placeholder="UPI ID (e.g. name@okbank)"
                              className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                            />
                          )}
                          <button
                            type="button"
                            onClick={handlePay}
                            className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                          >
                            Pay {formatINR(selected.final_fare)} Now
                          </button>
                        </div>
                        {payMethod === 'wallet' && (() => {
                          const maxPromo = Math.min(promoBalance, Math.round(selected.final_fare * 20) / 100);
                          const coverable = walletBalance + maxPromo;
                          const shortfall = Math.max(0, Number((selected.final_fare - coverable).toFixed(2)));
                          return (
                            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
                              <div>
                                Rider X Wallet: <strong>{formatINR(walletBalance)}</strong> Cash
                                {promoBalance > 0 && (
                                  <span className="ml-1 text-emerald-700">
                                    (+ up to {formatINR(maxPromo)} Promo eligible)
                                  </span>
                                )}
                                {shortfall > 0 && (
                                  <div className="mt-0.5 font-semibold text-rose-700">
                                    Shortfall: {formatINR(shortfall)} needed for this ride
                                  </div>
                                )}
                              </div>
                              <Link
                                to="/wallet"
                                className="rounded-md border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-bold text-sky-800 hover:bg-sky-100"
                              >
                                {shortfall > 0 ? 'Add Money via UPI' : 'Open Wallet'}
                              </Link>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}

                {/* Rating & Feedback (after completion) */}
                {isRideCompleted(selected.status) && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                    <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Star className="h-4 w-4 text-amber-400" />
                      Ride Rating & Feedback
                    </div>
                    {selected.rating_stars ? (
                      <div className="text-xs text-slate-300">
                        You rated <strong className="text-amber-300">{selected.rating_stars} / 5 ★</strong> —{' '}
                        <span className="italic text-slate-400">"{selected.rating_comment || 'Great ride!'}"</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setStars(s)}
                              className={`p-1 ${s <= stars ? 'text-amber-400' : 'text-slate-600'}`}
                            >
                              <Star className="h-5 w-5 fill-current" />
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {tagOptions.map((tg) => {
                            const has = selectedTags.includes(tg);
                            return (
                              <button
                                key={tg}
                                type="button"
                                onClick={() =>
                                  setSelectedTags((prev) =>
                                    has ? prev.filter((x) => x !== tg) : [...prev, tg]
                                  )
                                }
                                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold border ${
                                  has
                                    ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                                    : 'border-slate-800 bg-slate-900 text-slate-400'
                                }`}
                              >
                                {tg}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex gap-2">
                          <input
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                            placeholder="Share feedback on driver & AI route..."
                            className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                          />
                          <button
                            type="button"
                            onClick={handleRate}
                            className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                          >
                            Submit Rating
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Cancellation */}
                {!['completed', 'cancelled'].includes(selected.status) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                    <input
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Cancellation reason"
                      className="flex-1 min-w-[180px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300"
                    />
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/20"
                    >
                      <XCircle className="h-4 w-4" /> Cancel Booking
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="glass-card rounded-2xl p-12 text-center text-slate-400">
              Select a booking on the left to view live map, OTP, payment, and route telemetry.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
