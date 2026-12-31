import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { LanguageToggle } from './LanguageToggle';

export const PublicNavbar: React.FC = () => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { to: '/', label: t('Home', 'होम') },
    { to: '/about', label: t('About Us', 'हमारे बारे में') },
    { to: '/services', label: t('Services', 'सेवाएँ') },
    { to: '/fleet', label: t('Fleet', 'गाड़ियाँ') },
    { to: '/safety', label: t('Safety', 'सुरक्षा') },
    { to: '/contact', label: t('Contact Us', 'संपर्क करें') },
  ];

  const dashPath =
    user?.role === 'admin' ? '/admin' : user?.role === 'driver' ? '/driver' : '/dashboard';

  return (
    <header className="sticky top-0 z-50 border-b rx-surface">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 sm:px-6 py-3.5">
        <Link to="/" className="text-xl font-bold tracking-tight font-display">
          Rider <span className="rx-accent-text">X</span>
        </Link>

        <nav className="hidden lg:flex items-center gap-1">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
                  isActive ? 'rx-accent-text font-semibold' : 'opacity-75 hover:opacity-100'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="hidden lg:flex items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <LanguageToggle />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-90"
              style={{ borderColor: 'var(--rx-border-subtle)' }}
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 rx-accent-text" />
                  <span>{t('Light', 'लाइट')}</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 rx-accent-text" />
                  <span>{t('Dark', 'डार्क')}</span>
                </>
              )}
            </button>
          </div>

          {user ? (
            <>
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/');
                }}
                className="rounded-md px-3 py-2 text-xs font-medium opacity-75 hover:opacity-100"
              >
                {t('Sign Out', 'लॉग आउट')}
              </button>
              <Link
                to={dashPath}
                className="rx-btn-primary rounded-md px-4 py-2 text-xs transition-colors"
              >
                {t('Open Dashboard', 'डैशबोर्ड खोलें')}
              </Link>
            </>
          ) : (
            <>
              <Link
                to="/auth"
                className="rounded-md px-3 py-2 text-xs font-medium opacity-80 hover:opacity-100"
              >
                {t('Login', 'लॉगिन')}
              </Link>
              <Link
                to="/auth"
                className="rx-btn-primary rounded-md px-4 py-2 text-xs transition-colors"
              >
                {t('Book a Ride', 'सवारी बुक करें')}
              </Link>
            </>
          )}
        </div>

        <div className="lg:hidden flex items-center gap-2">
          <LanguageToggle compact />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle light or dark theme"
            className="rounded-md border p-2"
            style={{ borderColor: 'var(--rx-border-subtle)' }}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 rx-accent-text" />
            ) : (
              <Moon className="h-4 w-4 rx-accent-text" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            className="rounded-md border p-2"
            style={{ borderColor: 'var(--rx-border-subtle)' }}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div
          className="lg:hidden border-t px-4 py-4 space-y-3"
          style={{ backgroundColor: 'var(--rx-surface)', borderColor: 'var(--rx-border-subtle)' }}
        >
          <div className="flex flex-col space-y-1">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `rounded-md px-3 py-2 text-sm font-medium ${
                    isActive ? 'rx-accent-pill font-semibold' : 'opacity-80'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>

          <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--rx-border-subtle)' }}>
            <span className="text-xs font-medium opacity-70">{t('Theme & Language', 'थीम व भाषा')}</span>
            <div className="flex items-center gap-2">
              <LanguageToggle />
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                {theme === 'dark' ? (
                  <>
                    <Sun className="h-3.5 w-3.5 rx-accent-text" /> {t('Light Mode', 'लाइट मोड')}
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5 rx-accent-text" /> {t('Dark Mode', 'डार्क मोड')}
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="pt-1">
            <Link
              to={user ? dashPath : '/auth'}
              onClick={() => setMobileOpen(false)}
              className="rx-btn-primary block w-full rounded-md py-2.5 text-center text-xs"
            >
              {user ? t('Open Dashboard', 'डैशबोर्ड खोलें') : t('Login or Sign Up', 'लॉगिन या नया खाता')}
            </Link>
          </div>
        </div>
      )}
    </header>
  );
};
