import React from 'react';
import { Link } from 'react-router-dom';

export const PublicFooter: React.FC = () => {
  return (
    <footer className="border-t rx-surface mt-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-2.5">
            <div className="text-lg font-bold font-display">
              Rider <span className="rx-accent-text">X</span>
            </div>
            <p className="text-xs opacity-70 leading-relaxed">
              Multi-route booking across Bikes, Rickshaws, E-Rickshaws, Autos, and 4 to 8 Seater Cars with traffic-aware ETA and fare estimation.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold opacity-60 mb-3">Company</h3>
            <ul className="space-y-2 text-sm opacity-80">
              <li><Link to="/" className="hover:underline">Home</Link></li>
              <li><Link to="/about" className="hover:underline">About Us</Link></li>
              <li><Link to="/safety" className="hover:underline">Safety</Link></li>
              <li><Link to="/contact" className="hover:underline">Contact Us</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold opacity-60 mb-3">Services</h3>
            <ul className="space-y-2 text-sm opacity-80">
              <li><Link to="/fleet" className="hover:underline">Bike, Auto & E-Rickshaw</Link></li>
              <li><Link to="/fleet" className="hover:underline">4 to 8 Seater Cars</Link></li>
              <li><Link to="/book" className="hover:underline">Route Analyzer</Link></li>
              <li><Link to="/analytics" className="hover:underline">Expense Analytics</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold opacity-60 mb-3">Account & Support</h3>
            <ul className="space-y-2 text-sm opacity-80">
              <li><Link to="/auth" className="hover:underline">Customer Login / Sign Up</Link></li>
              <li><Link to="/auth" className="hover:underline">Captain (Driver) Portal</Link></li>
              <li><Link to="/dashboard" className="hover:underline">Rider Dashboard</Link></li>
              <li className="text-xs opacity-65 pt-1">Helpline: +91 1800-120-7433</li>
            </ul>
          </div>
        </div>

        <div
          className="mt-10 pt-6 border-t flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs opacity-60"
          style={{ borderColor: 'var(--rx-border-subtle)' }}
        >
          <span>© {new Date().getFullYear()} Rider X Mobility. Customer data is stored only after sign-in.</span>
          <span>C++20 Crow · Python FastAPI · PostgreSQL</span>
        </div>
      </div>
    </footer>
  );
};
