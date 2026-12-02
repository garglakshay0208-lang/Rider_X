import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, Phone, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { api } from '../api';
import { VehicleCategory } from '../types';

export const AuthPage: React.FC = () => {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [role, setRole] = useState<'passenger' | 'driver'>('passenger');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');

  const [vehicles, setVehicles] = useState<VehicleCategory[]>([]);
  const [vehicleCatId, setVehicleCatId] = useState<number>(5);
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');

  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api
      .get('/vehicles')
      .then((res) => setVehicles(res.data.vehicles || []))
      .catch(() => {});
  }, []);

  const routeAfterAuth = (userRole: string) => {
    if (userRole === 'admin') navigate('/admin');
    else if (userRole === 'driver') navigate('/driver');
    else navigate('/dashboard');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setErrorCode('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const u = await login(email.trim(), password);
        routeAfterAuth(u.role);
      } else {
        const payload: Record<string, unknown> = {
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
          role,
        };
        if (role === 'driver') {
          payload.vehicle_category_id = vehicleCatId;
          payload.vehicle_model = vehicleModel;
          payload.vehicle_number = vehicleNumber;
          payload.license_number = licenseNumber;
        }
        const u = await register(payload);
        routeAfterAuth(u.role);
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Authentication failed. Please check your details.');
      setErrorCode(err?.response?.data?.code || '');
    } finally {
      setSubmitting(false);
    }
  };

  const fillOpsDemo = async (demoEmail: string, demoPwd: string) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword(demoPwd);
    setError('');
    setSubmitting(true);
    try {
      const u = await login(demoEmail, demoPwd);
      routeAfterAuth(u.role);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <div className="flex-1 mx-auto max-w-6xl w-full px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left Context Column */}
        <div className="lg:col-span-6 space-y-6 pt-2">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            Sign in with your details to book rides and track expenses.
          </h1>
          <p className="text-sm sm:text-base opacity-75 leading-relaxed">
            No customer records are stored in PostgreSQL until you register or log in. Once signed in, your bookings, OTP verifications, UPI or cash payments, and monthly route spend are saved to your account.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div className="glass-card rounded-lg p-4 space-y-1">
              <div className="font-semibold text-sm">For Passengers</div>
              <p className="text-xs opacity-75">
                Compare 4 routes per trip, choose Bike to 8-Seater Van, verify OTP, and export travel history.
              </p>
            </div>
            <div className="glass-card rounded-lg p-4 space-y-1">
              <div className="font-semibold text-sm">For Captains (Drivers)</div>
              <p className="text-xs opacity-75">
                Submit vehicle & license KYC, toggle online status, accept dispatches, and track earnings.
              </p>
            </div>
          </div>
        </div>

        {/* Right Form Card */}
        <div className="lg:col-span-6 space-y-4">
          <div className="glass-card rounded-lg p-6 sm:p-8">
            <div className="grid grid-cols-2 rounded-md border p-1 mb-6" style={{ borderColor: 'var(--rx-border-subtle)' }}>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  mode === 'register' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  mode === 'login' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
                }`}
              >
                Sign In
              </button>
            </div>

            {error && (
              <div className="mb-4 rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-400 space-y-2">
                <div>{error}</div>
                {errorCode === 'ACCOUNT_NOT_FOUND' && mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      const typed = email.trim();
                      if (/^\+?\d[\d\s-]{8,}$/.test(typed)) {
                        setPhone(typed);
                        setEmail('');
                      }
                      setMode('register');
                      setError('');
                      setErrorCode('');
                    }}
                    className="rx-btn-primary rounded px-3 py-1.5 text-[11px]"
                  >
                    Create Account with these details →
                  </button>
                )}
                {errorCode === 'EMAIL_EXISTS' && mode === 'register' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError('');
                      setErrorCode('');
                    }}
                    className="rx-btn-primary rounded px-3 py-1.5 text-[11px]"
                  >
                    Switch to Sign In →
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-medium opacity-70 mb-1.5">Account Type</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['passenger', 'driver'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setRole(r)}
                          className={`rounded-md border py-2 text-xs font-semibold transition-colors ${
                            role === r ? 'rx-accent-pill' : 'opacity-70'
                          }`}
                          style={role !== r ? { borderColor: 'var(--rx-border-subtle)' } : undefined}
                        >
                          {r === 'driver' ? 'Captain (Driver)' : 'Customer'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium opacity-70 mb-1">Full Name</label>
                    <div className="relative">
                      <UserIcon className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Your full name"
                        className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none"
                        style={{ borderColor: 'var(--rx-border-subtle)' }}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium opacity-70 mb-1">
                      Mobile Number <span className="opacity-60">(Same number can link new email profiles)</span>
                    </label>
                    <div className="relative">
                      <Phone className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="10-digit mobile number (e.g. 9812345678)"
                        className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none"
                        style={{ borderColor: 'var(--rx-border-subtle)' }}
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium opacity-70 mb-1">
                  {mode === 'login' ? 'Email, Phone Number, or Username' : 'Email Address'}
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                  <input
                    required
                    type={mode === 'login' ? 'text' : 'email'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      mode === 'login'
                        ? 'Enter email, phone number, or full name'
                        : 'you@example.com'
                    }
                    className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium opacity-70 mb-1">Password</label>
                <div className="relative">
                  <Lock className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                </div>
              </div>

              {mode === 'register' && role === 'driver' && (
                <div className="space-y-3 rounded-md border p-3.5" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                  <div className="text-xs font-semibold rx-accent-text">Captain Vehicle & KYC</div>
                  <select
                    value={vehicleCatId}
                    onChange={(e) => setVehicleCatId(Number(e.target.value))}
                    className="w-full rounded-md border bg-slate-950 px-3 py-2 text-xs text-white"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  >
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.seating_capacity} Seater)
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={vehicleModel}
                      onChange={(e) => setVehicleModel(e.target.value)}
                      placeholder="Vehicle Model"
                      className="rounded-md border bg-slate-950 px-3 py-2 text-xs text-white"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
                    />
                    <input
                      required
                      value={vehicleNumber}
                      onChange={(e) => setVehicleNumber(e.target.value)}
                      placeholder="Plate Number"
                      className="rounded-md border bg-slate-950 px-3 py-2 text-xs text-white"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
                    />
                  </div>
                  <input
                    required
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder="Driving License Number"
                    className="w-full rounded-md border bg-slate-950 px-3 py-2 text-xs text-white"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="rx-btn-primary w-full rounded-md py-2.5 text-sm transition-colors disabled:opacity-60"
              >
                {submitting
                  ? 'Authenticating...'
                  : mode === 'login'
                  ? 'Sign In'
                  : 'Create Account'}
              </button>
            </form>
          </div>

          <div className="glass-card rounded-lg p-4 flex items-center justify-between text-xs">
            <span className="opacity-70">System roles:</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => fillOpsDemo('vikram@riderx.ai', 'driver123')}
                className="rounded-md border px-3 py-1 font-medium hover:opacity-90"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                Captain Login
              </button>
              <button
                type="button"
                onClick={() => fillOpsDemo('admin@riderx.ai', 'admin123')}
                className="rounded-md border px-3 py-1 font-medium hover:opacity-90"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                Admin Login
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
