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
          <div className="glass-card rounded-lg p-6 space-y-3">
            <h2 className="text-lg font-bold">How route scoring & segment physics work</h2>
            <p className="text-sm opacity-75 leading-relaxed">
              Every candidate route splits the trip into urban access, highway/expressway trunk, and destination approach segments governed by vehicle-class speed caps (`38–78 km/h`) and peak-hour congestion factors. Rather than picking a route purely from an uncalibrated ML score, Rider X blends ETA savings, traffic variance, and itemized fare efficiency.
            </p>
            <p className="text-xs opacity-70 leading-relaxed">
              For trips beyond 45 km (intercity corridors), duration smoothly respects road-class speed limits so no expressway ever predicts unrealistic speeds.
            </p>
          </div>

          <div className="glass-card rounded-lg p-6 space-y-3">
            <h2 className="text-lg font-bold">AI Model Evaluation & Dataset Transparency</h2>
            <p className="text-xs opacity-75 leading-relaxed">
              Trained using scikit-learn <code className="font-mono">GradientBoostingRegressor</code> on a{' '}
              <strong>3,200-sample Synthetic Urban &amp; Intercity Corridor Benchmark</strong> calibrated to Delhi-NCR &amp; NH-44 speed-flow ranges (80% train / 20% holdout split, seed 42, zero target leakage).
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs pt-1">
              <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                <div className="text-[10px] opacity-65">Holdout MAE</div>
                <div className="font-mono font-bold text-emerald-400">4.68 min</div>
              </div>
              <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                <div className="text-[10px] opacity-65">Holdout RMSE</div>
                <div className="font-mono font-bold text-cyan-300">8.81 min</div>
              </div>
              <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                <div className="text-[10px] opacity-65">Duration R²</div>
                <div className="font-mono font-bold">0.9943</div>
              </div>
              <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                <div className="text-[10px] opacity-65">Split (Train/Test)</div>
                <div className="font-mono font-bold">2,560 / 640</div>
              </div>
            </div>
            <p className="text-[11px] opacity-65 leading-relaxed">
              Note: Offline R² summarizes holdout fit on the synthetic benchmark (8 features: distance, hour, peak flag, congestion index, signal density, highway ratio, delay factor, weather); per-trip UI badges display corridor reliability (%) separately.
            </p>
          </div>
        </section>

        <section className="glass-card rounded-lg p-6 space-y-2">
          <h2 className="text-lg font-bold">Clean Customer State &amp; Demo Boundaries</h2>
          <p className="text-sm opacity-75 leading-relaxed">
            Browsing the site or checking fares on the Home map writes nothing to the database. Customer profiles, bookings, payments, ratings, and support tickets are persisted only after you sign up or log in. Simulated features (live drive progression, demo UPI references, email reset preview code, and optional single-browser driver PIN simulation) are clearly labeled as demo workflows rather than claiming live third-party payment or hardware GPS feeds.
          </p>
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
