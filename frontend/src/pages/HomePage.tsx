import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { api, formatINR } from '../api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';
import { RideMap } from '../components/RideMap';
import { LocationInput } from '../components/LocationInput';
import { VehicleVisual } from '../components/VehicleVisual';
import { getVehicleMedia } from '../lib/vehicleMedia';
import { RouteAnalysisResponse, RouteOption, SavedLocation, VehicleCategory } from '../types';

export const HomePage: React.FC = () => {
  const { user } = useAuth();
  const { t } = useLanguage();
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
  const [showFareSplit, setShowFareSplit] = useState(false);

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

      {/* Hero: Direct Estimator */}
      <section className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6 space-y-5">
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.12]">
            {t('Compare four routes before you book a ride.', 'सवारी बुक करने से पहले 4 रास्ते और पक्का किराया देखें।')}
          </h1>

          <p className="text-sm sm:text-base opacity-80 max-w-xl leading-relaxed">
            {t(
              'Enter a pickup and drop-off to view road distance, traffic delay estimates, and exact itemized fares across two-wheelers, auto rickshaws, sedans, SUVs, and vans.',
              'पिकअप और जाने की जगह डालें और बाइक, ऑटो, ई-रिक्शा, सेडान, SUV और वैन का पक्का किराया व समय तुरंत देखें।',
            )}
          </p>

          {/* Quick Booking Card */}
          <div className="glass-card rounded-lg p-5 space-y-4">
            <div className="text-xs font-semibold opacity-75">
              {t('Route locations', 'सफर की जगह')}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <LocationInput
                label={t('Pickup', 'कहाँ से चलना है (Pickup)')}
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
                label={t('Drop-off', 'कहाँ जाना है (Drop)')}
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

            <div className="space-y-2">
              <div className="text-xs font-semibold opacity-75">
                {t('Vehicle tier', 'गाड़ी चुनें')}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {vehicles.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setSelectedVehicleId(v.id);
                      runPreview(v.id, pickup, drop);
                    }}
                    className={`flex items-center gap-2 rounded-md p-2 text-left text-xs font-medium border transition-colors ${
                      selectedVehicleId === v.id
                        ? 'rx-accent-pill font-semibold'
                        : 'opacity-85 hover:opacity-100'
                    }`}
                    style={selectedVehicleId !== v.id ? { borderColor: 'var(--rx-border-subtle)' } : undefined}
                  >
                    <img
                      src={getVehicleMedia(v.slug).image}
                      alt={v.name}
                      className="h-7 w-10 rounded bg-white object-contain p-0.5 border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{v.name.split(' (')[0]}</div>
                      <div className="text-[11px] opacity-70">{v.seating_capacity} Seats · {formatINR(v.base_fare)}+</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleBookClick}
                className="rx-btn-primary rounded-md px-6 py-3 text-sm inline-flex items-center gap-2 transition-colors"
              >
                {user ? t('Book This Ride', 'यह सवारी बुक करें') : t('Sign In & Book Ride', 'लॉगिन करें और बुक करें')}
                <ArrowRight className="h-4 w-4" />
              </button>
              {analyzing && <span className="text-xs opacity-70 font-mono">{t('Recalculating routes...', 'रास्ते जांचे जा रहे हैं...')}</span>}
            </div>
          </div>
        </div>

        {/* Right Column: Live Map + Simple Route Picker */}
        <div className="lg:col-span-6 space-y-3">
          <RideMap
            pickup={pickup}
            drop={drop}
            routes={preview?.route_analysis.routes || []}
            selectedRouteId={selectedRoute?.id}
            onSelectRoute={(r) => setSelectedRoute(r)}
            onMapClick={mapClickMode !== 'none' ? handleMapClick : undefined}
            heightClass="h-[360px]"
          />

          {preview && (
            <div className="glass-card rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold">
                  {t('Route options', 'रास्ते के विकल्प')} ({preview.route_analysis.routes.length})
                </span>
                {selectedRoute && (
                  <span className="font-mono text-xs sm:text-sm font-bold">
                    {selectedRoute.estimated_duration_min} {t('min', 'मिनट')} · {selectedRoute.distance_km} km ·{' '}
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
                      className={`text-left rounded-lg border p-3 transition-all ${
                        isSel
                          ? 'border-cyan-400 bg-cyan-500/10 ring-1 ring-cyan-400/50'
                          : 'border-slate-700/35 hover:border-slate-500/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold truncate">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: rt.color }}
                          />
                          <span className="truncate">{rt.name.split(' (')[0]}</span>
                        </span>
                        <span className="font-mono text-sm font-bold rx-accent-text shrink-0">
                          {formatINR(rt.estimated_fare)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] opacity-80">
                        <span>
                          <strong>{rt.estimated_duration_min} {t('min', 'मिनट')}</strong> · {rt.distance_km} km · {rt.traffic_level}
                        </span>
                        <div className="flex gap-1">
                          {rt.is_ai_recommended && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                              {t('Fastest', 'सबसे तेज़')}
                            </span>
                          )}
                          {rt.is_shortest_distance && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              {t('Shortest', 'सबसे छोटा')}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedRoute?.fare_breakdown && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowFareSplit((s) => !s)}
                    className="text-xs font-semibold rx-accent-text hover:underline"
                  >
                    {showFareSplit ? t('Hide fare breakdown', 'किराए का विवरण छुपाएँ') : t('See exact fare breakdown', 'किराए का पूरा हिसाब देखें')}
                  </button>
                  {showFareSplit && (
                    <div
                      className="mt-2 rounded-lg border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 opacity-90"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
                    >
                      <span>
                        {t('Base', 'शुरुआती')} {formatINR(selectedRoute.fare_breakdown.base_fare)} + {t('Distance', 'दूरी')}{' '}
                        {formatINR(selectedRoute.fare_breakdown.distance_cost)} + {t('Time', 'समय')}{' '}
                        {formatINR(selectedRoute.fare_breakdown.time_cost)}
                        {selectedRoute.fare_breakdown.congestion_surcharge > 0
                          ? ` + ${t('Traffic', 'ट्रैफिक')} ${formatINR(selectedRoute.fare_breakdown.congestion_surcharge)}`
                          : ''}
                      </span>
                      <span className="font-mono font-bold rx-accent-text">
                        {t('Total', 'कुल')} {formatINR(selectedRoute.estimated_fare)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 4-Point Workflow Grid */}
      <section className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-8">
        <div className="mb-5">
          <h2 className="text-2xl font-bold">{t('How every ride works for you', 'हर सफर कैसे काम करता है')}</h2>
          <p className="text-sm opacity-75 mt-1">
            {t(
              'Clear routes, fixed prices before sitting, 4-number boarding PIN, and clean payment records.',
              'साफ रास्ते, बैठने से पहले पक्का किराया, 4 अंकों का सुरक्षा पिन और सटीक रसीद।',
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="glass-card rounded-lg p-5 space-y-2">
            <h3 className="font-bold text-base">{t('4 road choices per trip', 'हर यात्रा के 4 रास्ते')}</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              {t(
                'Compares 4 separate road paths by highway ratio, road speed, and delay risk instead of forcing you onto one jammed street.',
                'एक ही जाम वाली सड़क पर जाने की बजाय 4 अलग-अलग रास्तों का समय और ट्रैफिक दिखाता है।',
              )}
            </p>
          </div>

          <div className="glass-card rounded-lg p-5 space-y-2">
            <h3 className="font-bold text-base">{t('Exact Rupee fares upfront', 'पहले से पक्का किराया')}</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              {t(
                'Base fare, distance rate, trip minutes, and peak charges are calculated cleanly before you lock a ride — zero bargaining.',
                'शुरुआती किराया, किलोमीटर रेट और समय शुल्क बैठने से पहले ही तय हो जाता है — कोई मोलभाव नहीं।',
              )}
            </p>
          </div>

          <div className="glass-card rounded-lg p-5 space-y-2">
            <h3 className="font-bold text-base">{t('4-number secret PIN gate', '4 अंकों का सुरक्षा पिन')}</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              {t(
                'Your trip cannot begin until you match the vehicle number plate and tell your driver the private 4-digit boarding PIN.',
                'जब तक आप गाड़ी नंबर मिलाकर ड्राइवर को 4 अंकों का कोड नहीं बताते, सफर शुरू नहीं होता।',
              )}
            </p>
          </div>

          <div className="glass-card rounded-lg p-5 space-y-2">
            <h3 className="font-bold text-base">{t('Cash, UPI & ₹0 start Wallet', 'कैश, UPI व ₹0 वॉलेट')}</h3>
            <p className="text-xs opacity-75 leading-relaxed">
              {t(
                'Pay directly in Cash, add exact Rupees via UPI, and track every trip or refund safely even after signing out.',
                'चाहे नकद (Cash) दें या UPI से वॉलेट भरें — लॉगआउट करने पर भी आपका बैलेंस और रसीद सुरक्षित रहते हैं।',
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Fleet Rate Cards */}
      <section className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-bold">{t('Vehicle categories and rates', 'सभी गाड़ियाँ और किराया दर')}</h2>
            <p className="text-sm opacity-70 mt-1">
              {t(
                'Two-wheelers, three-wheelers, and 4 to 8 seater cars with transparent base and per-km pricing.',
                'बाइक, ऑटो, ई-रिक्शा और 4 से 8 सीटर कारों का साफ शुरुआती और प्रति किलोमीटर किराया।',
              )}
            </p>
          </div>
          <Link to="/fleet" className="text-sm font-semibold rx-accent-text hover:underline inline-flex items-center gap-1">
            {t('View full specifications', 'पूरी जानकारी देखें')} <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {vehicles.map((v) => (
            <div key={v.id} className="glass-card rounded-lg p-5 flex flex-col justify-between space-y-3">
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
