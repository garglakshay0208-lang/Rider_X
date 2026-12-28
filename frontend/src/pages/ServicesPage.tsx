import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const ServicesPage: React.FC = () => {
  const coreModules = [
    {
      title: 'Four-corridor road scoring',
      desc: 'Fetches road geometries via OSRM and evaluates predicted travel duration, traffic density, and signal wait times across four candidate corridors.',
      to: '/book',
      cta: 'Preview routes',
    },
    {
      title: 'Nine studio vehicle tiers',
      desc: 'Two-wheelers, cycle rickshaws, e-rickshaws, autos, compact hatches, sedans, MPVs, SUVs, and 8-seater vans with exact base and per-km pricing.',
      to: '/fleet',
      cta: 'View rates',
    },
    {
      title: 'PIN-gated boarding',
      desc: 'Backend generates a hashed 4-digit boarding OTP per trip with attempt limits and expiry so rides start only when verified at pickup.',
      to: '/safety',
      cta: 'Read safety spec',
    },
    {
      title: 'Wallet & separate ledger',
      desc: 'Supports cash, UPI, and Rider X Wallet payments with idempotency keys and automatic wallet refunds when pre-paid trips cancel.',
      to: '/wallet',
      cta: 'Open wallet hub',
    },
  ];

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-10">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            What Rider X does on every trip.
          </h1>
          <p className="text-sm sm:text-base opacity-80 leading-relaxed">
            Built on a C++20 Crow backend, PostgreSQL 18 ACID ledger, and Python FastAPI route evaluation without hidden markups or fake GPS streams.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {coreModules.map((s) => (
            <div key={s.title} className="glass-card rounded-lg p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <h2 className="text-base font-bold">{s.title}</h2>
                <p className="text-xs opacity-75 leading-relaxed">{s.desc}</p>
              </div>
              <Link
                to={s.to}
                className="inline-flex items-center gap-1.5 text-xs font-bold rx-accent-text hover:underline"
              >
                {s.cta} <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ))}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
