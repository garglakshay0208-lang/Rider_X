import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, KeyRound, Lock, Phone, ShieldCheck, User as UserIcon } from 'lucide-react';
import { api } from '../api';
import { PublicNavbar } from '../components/PublicNavbar';
import { useAuth } from '../context/AuthContext';

export const AdminInviteAcceptPage: React.FC = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const initialToken = params.get('token') || '';
  const [token, setToken] = useState(initialToken);
  const [inviteInfo, setInviteInfo] = useState<{
    email: string;
    admin_role: string;
    expires_at: string;
  } | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');

  // Mandatory TOTP enrollment state after invite acceptance
  const [mfaChallengeToken, setMfaChallengeToken] = useState('');
  const [secretBase32, setSecretBase32] = useState('');
  const [otpauthUri, setOtpauthUri] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [totpCode, setTotpCode] = useState('');

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const validateToken = async (tok: string) => {
    if (!tok.trim()) return;
    setError('');
    setBusy(true);
    try {
      const res = await api.get('/admin/invitations/validate', { params: { token: tok.trim() } });
      setInviteInfo({
        email: res.data.email,
        admin_role: res.data.admin_role,
        expires_at: res.data.expires_at,
      });
    } catch (err: any) {
      setInviteInfo(null);
      setError(err?.response?.data?.error || 'Invitation token is invalid, revoked, or expired.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (initialToken) validateToken(initialToken);
  }, [initialToken]);

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteInfo) return;
    setError('');
    setBusy(true);
    try {
      const res = await api.post('/admin/invitations/accept', {
        token: token.trim(),
        email: inviteInfo.email,
        full_name: fullName.trim(),
        phone: phone.trim(),
        password,
      });
      const challengeTok = res.data.mfa_challenge_token;
      setMfaChallengeToken(challengeTok);

      // Immediately initiate mandatory TOTP MFA enrollment
      const enrollRes = await api.post('/admin/mfa/enroll', { mfa_challenge_token: challengeTok });
      setSecretBase32(enrollRes.data.secret_base32);
      setOtpauthUri(enrollRes.data.otpauth_uri);
      setRecoveryCodes(enrollRes.data.recovery_codes || []);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not accept invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.post('/admin/mfa/verify-enrollment', {
        mfa_challenge_token: mfaChallengeToken,
        code: totpCode.trim(),
      });
      setSession(res.data.token, res.data.user, res.data.refresh_token);
      navigate('/admin');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Invalid 6-digit authenticator code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />
      <div className="flex-1 mx-auto max-w-xl w-full px-4 py-12">
        <div className="glass-card rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-400/20 text-amber-500 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold">Scoped Administrator Onboarding</h1>
              <p className="text-xs opacity-75">
                Single-use Super Admin invitation & mandatory TOTP MFA setup
              </p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-300 font-medium">
              {error}
            </div>
          )}

          {!mfaChallengeToken ? (
            !inviteInfo ? (
              <div className="space-y-4">
                <label className="block text-xs font-semibold opacity-75">
                  Paste Single-Use Invitation Token
                </label>
                <input
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="rxinv_..."
                  className="input-field font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={busy || !token.trim()}
                  onClick={() => validateToken(token)}
                  className="btn-primary w-full justify-center"
                >
                  {busy ? 'Validating Token...' : 'Validate Admin Invitation'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleAccept} className="space-y-4">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs space-y-1">
                  <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Invitation Verified
                  </div>
                  <div>
                    Bound Email: <strong className="font-mono">{inviteInfo.email}</strong>
                  </div>
                  <div>
                    Approved Role: <strong className="text-amber-300">{inviteInfo.admin_role}</strong>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">Full Name</label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                    <input
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Operations Lead"
                      className="input-field pl-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">Mobile Phone</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                    <input
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="9811009900"
                      className="input-field pl-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">
                    Strong Admin Password (8+ chars)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 strong characters"
                      className="input-field pl-9"
                    />
                  </div>
                </div>

                <button type="submit" disabled={busy} className="btn-primary w-full justify-center">
                  {busy ? 'Creating Admin Account...' : 'Accept Invitation & Setup MFA'}
                </button>
              </form>
            )
          ) : (
            <form onSubmit={handleVerifyEnrollment} className="space-y-4">
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2 text-xs">
                <div className="font-bold text-amber-300 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4" /> Step 2: Enroll Authenticator App (Mandatory TOTP)
                </div>
                <p className="opacity-85">
                  Add this Base32 key to Google Authenticator / Microsoft Authenticator / 1Password:
                </p>
                <div className="rounded bg-slate-950/90 p-2.5 font-mono text-sm text-amber-300 break-all select-all">
                  {secretBase32}
                </div>
                <div className="text-[11px] opacity-70 break-all">URI: {otpauthUri}</div>
              </div>

              {recoveryCodes.length > 0 && (
                <div className="rounded-xl border border-slate-700 bg-slate-950/80 p-4 space-y-2">
                  <div className="text-xs font-bold text-rose-300">
                    Save Single-Use Recovery Codes (shown once):
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-xs text-slate-200">
                    {recoveryCodes.map((rc) => (
                      <div key={rc} className="rounded bg-slate-900 px-2 py-1 text-center select-all">
                        {rc}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Enter 6-Digit Authenticator Code
                </label>
                <input
                  required
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="input-field font-mono text-center text-lg tracking-widest"
                />
              </div>

              <button type="submit" disabled={busy} className="btn-primary w-full justify-center">
                {busy ? 'Verifying...' : 'Verify TOTP & Enter Admin Console'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
