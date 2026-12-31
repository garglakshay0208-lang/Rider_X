import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { api, formatINR } from '../api';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';
import { VehicleVisual } from '../components/VehicleVisual';
import { useLanguage } from '../context/LanguageContext';
import { VehicleCategory } from '../types';

export const FleetPage: React.FC = () => {
  const { t } = useLanguage();
  const [vehicles, setVehicles] = useState<VehicleCategory[]>([]);
  const [filter, setFilter] = useState<'all' | 'two_wheeler' | 'three_wheeler' | 'car'>('all');

  useEffect(() => {
    api.get('/vehicles').then((res) => setVehicles(res.data.vehicles || []));
  }, []);

  const list = vehicles.filter((v) => filter === 'all' || v.category_group === filter);

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl sm:text-4xl font-bold">{t('Vehicle categories and tariffs', 'सभी गाड़ियाँ और किराया दर')}</h1>
            <p className="text-sm opacity-75 mt-1">
              {t(
                'Bike, Rickshaw, E-Rickshaw, Auto, and 4, 5, 6, 7 & 8 Seater Cars with exact fare rates.',
                'बाइक, रिक्शा, ई-रिक्शा, ऑटो और 4 से 8 सीटर कारों का बिल्कुल साफ किराया।',
              )}
            </p>
          </div>

          <div className="inline-flex flex-wrap gap-1 rounded-md border p-1" style={{ borderColor: 'var(--rx-border-subtle)' }}>
            {[
              { id: 'all', label: t('All (9)', 'सभी (9)') },
              { id: 'two_wheeler', label: t('Bikes', 'बाइक') },
              { id: 'three_wheeler', label: t('Auto / Rickshaw / EV', 'ऑटो / रिक्शा / EV') },
              { id: 'car', label: t('Cars (4–8 Seater)', 'कारें (4–8 सीट)') },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setFilter(item.id as any)}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filter === item.id ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {list.map((v) => (
            <div key={v.id} className="group glass-card rounded-lg p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <VehicleVisual slug={v.slug} name={v.name} heightClass="h-44" />
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-bold text-lg">{v.name}</h2>
                  <span className="font-mono text-xs rx-accent-text font-semibold">
                    {v.seating_capacity} Seats
                  </span>
                </div>

                <p className="text-xs opacity-75 leading-relaxed">{v.description}</p>

                <div
                  className="grid grid-cols-3 gap-2 rounded-md border p-3 text-center text-xs"
                  style={{ borderColor: 'var(--rx-border-subtle)' }}
                >
                  <div>
                    <div className="text-[11px] opacity-60">Base</div>
                    <div className="font-mono font-semibold">{formatINR(v.base_fare)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] opacity-60">Per km</div>
                    <div className="font-mono font-semibold rx-accent-text">{formatINR(v.per_km_rate)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] opacity-60">Per min</div>
                    <div className="font-mono font-semibold">₹{v.per_min_rate}</div>
                  </div>
                </div>

                <div className="text-xs opacity-75">
                  {v.fuel_type} · {v.luggage_capacity} · {v.ac_available ? 'AC Cabin' : 'Open-Air'}
                </div>
              </div>

              <Link
                to="/book"
                className="rx-btn-primary w-full rounded-md py-2.5 text-xs inline-flex items-center justify-center gap-1.5"
              >
                Compare routes & book <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ))}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
