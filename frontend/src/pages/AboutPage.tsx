import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const AboutPage: React.FC = () => {
  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-10">
        <section className="max-w-3xl space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Built to compare routes honestly, not default to the shortest jammed road.
          </h1>
          <p className="text-sm sm:text-base opacity-75 leading-relaxed">
            Rider X pairs a C++20 Crow backend and PostgreSQL 18 store with a Python scikit-learn routing model. Every trip request checks four separate corridors and explains the time, congestion, and fare trade-off before you confirm.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="glass-card rounded-lg p-6 space-y-2">
            <h2 className="text-lg font-bold">How route scoring works</h2>
            <p className="text-sm opacity-75 leading-relaxed">
              GradientBoostingRegressor models trained on 3,200 corridor samples predict travel duration and suitability using signal density, highway ratio, hour-of-day peaks, and historical delay variance. An expressway that is 2–3 km longer regularly beats an inner road stuck behind signals.
            </p>
          </div>

          <div className="glass-card rounded-lg p-6 space-y-2">
            <h2 className="text-lg font-bold">Customer data starts empty</h2>
            <p className="text-sm opacity-75 leading-relaxed">
              Browsing the site or checking fares on the Home map writes nothing to PostgreSQL. Customer profiles, bookings, payments, ratings, and support tickets are stored only after you sign up or log in with your own details.
            </p>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-bold">System architecture</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-card rounded-lg p-5 space-y-1.5">
              <div className="font-mono text-xs rx-accent-text font-semibold">Frontend</div>
              <div className="font-bold text-base">React + TypeScript</div>
              <p className="text-xs opacity-75 leading-relaxed">
                Leaflet maps, OpenStreetMap global search, and 4 switchable themes with Vite + Tailwind CSS.
              </p>
            </div>
            <div className="glass-card rounded-lg p-5 space-y-1.5">
              <div className="font-mono text-xs rx-accent-text font-semibold">Backend</div>
              <div className="font-bold text-base">C++20 + Crow</div>
              <p className="text-xs opacity-75 leading-relaxed">
                Multithreaded HTTP server with OpenSSL HMAC-SHA256 JWT auth, OTP checks, and libpqxx queries.
              </p>
            </div>
            <div className="glass-card rounded-lg p-5 space-y-1.5">
              <div className="font-mono text-xs rx-accent-text font-semibold">ML Engine</div>
              <div className="font-bold text-base">Python + FastAPI</div>
              <p className="text-xs opacity-75 leading-relaxed">
                Predicts ETA, fare breakdown, delay risk, and ranks available captains around any pickup point.
              </p>
            </div>
            <div className="glass-card rounded-lg p-5 space-y-1.5">
              <div className="font-mono text-xs rx-accent-text font-semibold">Database</div>
              <div className="font-bold text-base">PostgreSQL 18</div>
              <p className="text-xs opacity-75 leading-relaxed">
                Relational ledger for rides, pre/post UPI and cash payments, driver KYC docs, and analytics.
              </p>
            </div>
          </div>
        </section>

        <div>
          <Link to="/book" className="rx-btn-primary inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm">
            Open Route Analyzer <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
