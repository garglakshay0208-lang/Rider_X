import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { api, formatINR } from '../api';
import { useAuth } from '../context/AuthContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';
import { RideMap } from '../components/RideMap';
import { LocationInput } from '../components/LocationInput';
import { VehicleVisual } from '../components/VehicleVisual';
import { getVehicleMedia } from '../lib/vehicleMedia';
import { RouteAnalysisResponse, RouteOption, SavedLocation, VehicleCategory } from '../types';

export const HomePage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [vehicles, setVehicles] = useState<VehicleCategory[]>([]);
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<number>(6);
  const [pickup, setPickup] = useState({ name: 'Connaught Place (Central Park)', lat: 28.6315, lng: 77.2167 });
  const [drop, setDrop] = useState({ name: 'IGI Airport Terminal 3', lat: 28.5562, lng: 77.1 });
  const [mapClickMode, setMapClickMode] = useState<'none' | 'pickup' | 'drop'>('none');
  const [preview, setPreview] = useState<RouteAnalysisResponse | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<RouteOption | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  useEffect(() => {
    Promise.all([api.get('/vehicles'), api.get('/locations')]).then(([vRes, lRes]) => {
      const vList: VehicleCategory[] = vRes.data.vehicles || [];
      setVehicles(vList);
      const sedan = vList.find((v) => v.slug === 'car-5') || vList[0];
      if (sedan) setSelectedVehicleId(sedan.id);
      setLocations(lRes.data.locations || []);
    });
  }, []);

  const runPreview = async (vehId = selectedVehicleId, p = pickup, d = drop) => {
    setAnalyzing(true);
    try {
      const res = await api.post<RouteAnalysisResponse>('/routes/analyze', {
        pickup_name: p.name,
        pickup_lat: p.lat,
        pickup_lng: p.lng,
        drop_name: d.name,
        drop_lat: d.lat,
        drop_lng: d.lng,
        vehicle_category_id: vehId,
        departure_hour: 9,
      });
      setPreview(res.data);
      const rec =
        res.data.route_analysis.routes.find((r) => r.is_ai_recommended) ||
        res.data.route_analysis.routes[0] ||
        null;
      setSelectedRoute(rec);
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    if (vehicles.length > 0) {
      runPreview(selectedVehicleId, pickup, drop);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicles.length]);

  const handleBookClick = () => {
    if (user) {
      navigate('/book');
    } else {
      navigate('/auth');
    }
  };

  const handleMapClick = async (lat: number, lng: number) => {
    let label = `Pinned (${lat.toFixed(3)}, ${lng.toFixed(3)})`;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
      if (r.ok) {
        const d = await r.json();
        if (d?.display_name) label = d.display_name.split(',').slice(0, 2).join(', ');
      }
    } catch {
      // fallback to coordinates
    }
    if (mapClickMode === 'pickup') {
      const next = { name: label, lat, lng };
      setPickup(next);
      setMapClickMode('none');
      runPreview(selectedVehicleId, next, drop);
    } else if (mapClickMode === 'drop') {
      const next = { name: label, lat, lng };
      setDrop(next);
      setMapClickMode('none');
      runPreview(selectedVehicleId, pickup, next);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      {/* Hero: Direct, left-aligned, one main action */}
      <section className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6 space-y-6">
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.1]">
            Compare four routes by traffic, travel time, and fare before you book.
          </h1>

          <p className="text-sm sm:text-base opacity-75 max-w-xl leading-relaxed">
            Book bikes, autos, e-rickshaws, cycle rickshaws, or 4 to 8 seater cars from any pickup to any destination. Rider X scores congestion and signal delays so you avoid jammed shortest-distance roads.
          </p>

          {/* Route Estimator Card */}
          <div className="glass-card rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between text-xs font-medium opacity-75">
              <span>Route & fare check</span>
              <span>Preview only — nothing saved until sign-in</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <LocationInput
                label="Pickup"
                value={pickup}
                presets={locations}
                accent="cyan"
                isMapPinActive={mapClickMode === 'pickup'}
                onToggleMapPin={() => setMapClickMode(mapClickMode === 'pickup' ? 'none' : 'pickup')}
                onChange={(pt) => {
                  setPickup(pt);
                  runPreview(selectedVehicleId, pt, drop);
                }}
              />
              <LocationInput
                label="Destination"
                value={drop}
                presets={locations}
                accent="amber"
                isMapPinActive={mapClickMode === 'drop'}
                onToggleMapPin={() => setMapClickMode(mapClickMode === 'drop' ? 'none' : 'drop')}
                onChange={(pt) => {
                  setDrop(pt);
                  runPreview(selectedVehicleId, pickup, pt);
                }}
              />
            </div>

            {/* Vehicle Selector */}
            <div className="flex flex-wrap gap-1.5">
              {vehicles.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setSelectedVehicleId(v.id);
                    runPreview(v.id, pickup, drop);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium border transition-colors ${
                    selectedVehicleId === v.id ? 'rx-accent-pill font-semibold' : 'opacity-80 hover:opacity-100'
                  }`}
                  style={selectedVehicleId !== v.id ? { borderColor: 'var(--rx-border-subtle)' } : undefined}
                >
                  <img
                    src={getVehicleMedia(v.slug).image}
                    alt={v.name}
                    className="h-5 w-7 rounded bg-white object-contain p-0.5 border border-slate-200"
                  />
                  <span>{v.name} ({v.seating_capacity}S)</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleBookClick}
                className="rx-btn-primary rounded-md px-5 py-2.5 text-sm inline-flex items-center gap-2 transition-colors"
              >
                {user ? 'Book this ride' : 'Sign in to book'}
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => runPreview()}
                disabled={analyzing}
                className="rounded-md border px-4 py-2.5 text-xs font-medium opacity-80 hover:opacity-100 transition-colors"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                {analyzing ? 'Calculating...' : 'Refresh routes'}
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Live Map + Selected Route Summary */}
        <div className="lg:col-span-6 space-y-3">
          <RideMap
            pickup={pickup}
            drop={drop}
            routes={preview?.route_analysis.routes || []}
            selectedRouteId={selectedRoute?.id}
            onSelectRoute={(r) => setSelectedRoute(r)}
            onMapClick={mapClickMode !== 'none' ? handleMapClick : undefined}
            heightClass="h-[380px]"
          />

          {preview && (
            <div className="glass-card rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold rx-accent-text">
                  All {preview.route_analysis.routes.length} Analyzed Corridors (Click to Switch)
                </span>
                {selectedRoute && (
                  <span className="font-mono text-xs sm:text-sm font-semibold">
                    {selectedRoute.distance_km} km · {selectedRoute.estimated_duration_min} min (
                    {selectedRoute.avg_speed_kmph} km/h) ·{' '}
                    <span className="rx-accent-text">{formatINR(selectedRoute.estimated_fare)}</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {preview.route_analysis.routes.map((rt) => {
                  const isSel = selectedRoute?.id === rt.id;
                  return (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => setSelectedRoute(rt)}
                      className={`text-left rounded-md border p-2.5 transition-all ${
                        isSel
                          ? 'border-cyan-400 bg-cyan-500/10 ring-1 ring-cyan-400/50'
                          : 'border-slate-700/40 hover:border-slate-500/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold truncate">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: rt.color }}
                          />
                          <span className="truncate">{rt.name}</span>
                        </span>
                        <span className="font-mono text-xs font-bold rx-accent-text shrink-0">
                          {formatINR(rt.estimated_fare)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] opacity-75">
                        <span>
                          {rt.distance_km} km · {rt.estimated_duration_min} min · {rt.traffic_level}
                        </span>
                        <div className="flex gap-1">
                          {rt.is_ai_recommended && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                              AI Best
                            </span>
                          )}
                          {rt.is_shortest_distance && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              Shortest
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedRoute?.fare_breakdown && (
                <div
                  className="rounded-md border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 opacity-90"
                  style={{ borderColor: 'var(--rx-border-subtle)' }}
                >
                  <span>
                    Fare Breakdown: Base {formatINR(selectedRoute.fare_breakdown.base_fare)} + Distance{' '}
                    {formatINR(selectedRoute.fare_breakdown.distance_cost)} + Time{' '}
                    {formatINR(selectedRoute.fare_breakdown.time_cost)}
                    {selectedRoute.fare_breakdown.congestion_surcharge > 0
                      ? ` + Congestion ${formatINR(selectedRoute.fare_breakdown.congestion_surcharge)}`
                      : ''}
                  </span>
                  <span className="font-mono font-bold rx-accent-text">
                    = {formatINR(selectedRoute.estimated_fare)}
                  </span>
                </div>
              )}

              <p className="text-xs opacity-80 leading-relaxed">{preview.route_analysis.ai_summary}</p>
            </div>
          )}
        </div>
      </section>

      {/* 4-Point Grid: What Rider X Actually Does */}
      <section className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-10">
        <div className="mb-6">
          <h2 className="text-2xl font-bold">How the booking flow works</h2>
          <p className="text-sm opacity-70 mt-1">
            Four steps from choosing any location on Earth to completing payment and expense tracking.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="glass-card rounded-lg p-5 space-y-2">
            <div className="font-mono text-xs rx-accent-text font-semibold">01 / Multi-route ML</div>
            <h3 className="font-bold text-base">Time beats raw kilometres</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              The Python scikit-learn engine compares expressways, bypasses, and inner arterials so heavy-signal roads do not win by distance alone.
            </p>
          </div>

          <div className="glass-card rounded-lg p-5 space-y-2">
            <div className="font-mono text-xs rx-accent-text font-semibold">02 / Fleet matching</div>
            <h3 className="font-bold text-base">Ranked by pickup ETA</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              Verified captains across 9 vehicle tiers are scored on proximity distance, expected arrival minutes, and trip rating.
            </p>
          </div>

          <div className="glass-card rounded-lg p-5 space-y-2">
            <div className="font-mono text-xs rx-accent-text font-semibold">03 / Boarding gate</div>
            <h3 className="font-bold text-base">4-digit OTP before start</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              The C++20 Crow backend blocks ride start until your 4-digit OTP matches, then tracks live polyline progress to drop-off.
            </p>
          </div>

          <div className="glass-card rounded-lg p-5 space-y-2">
            <div className="font-mono text-xs rx-accent-text font-semibold">04 / Ledger & analytics</div>
            <h3 className="font-bold text-base">UPI, cash, and route spend</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              Pay before or after the trip via UPI or cash. Every completed trip rolls into monthly and corridor-wise expense charts.
            </p>
          </div>
        </div>
      </section>

      {/* Fleet Rate Cards */}
      <section className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-bold">Vehicle categories and rates</h2>
            <p className="text-sm opacity-70 mt-1">
              Two-wheelers, three-wheelers, and 4 to 8 seater cars with transparent base and per-km pricing.
            </p>
          </div>
          <Link to="/fleet" className="text-sm font-semibold rx-accent-text hover:underline inline-flex items-center gap-1">
            View full specifications <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {vehicles.map((v) => (
            <div key={v.id} className="group glass-card rounded-lg p-5 flex flex-col justify-between space-y-3">
              <div className="space-y-3">
                <VehicleVisual slug={v.slug} name={v.name} heightClass="h-40" />
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-bold text-base">{v.name}</h3>
                  <span className="font-mono text-xs opacity-75">{v.seating_capacity} seats</span>
                </div>
                <p className="mt-1.5 text-xs opacity-75 leading-relaxed">{v.description}</p>
              </div>

              <div
                className="pt-3 border-t flex items-center justify-between text-xs"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                <span className="font-mono">
                  {formatINR(v.base_fare)} base + {formatINR(v.per_km_rate)}/km
                </span>
                <span className="opacity-70">
                  {v.fuel_type} · {v.ac_available ? 'AC' : 'Open'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <PublicFooter />
    </div>
  );
};
