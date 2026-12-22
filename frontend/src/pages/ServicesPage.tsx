import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BrainCircuit, Car, Clock, Navigation, ShieldCheck, Wallet } from 'lucide-react';

export const ServicesPage: React.FC = () => {
  const services = [
    {
      icon: BrainCircuit,
      title: 'AI Multi-Corridor Route Engine',
      desc: 'Compares real road geometries from OSRM with experimental Gradient Boosting ETA & suitability models—avoiding gridlocked shortest shortcuts.',
      to: '/book',
      cta: 'Try Route Preview',
    },
    {
      icon: Car,
      title: '9-Tier Studio Fleet',
      desc: 'From agile Bikes and E-Rickshaws for metro hops to Executive Sedans, Comfort MPVs, and 8-Seater Maxi Vans for airport teams.',
      to: '/fleet',
      cta: 'Explore Fleet',
    },
    {
      icon: ShieldCheck,
      title: '4-Digit Pickup OTP & SOS Safety',
      desc: 'Backend CSPRNG OTP generation, hashed storage, 5-attempt caps, 15-minute expiry, and verified KYC drivers on every booking.',
      to: '/safety',
      cta: 'Safety Architecture',
    },
    {
      icon: Wallet,
      title: 'Unified Wallet, UPI & Cash Ledger',
      desc: 'Transparent fare breakdown upfront (base + distance + time + congestion) with idempotent settlement and automatic cancellation refunds.',
      to: '/wallet',
      cta: 'Open Wallet Hub',
    },
    {
      icon: Navigation,
      title: 'WebSocket Live Telemetry',
      desc: 'Real-time driver GPS coordinates streamed directly from the C++20 Crow backend alongside clearly labeled Demo simulation controls.',
      to: '/rides',
      cta: 'Track Active Rides',
    },
    {
      icon: Clock,
      title: 'Scheduled Commutes & Corporate Analytics',
      desc: 'Pre-schedule intercity/airport rides and audit every fare, distance, and route corridor via CSV-exportable expense analytics.',
      to: '/analytics',
      cta: 'View Analytics',
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <div className="max-w-3xl space-y-3">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-500/15 text-amber-700 border border-amber-500/30">
          Rider X 2.0 Services
        </span>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900">
          End-to-End Smart Mobility & Dispatch Services
        </h1>
        <p className="text-slate-600 text-base">
          Built on a C++20 high-concurrency core, PostgreSQL ACID ledger, and Python OSRM + ML route intelligence.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {services.map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.title} className="glass-card p-6 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-xl bg-amber-400/20 text-amber-700 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-slate-900">{s.title}</h2>
                <p className="text-sm text-slate-600 leading-relaxed">{s.desc}</p>
              </div>
              <Link
                to={s.to}
                className="inline-flex items-center gap-1.5 text-sm font-bold text-amber-700 hover:text-amber-600"
              >
                {s.cta} <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
};
