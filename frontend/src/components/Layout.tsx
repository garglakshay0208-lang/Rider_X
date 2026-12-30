import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Car,
  Compass,
  History,
  Home,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Navigation,
  ShieldCheck,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { formatINR } from '../api';

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!user) return <>{children}</>;

  const passengerLinks = [
    { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
    { to: '/book', label: 'Book Ride', icon: Compass },
    { to: '/rides', label: 'Bookings & Tracking', icon: Navigation },
    { to: '/history', label: 'Travel History', icon: History },
    { to: '/analytics', label: 'Expense Analytics', icon: BarChart3 },
    { to: '/wallet', label: 'Wallet & Hub', icon: Wallet },
    { to: '/security', label: 'Security & 2FA', icon: KeyRound },
  ];

  const driverLinks = [
    { to: '/driver', label: 'Driver Console', icon: Car },
    { to: '/dashboard', label: 'Passenger View', icon: LayoutDashboard },
    { to: '/rides', label: 'Active Trips', icon: Activity },
    { to: '/security', label: 'Security & 2FA', icon: KeyRound },
  ];

  const adminLinks = [
    { to: '/admin', label: 'Admin Console', icon: ShieldCheck },
    { to: '/book', label: 'Route Simulator', icon: Compass },
    { to: '/rides', label: 'All Bookings', icon: Navigation },
    { to: '/security', label: 'Security & 2FA', icon: KeyRound },
  ];

  const links =
    user.role === 'admin' ? adminLinks : user.role === 'driver' ? driverLinks : passengerLinks;

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  const SidebarBody = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <Link to="/" className="mb-6 block px-2">
          <div className="text-xl font-bold tracking-tight font-display">
            Rider <span className="rx-accent-text">X</span>
          </div>
          <div className="text-xs opacity-60">Smart Route Booking</div>
        </Link>

        <div className="mb-5 rounded-lg border p-3" style={{ borderColor: 'var(--rx-border-subtle)' }}>
          <div className="text-sm font-semibold truncate">{user.full_name}</div>
          <div className="text-xs opacity-65 capitalize mt-0.5 flex items-center justify-between gap-2">
            <span>{user.role}</span>
            <Link to="/security" className="text-[11px] font-semibold rx-accent-text hover:underline">
              {user.two_factor_enabled ? '2FA On' : '2FA Off'}
            </Link>
          </div>
          {user.role === 'passenger' && (
            <div
              className="mt-2.5 flex items-center justify-between border-t pt-2 text-xs"
              style={{ borderColor: 'var(--rx-border-subtle)' }}
            >
              <span className="opacity-65">Wallet</span>
              <span className="font-mono font-semibold rx-accent-text">
                {formatINR(user.wallet_balance)}
              </span>
            </div>
          )}
        </div>

        <nav className="space-y-1">
          {links.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive ? 'rx-accent-pill font-semibold' : 'opacity-75 hover:opacity-100'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
          <Link
            to="/"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium opacity-75 hover:opacity-100"
          >
            <Home className="h-4 w-4 shrink-0" />
            <span>Public Website</span>
          </Link>
        </nav>
      </div>

      <div className="space-y-2.5 pt-4 border-t" style={{ borderColor: 'var(--rx-border-subtle)' }}>
        <button
          type="button"
          onClick={toggleTheme}
          className="flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors hover:opacity-90"
          style={{ borderColor: 'var(--rx-border-subtle)' }}
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 rx-accent-text" /> Switch to Light Mode
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 rx-accent-text" /> Switch to Dark Mode
            </>
          )}
        </button>

        <button
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/20"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex">
      <aside className="hidden lg:block w-64 shrink-0 border-r rx-surface sticky top-0 h-screen">
        <SidebarBody />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-500/40 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 rx-surface border-r h-full">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 rounded-md p-1.5 opacity-70"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarBody />
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between border-b rx-surface px-4 py-3">
          <Link to="/" className="font-bold font-display text-lg">
            Rider <span className="rx-accent-text">X</span>
          </Link>
          <button
            onClick={() => setMobileOpen(true)}
            className="rounded-md border p-2"
            style={{ borderColor: 'var(--rx-border-subtle)' }}
          >
            <Menu className="h-5 w-5" />
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
