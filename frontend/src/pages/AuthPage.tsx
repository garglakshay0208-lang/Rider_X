import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, KeyRound, Lock, Mail, Phone, User as UserIcon } from 'lucide-react';
import { MfaChallengeResponse, useAuth } from '../context/AuthContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { api } from '../api';
import { VehicleCategory } from '../types';

function getPasswordStrength(pw: string): {
  score: number;
  label: string;
  barClass: string;
  hint: string;
} {
  if (!pw) return { score: 0, label: '', barClass: 'bg-slate-700', hint: '' };
  let score = 0;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 1) return { score: 1, label: 'Weak', barClass: 'bg-rose-500', hint: 'Use 8+ chars with numbers or mixed case' };
  if (score === 2) return { score: 2, label: 'Fair', barClass: 'bg-amber-400', hint: 'Add uppercase letters or a symbol for stronger security' };
  if (score === 3) return { score: 3, label: 'Good', barClass: 'bg-cyan-400', hint: 'Good strength' };
  return { score: 4, label: 'Strong', barClass: 'bg-emerald-400', hint: 'Strong password' };
}

export const AuthPage: React.FC = () => {
  const { loginWithChallenge, register, setSession } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'mfa'>('login');
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallengeResponse | null>(null);
  const [mfaSecretBase32, setMfaSecretBase32] = useState('');
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[]>([]);
  const [mfaCode, setMfaCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [role, setRole] = useState<'passenger' | 'driver'>('passenger');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot Password / Email Verification state
  const [resetEmail, setResetEmail] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'verify'>('request');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [codePreview, setCodePreview] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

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
    setInfoMsg('');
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
          setMfaChallenge(result.challenge);
          setMode('mfa');
          if (result.challenge.mfa_setup_required) {
            const enroll = await api.post('/admin/mfa/enroll', {
              mfa_challenge_token: result.challenge.mfa_challenge_token,
            });
            setMfaSecretBase32(enroll.data.secret_base32 || '');
            setMfaRecoveryCodes(enroll.data.recovery_codes || []);
          }
          return;
        }
        routeAfterAuth(result.user.role);
      } else if (mode === 'register') {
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

  const handleSendResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const res = await api.post('/auth/forgot-password', { email: resetEmail.trim() });
      setCodePreview(res.data.verification_code_preview || '');
      setInfoMsg(res.data.message);
      setResetStep('verify');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not send verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyAndReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const res = await api.post('/auth/reset-password', {
        email: resetEmail.trim(),
        code: resetCode.trim(),
        new_password: newPassword,
      });
      setSession(res.data.token, res.data.user);
      routeAfterAuth(res.data.user.role);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError('');
    setSubmitting(true);
    try {
      const endpoint = mfaChallenge.mfa_setup_required
        ? '/admin/mfa/verify-enrollment'
        : '/admin/mfa/verify';
      const payload = useRecovery
        ? { mfa_challenge_token: mfaChallenge.mfa_challenge_token, recovery_code: mfaCode.trim() }
        : { mfa_challenge_token: mfaChallenge.mfa_challenge_token, code: mfaCode.trim() };
      const res = await api.post(endpoint, payload);
      setSession(res.data.token, res.data.user, res.data.refresh_token);
      routeAfterAuth(res.data.user.role);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'MFA verification failed.');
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
      if (result.status === 'authenticated') {
        routeAfterAuth(result.user.role);
      }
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
            Log back in anytime with the same email and password—or link a new email profile to your mobile number. Forgot your password? Verify your email with a 6-digit code to reset and sign back in instantly.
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
                  setMode('login');
                  setError('');
                  setErrorCode('');
                  setInfoMsg('');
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
                  setInfoMsg('');
                }}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  mode === 'register' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
                }`}
              >
                Create Account
              </button>
            </div>

            {infoMsg && (
              <div className="mb-4 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-300 space-y-1.5">
                <div>{infoMsg}</div>
                {codePreview && (
                  <div className="rounded bg-slate-950/80 border border-slate-700 px-3 py-2 flex items-center justify-between">
                    <span className="text-[11px] opacity-80">Email Verification Code:</span>
                    <span className="font-mono text-base font-bold rx-accent-text tracking-widest">
                      {codePreview}
                    </span>
                  </div>
                )}
              </div>
            )}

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
                {errorCode === 'WRONG_PASSWORD' && mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(email.includes('@') ? email.trim() : '');
                      setResetStep('request');
                      setMode('forgot');
                      setError('');
                      setErrorCode('');
                    }}
                    className="rx-btn-primary rounded px-3 py-1.5 text-[11px]"
                  >
                    Forgot Password? Verify via Email →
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

            {mode === 'mfa' && mfaChallenge ? (
              <form onSubmit={handleMfaSubmit} className="space-y-4">
                <div className="text-sm font-bold flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-amber-400" />
                  {mfaChallenge.mfa_setup_required
                    ? 'Mandatory Administrator TOTP Enrollment'
                    : `Administrator MFA Verification (${mfaChallenge.admin_role || 'ADMIN'})`}
                </div>
                {mfaChallenge.mfa_setup_required && mfaSecretBase32 && (
                  <div className="rounded-md border border-amber-500/35 bg-amber-500/10 p-3 text-xs space-y-2">
                    <div>Add this Base32 key to your authenticator app:</div>
                    <div className="rounded bg-slate-950 p-2 font-mono text-amber-300 break-all select-all">
                      {mfaSecretBase32}
                    </div>
                    {mfaRecoveryCodes.length > 0 && (
                      <div className="grid grid-cols-2 gap-1 pt-1 font-mono text-[11px]">
                        {mfaRecoveryCodes.map((rc) => (
                          <div key={rc} className="rounded bg-slate-950 px-2 py-1 text-center select-all">
                            {rc}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium opacity-70 mb-1">
                    {useRecovery ? 'Single-Use Recovery Code' : '6-Digit Authenticator Code'}
                  </label>
                  <input
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder={useRecovery ? 'XXXXX-XXXXX' : '123456'}
                    className="w-full rounded-md border bg-slate-950/70 px-4 py-2.5 text-center font-mono text-base text-white tracking-widest focus:outline-none"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  />
                </div>

                {!mfaChallenge.mfa_setup_required && (
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecovery((v) => !v);
                      setMfaCode('');
                    }}
                    className="text-[11px] rx-accent-text hover:underline"
                  >
                    {useRecovery ? 'Use 6-digit authenticator code instead' : 'Lost device? Use single-use recovery code'}
                  </button>
                )}

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rx-btn-primary flex-1 rounded-md py-2.5 text-xs"
                  >
                    {submitting ? 'Verifying...' : 'Verify MFA & Sign In'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setMfaChallenge(null);
                      setMfaCode('');
                      setError('');
                    }}
                    className="rounded-md border px-4 py-2.5 text-xs opacity-80"
                    style={{ borderColor: 'var(--rx-border-subtle)' }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : mode === 'forgot' ? (
              resetStep === 'request' ? (
                <form onSubmit={handleSendResetCode} className="space-y-4">
                  <div className="text-sm font-bold">Verify your email to reset password</div>
                  <p className="text-xs opacity-75">
                    Enter your registered email address. We will generate a 6-digit verification code for that email.
                  </p>
                  <div>
                    <label className="block text-xs font-medium opacity-70 mb-1">Registered Email</label>
                    <div className="relative">
                      <Mail className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        type="email"
                        name="reset-email"
                        autoComplete="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none"
                        style={{ borderColor: 'var(--rx-border-subtle)' }}
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rx-btn-primary flex-1 rounded-md py-2.5 text-xs transition-colors"
                    >
                      {submitting ? 'Sending...' : 'Send Email Verification Code'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError('');
                      }}
                      className="rounded-md border px-4 py-2.5 text-xs font-medium opacity-80"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
                    >
                      Back
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleVerifyAndReset} className="space-y-4">
                  <div className="text-sm font-bold">Enter Verification Code & New Password</div>
                  <div>
                    <label className="block text-xs font-medium opacity-70 mb-1">6-Digit Email Code</label>
                    <div className="relative">
                      <KeyRound className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        maxLength={6}
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder="Enter 6-digit code"
                        className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 font-mono text-sm text-white focus:outline-none"
                        style={{ borderColor: 'var(--rx-border-subtle)' }}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium opacity-70 mb-1">New Password</label>
                    <div className="relative">
                      <Lock className="h-4 w-4 opacity-50 absolute left-3 top-3" />
                      <input
                        required
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Create new password"
                        className="w-full rounded-md border bg-slate-950/70 pl-9 pr-10 py-2.5 text-sm text-white focus:outline-none"
                        style={{ borderColor: 'var(--rx-border-subtle)' }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="absolute right-3 top-2.5 opacity-60 hover:opacity-100"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rx-btn-primary flex-1 rounded-md py-2.5 text-xs transition-colors"
                    >
                      {submitting ? 'Verifying...' : 'Verify Email & Sign In'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetStep('request');
                        setError('');
                      }}
                      className="rounded-md border px-4 py-2.5 text-xs font-medium opacity-80"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
                    >
                      Resend
                    </button>
                  </div>
                </form>
              )
            ) : (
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
                          name="name"
                          autoComplete="name"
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
                          name="tel"
                          autoComplete="tel"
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
                      className="w-full rounded-md border bg-slate-950/70 pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium opacity-70">Password</label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setResetEmail(email.includes('@') ? email.trim() : '');
                          setResetStep('request');
                          setCodePreview('');
                          setInfoMsg('');
                          setError('');
                          setMode('forgot');
                        }}
                        className="text-xs font-semibold rx-accent-text hover:underline"
                      >
                        Forgot Password?
                      </button>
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
                      className="w-full rounded-md border bg-slate-950/70 pl-9 pr-10 py-2.5 text-sm text-white focus:outline-none"
                      style={{ borderColor: 'var(--rx-border-subtle)' }}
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
                  {mode === 'register' && password.length > 0 && (() => {
                    const st = getPasswordStrength(password);
                    return (
                      <div className="mt-2 space-y-1">
                        <div className="grid grid-cols-4 gap-1">
                          {[1, 2, 3, 4].map((n) => (
                            <div
                              key={n}
                              className={`h-1 rounded-full transition-colors ${
                                n <= st.score ? st.barClass : 'bg-slate-800'
                              }`}
                            />
                          ))}
                        </div>
                        <div className="flex items-center justify-between text-[11px] opacity-75">
                          <span>Strength: <strong>{st.label}</strong></span>
                          <span>{st.hint}</span>
                        </div>
                      </div>
                    );
                  })()}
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
            )}
          </div>

          <div className="glass-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="opacity-70">Demo Driver / Admin Onboarding:</span>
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
