import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Compass,
  History,
  MapPin,
  Navigation,
  Sparkles,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import { api, formatDateTime, formatINR } from '../api';
import { RideMap } from '../components/RideMap';
import { useAuth } from '../context/AuthContext';
import { getFareDisplay, getRideStatusStyle } from '../lib/rideStatus';
import { getVehicleMedia } from '../lib/vehicleMedia';
import { ExpenseAnalytics, Ride, RouteAnalysisResponse, VehicleCategory } from '../types';

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [rides, setRides] = useState<Ride[]>([]);
  const [vehicles, setVehicles] = useState<VehicleCategory[]>([]);
  const [analytics, setAnalytics] = useState<ExpenseAnalytics | null>(null);
  const [previewRoutes, setPreviewRoutes] = useState<RouteAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/rides'),
      api.get('/analytics/expenses'),
      api.get('/vehicles'),
      api.post<RouteAnalysisResponse>('/routes/analyze', {
        pickup_lat: 28.6315,
        pickup_lng: 77.2167,
        drop_lat: 28.5562,
        drop_lng: 77.1,
        vehicle_category_id: 6,
        departure_hour: new Date().getHours(),
        pickup_name: 'Connaught Place (Central Park)',
        drop_name: 'IGI Airport Terminal 3',
      }),
    ])
      .then(([rRes, aRes, vRes, routeRes]) => {
        setRides(rRes.data.rides || []);
        setAnalytics(aRes.data);
        setVehicles(vRes.data.vehicles || []);
        setPreviewRoutes(routeRes.data);
      })
      .finally(() => setLoading(false));
  }, []);

  const activeRide = rides.find((r) =>
    ['requested', 'accepted', 'arriving', 'in_progress'].includes(r.status)
  );
  const upcomingCount = rides.filter((r) => r.status === 'upcoming').length;
  const recentRides = rides.slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Attractive Welcome Hero Banner */}
      <div className="relative overflow-hidden glass-card rounded-2xl p-6 sm:p-7">
        <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-cyan-500/15 blur-2xl" />
        <div className="pointer-events-none absolute right-24 -bottom-14 h-40 w-40 rounded-full bg-amber-400/15 blur-2xl" />

        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-[11px] font-semibold text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              Ready to Ride · Wallet Balance {formatINR(user?.wallet_balance ?? 0)}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {getGreeting()}, {user?.full_name}
            </h1>
            <p className="text-sm text-slate-400 max-w-xl">
              Compare 4 traffic routes before every booking, pick your ride tier, and track trips with pickup PIN security.
            </p>
          </div>

          <div className="flex flex-wrap gap-3 shrink-0">
            <Link
              to="/book"
              className="rx-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm transition-all"
            >
              <Compass className="h-4 w-4" />
              Book a New Ride
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/rides"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/70 px-4 py-3 text-sm font-semibold text-slate-200 hover:border-cyan-400/60 transition-colors"
            >
              <Navigation className="h-4 w-4 text-cyan-400" />
              Live Tracking
            </Link>
          </div>
        </div>
      </div>

      {/* Active Ride Alert if any */}
      {activeRide && (
        <div className="rounded-2xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-cyan-500/10 to-transparent p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300 shrink-0">
              <Navigation className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-white">
                  Active Ride {activeRide.booking_code}
                </span>
                <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold capitalize text-emerald-300">
                  {activeRide.status.replace('_', ' ')}
                </span>
                <span className="rounded-lg bg-cyan-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-cyan-300 border border-cyan-500/30">
                  Pickup PIN: {activeRide.otp_code}
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-300">
                {activeRide.pickup_name} → {activeRide.drop_name} · {activeRide.selected_route_name}
              </div>
            </div>
          </div>
          <Link
            to="/rides"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors shrink-0"
          >
            Open Live Tracking <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* 4 Vibrant Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5 hover:border-cyan-400/40">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400">Money Spent</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <Wallet className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl sm:text-3xl font-extrabold text-white">
            {loading ? '...' : formatINR(analytics?.summary.total_spent)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Avg {formatINR(analytics?.summary.avg_fare)} per trip
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 hover:border-emerald-400/40">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400">Completed Trips</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl sm:text-3xl font-extrabold text-white">
            {loading ? '...' : analytics?.summary.completed_rides ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {Number(analytics?.summary.total_km ?? 0).toFixed(1)} km travelled
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 hover:border-amber-400/40">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400">Time Saved</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <TrendingDown className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl sm:text-3xl font-extrabold text-emerald-400">
            {loading ? '...' : `${analytics?.ai_insights?.estimated_minutes_saved ?? 0} min`}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Est. {formatINR(analytics?.ai_insights?.estimated_fare_saved ?? 0)} saved on fast routes
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 hover:border-indigo-400/40">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400">Scheduled Rides</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <CalendarClock className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-2xl sm:text-3xl font-extrabold text-white">{upcomingCount}</div>
          <div className="mt-1 text-xs text-slate-400">
            <Link to="/rides" className="rx-accent-text font-semibold hover:underline">
              Manage schedule →
            </Link>
          </div>
        </div>
      </div>

      {/* Quick Pick Vehicle Gallery Strip */}
      {vehicles.length > 0 && (
        <div className="glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-white">Choose Your Ride Tier</h2>
              <p className="text-xs text-slate-400">Tap any vehicle to jump straight into route comparison &amp; booking</p>
            </div>
            <Link to="/fleet" className="text-xs font-semibold rx-accent-text hover:underline">
              View All Rates →
            </Link>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {vehicles.map((v) => {
              const media = getVehicleMedia(v.slug);
              return (
                <Link
                  key={v.id}
                  to="/book"
                  className="group min-w-[155px] flex-1 rounded-xl border border-slate-700/60 bg-slate-900/40 p-2.5 hover:border-cyan-400/60 transition-all shrink-0"
                >
                  <div className={`h-20 w-full rounded-lg border bg-gradient-to-br ${media.frameClass} flex items-center justify-center overflow-hidden`}>
                    <img
                      src={media.image}
                      alt={v.name}
                      className="h-full w-full object-contain p-1.5 transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-1 text-xs font-bold text-white">
                    <span className="truncate">{v.name.split(' (')[0]}</span>
                    <span className="font-mono text-[11px] rx-accent-text shrink-0">{formatINR(v.base_fare)}+</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {v.seating_capacity} Seats · {formatINR(v.per_km_rate)}/km
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Live Corridor Map */}
      <div className="glass-card rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-white">
              {activeRide ? `Live Tracking · ${activeRide.booking_code}` : 'Live Google Map & AI Route Preview'}
            </h2>
            <p className="text-xs text-slate-400">
              {activeRide
                ? `${activeRide.pickup_name} → ${activeRide.drop_name} (${activeRide.selected_route_name})`
                : previewRoutes?.route_analysis?.ai_summary ||
                  'Interactive corridor map with live multi-route overlays and verified nearby captains.'}
            </p>
          </div>
          <Link to="/book" className="text-xs font-semibold rx-accent-text hover:underline">
            Open Full Map & Planner →
          </Link>
        </div>

        <RideMap
          pickup={
            activeRide
              ? { name: activeRide.pickup_name, lat: activeRide.pickup_lat, lng: activeRide.pickup_lng }
              : { name: 'Connaught Place (Central Park)', lat: 28.6315, lng: 77.2167 }
          }
          drop={
            activeRide
              ? { name: activeRide.drop_name, lat: activeRide.drop_lat, lng: activeRide.drop_lng }
              : { name: 'IGI Airport Terminal 3', lat: 28.5562, lng: 77.1 }
          }
          routes={
            activeRide
              ? [
                  {
                    id: 'active',
                    name: activeRide.selected_route_name,
                    route_type: activeRide.route_type,
                    distance_km: activeRide.distance_km,
                    estimated_duration_min: activeRide.estimated_duration_min,
                    estimated_fare: activeRide.estimated_fare,
                    traffic_level: (activeRide.traffic_level as 'Smooth' | 'Moderate' | 'Heavy') || 'Smooth',
                    delay_risk_pct: 5,
                    ai_score: 96,
                    ai_confidence: activeRide.ai_confidence,
                    is_shortest_distance: false,
                    is_ai_recommended: true,
                    color: '#10B981',
                    polyline: activeRide.route_polyline,
                    ai_explanation: activeRide.ai_reason,
                  },
                ]
              : previewRoutes?.route_analysis?.routes || []
          }
          drivers={activeRide ? [] : previewRoutes?.ranked_drivers || []}
          liveVehicle={
            activeRide
              ? {
                  lat: activeRide.current_lat,
                  lng: activeRide.current_lng,
                  label: activeRide.driver_name || 'Captain En Route',
                }
              : null
          }
          heightClass="h-[340px]"
        />
      </div>

      {/* Quick Navigation Tiles + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 glass-card rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-white">Recent Ride Activity</h2>
            <Link to="/history" className="text-xs font-semibold rx-accent-text hover:underline">
              View All History →
            </Link>
          </div>

          {recentRides.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700/70 bg-slate-900/30 py-10 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-400/15 text-amber-300 mb-3">
                <Compass className="h-6 w-6" />
              </div>
              <div className="text-sm font-bold text-white">Your Travel Feed Is Clean</div>
              <p className="mt-1 max-w-sm text-xs text-slate-400">
                Compare 4 route corridors on the interactive map above and confirm your first trip to track OTP verification and expenses.
              </p>
              <Link to="/book" className="rx-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs">
                Book First Smart Ride <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {recentRides.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-slate-800/80 bg-slate-900/50 p-3.5"
                >
                  <div className="flex items-start gap-2.5">
                    <MapPin className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-sm font-semibold text-white">
                        {r.pickup_name} <span className="text-slate-500">→</span> {r.drop_name}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400">
                        {r.vehicle_name} · {r.selected_route_name} · {r.distance_km} km ·{' '}
                        {formatDateTime(r.created_at)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 self-end sm:self-center">
                    <span className={`rounded px-2 py-0.5 text-xs font-medium capitalize ${getRideStatusStyle(r.status)}`}>
                      {r.status.replace('_', ' ')}
                    </span>
                    <span className="font-mono text-sm font-bold text-white">
                      {getFareDisplay(r).main}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Travel Tips + Quick Actions */}
        <div className="space-y-4">
          <div className="glass-card rounded-lg p-5">
            <div className="flex items-center gap-2 text-xs font-semibold rx-accent-text">
              <Sparkles className="h-4 w-4" /> Travel Tip
            </div>
            <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
              {analytics?.ai_insights?.optimal_departure_tip ||
                'Choosing express corridors during morning and evening rush hours saves travel time compared to busy city roads.'}
            </p>
            <div className="mt-4 rounded-md bg-slate-950/70 p-3 text-xs text-slate-400 space-y-1.5 border border-slate-800">
              <div className="flex justify-between">
                <span>Busy Hours</span>
                <span className="font-mono text-amber-300">
                  {analytics?.ai_insights?.peak_congestion_window || '08:30-11:00'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Fast Routes Used</span>
                <span className="font-mono text-cyan-300">
                  {analytics?.ai_insights?.ai_routed_share_pct ?? 0}% of trips
                </span>
              </div>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-5 space-y-2.5">
            <div className="text-sm font-bold text-white mb-2">Quick Actions</div>
            <Link
              to="/book"
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-cyan-400/50 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-400/15 text-amber-400">
                  <Compass className="h-3.5 w-3.5" />
                </span>
                Book a New Ride
              </span>
              <ArrowRight className="h-3.5 w-3.5 rx-accent-text" />
            </Link>
            <Link
              to="/rides"
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-emerald-400/50 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <Navigation className="h-3.5 w-3.5" />
                </span>
                Active Rides &amp; Pickup PIN
              </span>
              <ArrowRight className="h-3.5 w-3.5 rx-accent-text" />
            </Link>
            <Link
              to="/history"
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-sky-400/50 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                  <History className="h-3.5 w-3.5" />
                </span>
                Travel History &amp; Receipts
              </span>
              <ArrowRight className="h-3.5 w-3.5 rx-accent-text" />
            </Link>
            <Link
              to="/analytics"
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-indigo-400/50 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
                  <BarChart3 className="h-3.5 w-3.5" />
                </span>
                Spending Charts
              </span>
              <ArrowRight className="h-3.5 w-3.5 rx-accent-text" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
