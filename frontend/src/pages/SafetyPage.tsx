import React from 'react';
import { Link } from 'react-router-dom';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const SafetyPage: React.FC = () => {
  const checks = [
    {
      code: 'OTP Gate',
      title: '4-digit code verified before trip start',
      desc: 'The server rejects any transition to in-progress until the driver or passenger submits the exact 4-digit booking OTP.',
    },
    {
      code: 'KYC Audit',
      title: 'Driver documents approved by Admin',
      desc: 'Driving license, vehicle RC, and insurance numbers are stored and reviewed before a captain can go online.',
    },
    {
      code: 'Live Map',
      title: 'Polyline progress tracking',
      desc: 'Active rides track live latitude/longitude along the selected route polyline with remaining ETA updates.',
    },
    {
      code: '2W Gear',
      title: 'Helmet & vehicle specifications',
      desc: 'Two-wheeler bookings include helmet specs and vehicle plate details upfront prior to boarding.',
    },
    {
      code: 'Auth Lock',
      title: 'Zero unauthenticated DB writes',
      desc: 'Guest previews never enter the database. All bookings, payments, and support tickets require signed JWT auth.',
    },
    {
      code: 'Support',
      title: '24/7 Helpline & ticket tracking',
      desc: 'Toll-free helpline +91 1800-120-7433 and logged-in support tickets tied to your account.',
    },
  ];

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 py-12 space-y-10">
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-2">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              Safety controls enforced at every stage of a ride.
            </h1>
            <p className="text-sm sm:text-base opacity-75 leading-relaxed">
              Verification checks are enforced in the C++20 backend and PostgreSQL schema rather than left as front-end labels.
            </p>
          </div>
          <div className="glass-card rounded-lg px-5 py-3.5 shrink-0">
            <div className="text-xs opacity-65">24/7 Safety Helpline</div>
            <div className="font-mono text-lg font-bold rx-accent-text mt-0.5">+91 1800-120-7433</div>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {checks.map((c) => (
            <div key={c.code} className="glass-card rounded-lg p-5 space-y-2">
              <div className="font-mono text-xs rx-accent-text font-semibold">{c.code}</div>
              <h2 className="text-base font-bold">{c.title}</h2>
              <p className="text-xs opacity-75 leading-relaxed">{c.desc}</p>
            </div>
          ))}
        </section>

        <section className="glass-card rounded-lg p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold">Need to report an issue or verify a trip?</h3>
            <p className="text-xs opacity-75 mt-1">
              Sign in and submit a support ticket directly from the Contact page.
            </p>
          </div>
          <Link to="/contact" className="rx-btn-primary rounded-md px-5 py-2.5 text-xs">
            Open Contact Support
          </Link>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
};
