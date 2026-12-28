import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowUpDown,
  Bike,
  CalendarClock,
  Car,
  Check,
  CreditCard,
  Fuel,
  Luggage,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { api, formatINR } from '../api';
import { RideMap } from '../components/RideMap';
import { LocationInput } from '../components/LocationInput';
import { VehicleVisual } from '../components/VehicleVisual';
import {
  RankedDriver,
  RouteAnalysisResponse,
  RouteOption,
  SavedLocation,
  VehicleCategory,
} from '../types';

export const BookRidePage: React.FC = () => {
  const navigate = useNavigate();

  const [vehicles, setVehicles] = useState<VehicleCategory[]>([]);
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [vehicleFilter, setVehicleFilter] = useState<'all' | 'compact' | 'cars'>('all');
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleCategory | null>(null);

  const [pickup, setPickup] = useState<{ name: string; lat: number; lng: number }>({
    name: 'Connaught Place (Central Park)',
    lat: 28.6315,
    lng: 77.2167,
  });
  const [drop, setDrop] = useState<{ name: string; lat: number; lng: number }>({
    name: 'IGI Airport Terminal 3',
    lat: 28.5562,
    lng: 77.1,
  });
  const [mapClickMode, setMapClickMode] = useState<'none' | 'pickup' | 'drop'>('none');
  const [departureHour, setDepartureHour] = useState<number>(9);

  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<RouteAnalysisResponse | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<RouteOption | null>(null);
  const [selectedDriver, setSelectedDriver] = useState<RankedDriver | null>(null);

  // Booking options
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(() => {
    const d = new Date(Date.now() + 3600 * 1000 * 3);
    return d.toISOString().slice(0, 16);
  });
  const [paymentTiming, setPaymentTiming] = useState<'post_ride' | 'pre_ride'>('post_ride');
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'wallet' | 'cash'>('upi');
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [promoBalance, setPromoBalance] = useState<number>(0);
  const [upiId, setUpiId] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get('/vehicles'), api.get('/locations'), api.get('/passenger/wallet').catch(() => null)]).then(
      ([vRes, lRes, wRes]) => {
        const vList: VehicleCategory[] = vRes.data.vehicles || [];
        setVehicles(vList);
        const defaultCar = vList.find((v) => v.slug === 'car-5') || vList[0];
        if (defaultCar) setSelectedVehicle(defaultCar);
        setLocations(lRes.data.locations || []);
        if (wRes?.data) {
          setWalletBalance(Number(wRes.data.balance ?? 0));
          setPromoBalance(Number(wRes.data.promo_balance ?? 0));
        }
      }
    );
  }, []);

  const runAnalysis = async (veh = selectedVehicle, p = pickup, d = drop, hr = departureHour) => {
    if (!veh) return;
    setAnalyzing(true);
    setError('');
    try {
      const res = await api.post<RouteAnalysisResponse>('/routes/analyze', {
        pickup_name: p.name,
        pickup_lat: p.lat,
        pickup_lng: p.lng,
        drop_name: d.name,
        drop_lat: d.lat,
        drop_lng: d.lng,
        vehicle_category_id: veh.id,
        departure_hour: hr,
      });
      setAnalysis(res.data);
      const routes = res.data.route_analysis.routes || [];
      const rec = routes.find((r) => r.is_ai_recommended) || routes[0] || null;
      setSelectedRoute(rec);
      const drivers = res.data.ranked_drivers || [];
      setSelectedDriver(drivers[0] || null);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to analyze routes.');
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    if (selectedVehicle) {
      runAnalysis(selectedVehicle, pickup, drop, departureHour);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVehicle?.id]);

  const filteredVehicles = vehicles.filter((v) => {
    if (vehicleFilter === 'compact') return v.category_group !== 'car';
    if (vehicleFilter === 'cars') return v.category_group === 'car';
    return true;
  });

  const handleMapClick = async (lat: number, lng: number) => {
    let label = `Pinned (${lat.toFixed(3)}, ${lng.toFixed(3)})`;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
      if (r.ok) {
        const d = await r.json();
        if (d?.display_name) label = d.display_name.split(',').slice(0, 2).join(', ');
      }
    } catch {
      // fallback to coords
    }
    if (mapClickMode === 'pickup') {
      const next = { name: label, lat, lng };
      setPickup(next);
      setMapClickMode('none');
      runAnalysis(selectedVehicle, next, drop, departureHour);
    } else if (mapClickMode === 'drop') {
      const next = { name: label, lat, lng };
      setDrop(next);
      setMapClickMode('none');
      runAnalysis(selectedVehicle, pickup, next, departureHour);
    }
  };

  const handleSwap = () => {
    const oldP = pickup;
    const oldD = drop;
    setPickup(oldD);
    setDrop(oldP);
    runAnalysis(selectedVehicle, oldD, oldP, departureHour);
  };

  const handleConfirmBooking = async () => {
    if (!selectedVehicle || !selectedRoute) return;
    setBookingBusy(true);
    setError('');
    try {
      const payload: Record<string, unknown> = {
        vehicle_category_id: selectedVehicle.id,
        driver_id: selectedDriver?.id ?? null,
        pickup_name: pickup.name,
        pickup_lat: pickup.lat,
        pickup_lng: pickup.lng,
        drop_name: drop.name,
        drop_lat: drop.lat,
        drop_lng: drop.lng,
        selected_route_name: selectedRoute.name,
        route_type: selectedRoute.route_type,
        route_polyline: selectedRoute.polyline,
        distance_km: selectedRoute.distance_km,
        estimated_duration_min: selectedRoute.estimated_duration_min,
        traffic_level: selectedRoute.traffic_level,
        ai_confidence: selectedRoute.ai_confidence,
        ai_reason: selectedRoute.ai_explanation,
        estimated_fare: selectedRoute.estimated_fare,
        payment_timing: paymentTiming,
        payment_method: paymentMethod,
        upi_id: paymentMethod === 'upi' ? upiId : '',
      };
      if (isScheduled && scheduledAt) {
        payload.scheduled_at = new Date(scheduledAt).toISOString();
      }
      await api.post('/rides', payload);
      navigate('/rides');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Booking failed.');
    } finally {
      setBookingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-cyan-400" />
            Book a Ride
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Follow 3 simple steps: pick a vehicle, set pickup &amp; drop-off, and choose your route.
          </p>
        </div>
        <button
          onClick={() => runAnalysis()}
          disabled={analyzing}
          className="inline-flex items-center gap-2 rounded-xl bg-cyan-500/15 border border-cyan-500/40 px-4 py-2.5 text-xs font-bold text-cyan-300 hover:bg-cyan-500/25 transition"
        >
          <Zap className="h-4 w-4" />
          {analyzing ? 'Checking Routes...' : 'Refresh Routes'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Step 1: Vehicle Selection */}
      <div className="glass-card rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-200">
              1. Pick Your Vehicle
            </h2>
            <p className="text-xs text-slate-400">
              Choose how many seats you need
            </p>
          </div>
          <div className="inline-flex rounded-md bg-slate-950/70 p-1 border border-slate-800">
            {[
              { id: 'all', label: 'All (9)' },
              { id: 'compact', label: 'Bike / Auto / EV' },
              { id: 'cars', label: 'Cars (4–8 Seater)' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setVehicleFilter(tab.id as any)}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                  vehicleFilter === tab.id ? 'rx-accent-pill' : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          {filteredVehicles.map((v) => {
            const active = selectedVehicle?.id === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVehicle(v)}
                className={`group text-left rounded-lg border p-3 transition-colors space-y-2.5 ${
                  active
                    ? 'rx-accent-pill'
                    : 'border-slate-700/80 bg-slate-800/40 hover:border-cyan-400/50'
                }`}
              >
                <VehicleVisual slug={v.slug} name={v.name} heightClass="h-28" compact />
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                    {v.category_group === 'two_wheeler' ? (
                      <Bike className="h-3.5 w-3.5 rx-accent-text shrink-0" />
                    ) : (
                      <Car className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    )}
                    {v.name}
                  </span>
                  <span className="rounded bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200 shrink-0">
                    <Users className="inline h-3 w-3 mr-0.5" />
                    {v.seating_capacity}S
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 line-clamp-2">{v.description}</div>
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-200">
                    {v.ac_available ? 'AC Cabin' : 'Open-Air'}
                  </span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-200">
                    <Fuel className="inline h-2.5 w-2.5 mr-0.5" />
                    {v.fuel_type}
                  </span>
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                    <Luggage className="inline h-2.5 w-2.5 mr-0.5" />
                    {v.luggage_capacity}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-700/60 flex items-center justify-between text-[11px]">
                  <span className="text-slate-300">Base {formatINR(v.base_fare)}</span>
                  <span className="font-mono font-bold text-emerald-400">
                    {formatINR(v.per_km_rate)}/km
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 2: Location Selection + Interactive Map */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 space-y-4">
          <div className="glass-card rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-200">
                2. Pickup & Destination
              </h2>
              <button
                type="button"
                onClick={handleSwap}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-300 hover:border-cyan-400"
              >
                <ArrowUpDown className="h-3.5 w-3.5" /> Swap
              </button>
            </div>

            <LocationInput
              label="Pickup Location"
              value={pickup}
              presets={locations}
              accent="cyan"
              isMapPinActive={mapClickMode === 'pickup'}
              onToggleMapPin={() => setMapClickMode(mapClickMode === 'pickup' ? 'none' : 'pickup')}
              onChange={(pt) => {
                setPickup(pt);
                runAnalysis(selectedVehicle, pt, drop, departureHour);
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
                runAnalysis(selectedVehicle, pickup, pt, departureHour);
              }}
            />

            {/* Departure Time Simulator for AI Traffic Prediction */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-semibold text-slate-300">
                  Trip Time (Traffic Estimate)
                </span>
                <span className="font-mono font-bold text-cyan-300">
                  {String(departureHour).padStart(2, '0')}:00{' '}
                  {(departureHour >= 8 && departureHour <= 11) ||
                  (departureHour >= 17 && departureHour <= 21)
                    ? '• Busy Hours'
                    : '• Light Traffic'}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={23}
                value={departureHour}
                onChange={(e) => {
                  const hr = Number(e.target.value);
                  setDepartureHour(hr);
                }}
                onMouseUp={() => runAnalysis()}
                onTouchEnd={() => runAnalysis()}
                className="w-full accent-cyan-400"
              />
              <div className="flex justify-between text-[10px] text-slate-500 mt-1">
                <span>00:00 Night</span>
                <span>09:00 Morning Rush</span>
                <span>14:00 Midday</span>
                <span>19:00 Evening Rush</span>
              </div>
            </div>
          </div>

          {/* Driver Matching Ranked List */}
          <div className="glass-card rounded-lg p-5">
            <h2 className="text-base font-bold text-slate-200 mb-3">
              4. Ranked Verified Drivers ({analysis?.ranked_drivers?.length ?? 0})
            </h2>
            {!analysis?.ranked_drivers?.length ? (
              <div className="text-xs text-slate-400 py-4">
                No instant driver online for this exact tier — booking will enter live dispatch queue.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {analysis.ranked_drivers.map((drv, idx) => {
                  const isSel = selectedDriver?.id === drv.id;
                  return (
                    <button
                      key={drv.id}
                      type="button"
                      onClick={() => setSelectedDriver(drv)}
                      className={`w-full text-left rounded-xl border p-3 transition ${
                        isSel
                          ? 'border-emerald-400 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                            #{idx + 1}
                          </span>
                          <span className="text-sm font-bold text-white">{drv.name}</span>
                          <span className="text-xs text-amber-300 font-semibold">
                            ★ {drv.rating_avg}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-bold text-cyan-300">
                          {drv.pickup_eta_min ?? 4} min ETA
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          {drv.vehicle_model} • {drv.vehicle_number}
                        </span>
                        <span>
                          {drv.distance_to_pickup_km ?? 1.2} km away • Match {drv.ai_match_score ?? 94}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Map + AI Route Comparison */}
        <div className="xl:col-span-7 space-y-4">
          <RideMap
            pickup={pickup}
            drop={drop}
            routes={analysis?.route_analysis.routes || []}
            selectedRouteId={selectedRoute?.id}
            onSelectRoute={(r) => setSelectedRoute(r)}
            drivers={analysis?.ranked_drivers || []}
            onMapClick={mapClickMode !== 'none' ? handleMapClick : undefined}
            heightClass="h-[390px]"
          />

          {/* Route Decision Summary */}
          {analysis?.route_analysis && (
            <div className="glass-card rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold rx-accent-text flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4" /> Recommended Route
                </span>
                <span className="rounded bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 border border-slate-700">
                  4 Routes Ready
                </span>
              </div>
              <p className="mt-1.5 text-sm text-slate-100 font-medium">
                {analysis.route_analysis.ai_summary}
              </p>
            </div>
          )}

          {/* 3. Alternative Routes Comparison Grid */}
          <div className="glass-card rounded-lg p-5">
            <h2 className="text-base font-bold text-slate-200 mb-3">
              3. Pick Your Route
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(analysis?.route_analysis.routes || []).map((route) => {
                const isSel = selectedRoute?.id === route.id;
                return (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() => setSelectedRoute(route)}
                    className={`text-left rounded-lg border p-4 transition-all ${
                      isSel
                        ? 'border-cyan-400 bg-cyan-500/10 ring-1 ring-cyan-400/60'
                        : route.is_ai_recommended
                        ? 'border-emerald-500/45 bg-emerald-500/5 hover:border-emerald-400'
                        : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: route.color }}
                          />
                          <span className="text-sm font-bold text-white">{route.name}</span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {isSel && (
                            <span className="inline-flex items-center gap-1 rounded bg-cyan-500/20 px-2 py-0.5 text-[11px] font-bold text-cyan-200 border border-cyan-400/40">
                              <Check className="h-3 w-3" /> Selected
                            </span>
                          )}
                          {route.is_ai_recommended && (
                            <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/35">
                              AI Recommended
                            </span>
                          )}
                          {route.is_shortest_distance && (
                            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 border border-amber-500/30">
                              Shortest km
                            </span>
                          )}
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              route.traffic_level === 'Smooth'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : route.traffic_level === 'Moderate'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {route.traffic_level} traffic
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-lg font-extrabold text-white">
                          {formatINR(route.estimated_fare)}
                        </div>
                        <div className="text-[11px] font-mono text-cyan-300">
                          Reliability {route.ai_confidence}%
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-slate-950/70 p-2.5 text-center border border-slate-800/80">
                      <div>
                        <div className="text-[10px] text-slate-400">Distance</div>
                        <div className="font-mono text-xs font-bold text-white">
                          {route.distance_km} km
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">Live vs Hist</div>
                        <div className="font-mono text-xs font-bold text-emerald-300">
                          {route.estimated_duration_min}m
                          {route.historical_duration_min ? ` / ${route.historical_duration_min}m` : ''}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">Avg Pace</div>
                        <div className="font-mono text-xs font-bold text-amber-300">
                          {route.avg_speed_kmph ?? Math.round((route.distance_km / route.estimated_duration_min) * 60)} km/h
                        </div>
                      </div>
                    </div>

                    {route.fare_breakdown && (
                      <div className="mt-2.5 rounded-lg border border-slate-800/70 bg-slate-950/50 px-2.5 py-2 text-[10px] text-slate-300 flex flex-wrap justify-between gap-1 font-mono">
                        <span>Base {formatINR(route.fare_breakdown.base_fare)}</span>
                        <span>+ Dist {formatINR(route.fare_breakdown.distance_cost)}</span>
                        <span>+ Time {formatINR(route.fare_breakdown.time_cost)}</span>
                        <span>+ Traffic {formatINR(route.fare_breakdown.congestion_surcharge)}</span>
                      </div>
                    )}

                    <p className="mt-2 text-[11px] text-slate-400 leading-relaxed">
                      {route.ai_explanation}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Booking Confirmation, Schedule & Pre/Post Payment */}
          {selectedRoute && (
            <div className="glass-card rounded-lg p-5 space-y-4">
              <h2 className="text-base font-bold text-slate-200">
                5. Confirm &amp; Pay
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Schedule Option */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <CalendarClock className="h-4 w-4 text-cyan-400" />
                      Departure Timing
                    </span>
                    <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setIsScheduled(false)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          !isScheduled ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                        }`}
                      >
                        Ride Now
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsScheduled(true)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          isScheduled ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                        }`}
                      >
                        Schedule
                      </button>
                    </div>
                  </div>
                  {isScheduled ? (
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                    />
                  ) : (
                    <div className="text-xs text-slate-400">
                      Instant dispatch • Driver pickup in{' '}
                      <span className="text-emerald-300 font-semibold">
                        {selectedDriver?.pickup_eta_min ?? 4} mins
                      </span>
                    </div>
                  )}
                </div>

                {/* Payment Timing & Method */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4 text-emerald-400" />
                      Payment Timing
                    </span>
                    <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setPaymentTiming('post_ride')}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          paymentTiming === 'post_ride' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
                        }`}
                      >
                        After Ride
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentTiming('pre_ride')}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          paymentTiming === 'pre_ride' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
                        }`}
                      >
                        Pay Now
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {(['wallet', 'upi', 'cash'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`flex-1 rounded-lg border py-1.5 text-xs font-bold uppercase ${
                          paymentMethod === m
                            ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {m === 'wallet' ? 'Rider X Wallet' : m}
                      </button>
                    ))}
                  </div>
                  {paymentMethod === 'wallet' && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700">
                        Available Cash: <strong className="text-emerald-800">{formatINR(walletBalance)}</strong>
                        {promoBalance > 0 && (
                          <span className="text-amber-700 ml-1.5">• Promo: {formatINR(promoBalance)}</span>
                        )}
                      </span>
                      {(() => {
                        const promoAllowed = Math.min(promoBalance, selectedRoute.estimated_fare * 0.2);
                        const shortfall = Math.max(0, selectedRoute.estimated_fare - (walletBalance + promoAllowed));
                        if (shortfall > 0.01) {
                          return (
                            <span className="text-rose-700 font-semibold">
                              Shortfall: {formatINR(shortfall)} •{' '}
                              <Link to="/wallet" className="underline text-sky-700">
                                Add Money
                              </Link>
                            </span>
                          );
                        }
                        return <span className="text-emerald-700 font-semibold">Ready for Wallet Pay</span>;
                      })()}
                    </div>
                  )}
                  {paymentMethod === 'upi' && paymentTiming === 'pre_ride' && (
                    <input
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="yourname@okbank"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                    />
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-800">
                <div>
                  <div className="text-xs text-slate-400">
                    Selected: <strong className="text-white">{selectedVehicle?.name}</strong> via{' '}
                    <strong className="text-cyan-300">{selectedRoute.name}</strong>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    OTP verification will be required before journey begins.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleConfirmBooking}
                  disabled={bookingBusy}
                  className="rx-btn-primary inline-flex items-center justify-center gap-2 rounded-md px-6 py-3 text-sm transition-colors disabled:opacity-60"
                >
                  <Check className="h-4 w-4" />
                  {bookingBusy
                    ? 'Confirming Ride...'
                    : `Confirm Booking • ${formatINR(selectedRoute.estimated_fare)}`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
