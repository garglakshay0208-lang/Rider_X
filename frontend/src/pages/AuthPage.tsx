import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, Phone, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { api } from '../api';
import { evaluatePasswordStrength } from '../lib/validation';
import { VehicleCategory } from '../types';

const STRENGTH_BARS: Record<number, string> = {
  0: 'bg-rose-500',
  1: 'bg-rose-500',
  2: 'bg-amber-400',
  3: 'bg-sky-500',
  4: 'bg-emerald-500',
};

export const AuthPage: React.FC = () => {
  const { loginWithChallenge, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [role, setRole] = useState<'passenger' | 'driver'>('passenger');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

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
    if (mode === 'register') {
      const digits = phone.replace(/\D/g, '');
      if (digits.length < 10) {
        setError('Please enter a valid 10-digit mobile number.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
    }
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const result = await loginWithChallenge(email.trim(), password);
        if (result.status === 'mfa_required') {
          if (result.challenge.mfa_setup_required) {
            navigate('/security/2fa', { state: { challenge: result.challenge } });
          } else {
            navigate('/auth/2fa', { state: { challenge: result.challenge } });
          }
          return;
        }
        routeAfterAuth(result.user.role);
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
        const regResult = await register(payload);
        if (regResult.challenge) {
          navigate('/security/2fa', { state: { challenge: regResult.challenge } });
          return;
        }
        if (regResult.user) {
          routeAfterAuth(regResult.user.role);
        }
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
    setErrorCode('');
    setSubmitting(true);
    try {
      const result = await loginWithChallenge(demoEmail, demoPwd);
      if (result.status === 'mfa_required') {
        if (result.challenge.mfa_setup_required) {
          navigate('/security/2fa', { state: { challenge: result.challenge } });
        } else {
          navigate('/auth/2fa', { state: { challenge: result.challenge } });
        }
        return;
      }
      if (result.status === 'authenticated') {
        routeAfterAuth(result.user.role);
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const pwEval = evaluatePasswordStrength(password);

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <div className="flex-1 mx-auto max-w-6xl w-full px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-6 space-y-6 pt-2">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            Sign in with your details to book rides and track expenses.
          </h1>
          <p className="text-sm sm:text-base opacity-75 leading-relaxed">
            Protected with Argon2id passwords, email verification, single-use reset links, rotating refresh sessions, and Two-Step Verification (TOTP).
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div className="glass-card rounded-lg p-4 space-y-1">
              <div className="font-semibold text-sm">For Passengers</div>
              <p className="text-xs opacity-75">
                Compare 4 routes per trip, verify pickup OTP, manage Wallet &amp; optional 2FA protection.
              </p>
            </div>
            <div className="glass-card rounded-lg p-4 space-y-1">
              <div className="font-semibold text-sm">For Captains (Drivers)</div>
              <p className="text-xs opacity-75">
                Verify email &amp; license KYC, toggle availability, accept dispatches, and enable 2FA security.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 space-y-4">
          <div className="glass-card rounded-lg p-6 sm:p-8">
            <div
              className="grid grid-cols-2 rounded-md border p-1 mb-6"
              style={{ borderColor: 'var(--rx-border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setErrorCode('');
                }}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  mode === 'login' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                  setErrorCode('');
                }}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  mode === 'register' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
                }`}
              >
                Create Account
              </button>
            </div>

            {error && (
              <div className="mb-4 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600 space-y-2">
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
                {errorCode === 'WRONG_PASSWORD' && mode === 'login' && (
                  <Link
                    to={`/forgot-password${email.includes('@') ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
                    className="rx-btn-primary inline-block rounded px-3 py-1.5 text-[11px]"
                  >
                    Forgot Password? Request Reset Link →
                  </Link>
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
                    <label className="block text-xs font-medium opacity-75 mb-1.5">Account Type</label>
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
                    <label className="block text-xs font-medium opacity-75 mb-1">Full Name</label>
                    <div className="relative">
                      <UserIcon className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        name="name"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Your full name"
                        className="input-field !pl-9"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium opacity-75 mb-1">
                      Mobile Number
                    </label>
                    <div className="relative">
                      <Phone className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        name="tel"
                        autoComplete="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="10-digit mobile number (e.g. 9812345678)"
                        className="input-field !pl-9"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">
                  {mode === 'login' ? 'Email, Phone Number, or Username' : 'Email Address'}
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                  <input
                    key={mode === 'login' ? 'login-id' : 'reg-email'}
                    required
                    name={mode === 'login' ? 'username' : 'email'}
                    autoComplete={mode === 'login' ? 'username' : 'email'}
                    type={mode === 'login' ? 'text' : 'email'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      mode === 'login'
                        ? 'Enter your email, phone number, or name'
                        : 'you@example.com'
                    }
                    className="input-field !pl-9"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium opacity-75">Password</label>
                  {mode === 'login' && (
                    <Link
                      to={`/forgot-password${email.includes('@') ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
                      className="text-xs font-semibold rx-accent-text hover:underline"
                    >
                      Forgot Password?
                    </Link>
                  )}
                </div>
                <div className="relative">
                  <Lock className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                  <input
                    key={mode === 'login' ? 'login-pw' : 'reg-pw'}
                    required
                    name="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="input-field !pl-9 !pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label="Toggle password visibility"
                    className="absolute right-3 top-2.5 opacity-60 hover:opacity-100"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {mode === 'register' && password.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((n) => (
                        <div
                          key={n}
                          className={`h-1 rounded-full transition-colors ${
                            n <= pwEval.score ? STRENGTH_BARS[pwEval.score] : 'bg-slate-300'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-[11px] opacity-75">
                      <span>Strength: <strong>{pwEval.label}</strong></span>
                      <span>Min 6 chars (8+ recommended)</span>
                    </div>
                  </div>
                )}
              </div>

              {mode === 'register' && role === 'driver' && (
                <div
                  className="space-y-3 rounded-md border p-3.5"
                  style={{ borderColor: 'var(--rx-border-subtle)' }}
                >
                  <div className="text-xs font-semibold rx-accent-text">Captain Vehicle &amp; KYC</div>
                  <select
                    value={vehicleCatId}
                    onChange={(e) => setVehicleCatId(Number(e.target.value))}
                    className="input-field text-xs"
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
                      className="input-field text-xs"
                    />
                    <input
                      required
                      value={vehicleNumber}
                      onChange={(e) => setVehicleNumber(e.target.value)}
                      placeholder="Plate Number"
                      className="input-field text-xs"
                    />
                  </div>
                  <input
                    required
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder="Driving License Number"
                    className="input-field text-xs"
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

          <div className="glass-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="opacity-70">Demo Driver / Admin Onboarding:</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => fillOpsDemo('vikram@riderx.ai', 'driver123')}
                className="rounded-md border px-3 py-1 font-medium hover:opacity-90"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                Captain Login
              </button>
              <Link
                to="/forgot-password"
                className="rounded-md border px-3 py-1 font-medium hover:opacity-90"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                Forgot Password
              </Link>
              <button
                type="button"
                onClick={() => navigate('/admin-invite')}
                className="rounded-md border px-3 py-1 font-medium hover:opacity-90"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                Accept Admin Invite →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
