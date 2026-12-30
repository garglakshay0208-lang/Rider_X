import React, { useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  KeyRound,
  MailPlus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { api, formatDateTime } from '../api';

interface AdminAccountRow {
  id: number;
  user_id: number;
  full_name: string;
  email: string;
  phone: string;
  admin_role: 'SUPER_ADMIN' | 'OPERATIONS_ADMIN' | 'SUPPORT_ADMIN' | 'FINANCE_ADMIN';
  is_suspended: boolean;
  created_by_bootstrap: boolean;
  mfa_enrolled: boolean;
  last_mfa_at: string;
  created_at: string;
}

interface InvitationRow {
  id: number;
  email: string;
  admin_role: string;
  invited_by_email: string;
  expires_at: string;
  accepted_at: string;
  revoked_at: string;
  created_at: string;
}

interface AuditRow {
  id: number;
  actor_email: string;
  actor_admin_role: string;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  ip_address: string;
  created_at: string;
}

export const AdminSecurityPanel: React.FC = () => {
  const [currentAdmin, setCurrentAdmin] = useState<{
    user_id: number;
    email: string;
    admin_role: string;
    permissions: string[];
  } | null>(null);
  const [admins, setAdmins] = useState<AdminAccountRow[]>([]);
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [driverPolicy, setDriverPolicy] = useState<'recommended' | 'required'>('recommended');
  const [recoveryQueue, setRecoveryQueue] = useState<
    { id: number; full_name: string; email: string; user_role: string; status: string; phone_verified: boolean; created_at: string }[]
  >([]);
  const [health, setHealth] = useState<{ status?: string; database_connected?: boolean; ai_service_connected?: boolean } | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'OPERATIONS_ADMIN' | 'SUPPORT_ADMIN' | 'FINANCE_ADMIN'>('OPERATIONS_ADMIN');
  const [inviteHours, setInviteHours] = useState(24);
  const [createdInviteUrl, setCreatedInviteUrl] = useState('');
  const [reauthCode, setReauthCode] = useState('');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    try {
      const [secRes, invRes, healthRes, recRes] = await Promise.allSettled([
        api.get('/admin/security/overview'),
        api.get('/admin/invitations'),
        api.get('/health'),
        api.get('/admin/mfa/recovery-requests'),
      ]);
      if (secRes.status === 'fulfilled') {
        setCurrentAdmin(secRes.value.data.current_admin);
        setAdmins(secRes.value.data.admins || []);
        setAuditLogs(secRes.value.data.audit_logs || []);
        if (secRes.value.data.driver_2fa_policy) {
          setDriverPolicy(secRes.value.data.driver_2fa_policy);
        }
      }
      if (invRes.status === 'fulfilled') {
        setInvitations(invRes.value.data.invitations || []);
      }
      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value.data);
      }
      if (recRes.status === 'fulfilled') {
        setRecoveryQueue(recRes.value.data.recovery_requests || []);
      }
    } catch {
      // ignore initial partial permissions errors
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const isSuperAdmin = currentAdmin?.admin_role === 'SUPER_ADMIN';
  const canViewAudit = currentAdmin?.permissions?.includes('audit:view');

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    setCreatedInviteUrl('');
    try {
      const res = await api.post('/admin/invitations', {
        email: inviteEmail.trim(),
        admin_role: inviteRole,
        expires_in_hours: inviteHours,
      });
      setCreatedInviteUrl(`${window.location.origin}${res.data.invite_url}`);
      setInviteEmail('');
      setFeedback({ type: 'ok', text: `Scoped invitation created for ${res.data.email} (${res.data.admin_role}).` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Failed creating invitation.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvite = async (id: number) => {
    setBusy(true);
    setFeedback(null);
    try {
      await api.post(`/admin/invitations/${id}/revoke`, {});
      setFeedback({ type: 'ok', text: `Invitation #${id} revoked.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Failed revoking invitation.' });
    } finally {
      setBusy(false);
    }
  };

  const handleChangeRole = async (userId: number, nextRole: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await api.put(`/admin/admins/${userId}/role`, { admin_role: nextRole });
      setFeedback({ type: 'ok', text: `Updated role to ${nextRole}. Session rotated cleanly.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Failed updating role.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSuspendToggle = async (userId: number, currentlySuspended: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      await api.post(`/admin/admins/${userId}/suspend`, { suspended: !currentlySuspended });
      setFeedback({
        type: 'ok',
        text: !currentlySuspended ? 'Admin account suspended & sessions revoked.' : 'Admin account reactivated.',
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Failed updating suspension.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReauth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await api.post('/admin/mfa/reauth', { code: reauthCode.trim() });
      setReauthCode('');
      setFeedback({ type: 'ok', text: 'Fresh TOTP MFA verified. Elevated window renewed for 15 minutes.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Invalid TOTP code.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* System Health + Active Admin Role Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" /> Authenticated Admin Context
            </span>
            <span className="rounded bg-amber-500/20 border border-amber-500/35 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
              {currentAdmin?.admin_role || 'ADMIN'}
            </span>
          </div>
          <div className="text-xs text-slate-300">{currentAdmin?.email}</div>
          <div className="flex flex-wrap gap-1 pt-1">
            {(currentAdmin?.permissions || []).map((p) => (
              <span key={p} className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-cyan-300">
                {p}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
              <Activity className="w-4 h-4" /> Service Health &amp; MFA Re-Auth
            </span>
            <div className="flex items-center gap-2 text-[11px]">
              <span className={health?.database_connected ? 'text-emerald-400' : 'text-rose-400'}>
                DB: {health?.database_connected ? 'OK' : 'N/A'}
              </span>
              <span className={health?.ai_service_connected ? 'text-emerald-400' : 'text-amber-400'}>
                ML: {health?.ai_service_connected ? 'OK' : 'Fallback'}
              </span>
            </div>
          </div>

          <form onSubmit={handleReauth} className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400 shrink-0" />
            <input
              maxLength={6}
              value={reauthCode}
              onChange={(e) => setReauthCode(e.target.value)}
              placeholder="Fresh 6-digit TOTP (for sensitive actions)"
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
            <button
              type="submit"
              disabled={busy || reauthCode.trim().length !== 6}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 disabled:opacity-50"
            >
              Re-Verify MFA
            </button>
          </form>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Restricted Super Admin Provisioning & Invitations */}
      {isSuperAdmin ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handleCreateInvitation}
              className="lg:col-span-5 rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-3"
            >
              <div className="text-sm font-bold text-white flex items-center gap-2">
                <MailPlus className="w-4 h-4 text-amber-400" /> Invite Scoped Administrator
              </div>
              <p className="text-[11px] text-slate-400">
                Single-use hashed token bound to email and role. Invited admins must enroll TOTP MFA upon acceptance.
              </p>
              <input
                required
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="invitee@riderx.ai"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                >
                  <option value="OPERATIONS_ADMIN">OPERATIONS_ADMIN</option>
                  <option value="SUPPORT_ADMIN">SUPPORT_ADMIN</option>
                  <option value="FINANCE_ADMIN">FINANCE_ADMIN</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={72}
                  value={inviteHours}
                  onChange={(e) => setInviteHours(Number(e.target.value))}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  title="Expiry hours (1-72)"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-amber-500 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                {busy ? 'Issuing...' : 'Generate Single-Use Invitation'}
              </button>

              {createdInviteUrl && (
                <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-3 text-[11px] space-y-1">
                  <div className="font-bold text-emerald-400">One-Time Invitation URL (copy now):</div>
                  <div className="font-mono text-amber-300 break-all select-all">{createdInviteUrl}</div>
                </div>
              )}
            </form>

            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white">Active & Historical Invitations</span>
                <button
                  type="button"
                  onClick={loadAll}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>
              {invitations.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">No invitations issued yet.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {invitations.map((inv) => {
                    const state = inv.revoked_at
                      ? 'Revoked'
                      : inv.accepted_at
                      ? 'Accepted'
                      : new Date(inv.expires_at).getTime() <= Date.now()
                      ? 'Expired'
                      : 'Pending';
                    return (
                      <div
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-white">{inv.email}</div>
                          <div className="text-[11px] text-slate-400">
                            Role: <strong className="text-amber-300">{inv.admin_role}</strong> • Expires:{' '}
                            {formatDateTime(inv.expires_at)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                              state === 'Pending'
                                ? 'bg-amber-500/20 text-amber-300'
                                : state === 'Accepted'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            {state}
                          </span>
                          {state === 'Pending' && (
                            <button
                              type="button"
                              onClick={() => handleRevokeInvite(inv.id)}
                              className="inline-flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/30 px-2 py-1 text-[10px] font-bold text-rose-300"
                            >
                              <XCircle className="w-3 h-3" /> Revoke
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Administrator Accounts Management */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-800 text-sm font-bold text-white">
              Provisioned Administrators
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Admin</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">MFA</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {admins.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3">
                      <div className="font-bold text-white">{a.full_name}</div>
                      <div className="text-[11px] text-slate-400">{a.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      {a.admin_role === 'SUPER_ADMIN' ? (
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                          SUPER_ADMIN
                        </span>
                      ) : (
                        <select
                          disabled={busy}
                          value={a.admin_role}
                          onChange={(e) => handleChangeRole(a.user_id, e.target.value)}
                          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                        >
                          <option value="OPERATIONS_ADMIN">OPERATIONS_ADMIN</option>
                          <option value="SUPPORT_ADMIN">SUPPORT_ADMIN</option>
                          <option value="FINANCE_ADMIN">FINANCE_ADMIN</option>
                        </select>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {a.mfa_enrolled ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Enrolled
                        </span>
                      ) : (
                        <span className="text-amber-400">Pending Setup</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          a.is_suspended ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {a.is_suspended ? 'Suspended' : 'Active'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {a.admin_role !== 'SUPER_ADMIN' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSuspendToggle(a.user_id, a.is_suspended)}
                          className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-bold ${
                            a.is_suspended
                              ? 'bg-emerald-500 text-slate-950'
                              : 'border border-rose-500/30 bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {a.is_suspended ? (
                            <>
                              <UserCheck className="w-3 h-3" /> Reactivate
                            </>
                          ) : (
                            <>
                              <Ban className="w-3 h-3" /> Suspend
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-400 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          Admin provisioning and role management are restricted to authenticated SUPER_ADMIN accounts.
        </div>
      )}

      {/* Super Admin Driver 2FA Policy & Lost-Device Recovery Approvals */}
      {isSuperAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
            <div className="text-sm font-bold text-white">Driver 2FA Platform Policy</div>
            <p className="text-xs text-slate-400">
              Choose whether Drivers are encouraged (Recommended) or forced (Required) to enroll TOTP 2FA. Admins always require mandatory 2FA.
            </p>
            <div className="flex gap-2">
              {(['recommended', 'required'] as const).map((pol) => (
                <button
                  key={pol}
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setFeedback(null);
                    try {
                      await api.put('/admin/security/driver-policy', { driver_2fa_policy: pol });
                      setDriverPolicy(pol);
                      setFeedback({ type: 'ok', text: `Driver 2FA policy set to ${pol}.` });
                      await loadAll();
                    } catch (err: any) {
                      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not update policy (re-verify recent MFA first).' });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={`rounded px-3 py-1.5 text-xs font-bold capitalize ${
                    driverPolicy === pol ? 'bg-amber-400 text-slate-950' : 'border border-slate-700 text-slate-300'
                  }`}
                >
                  {pol}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-2">
            <div className="text-sm font-bold text-white">Pending Lost-Device 2FA Recovery Requests</div>
            {recoveryQueue.filter((r) => r.status === 'pending_admin_review').length === 0 ? (
              <div className="text-xs text-slate-400 py-2">No pending lost-device approvals.</div>
            ) : (
              <div className="space-y-2">
                {recoveryQueue
                  .filter((r) => r.status === 'pending_admin_review')
                  .map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 p-2.5 text-xs">
                      <div>
                        <div className="font-semibold text-white">{r.full_name} ({r.user_role})</div>
                        <div className="text-[11px] text-slate-400">{r.email} • Phone match: {r.phone_verified ? 'Yes' : 'No'}</div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await api.post(`/admin/mfa/recovery-requests/${r.id}/approve`, {});
                            setFeedback({ type: 'ok', text: `Approved 2FA reset for ${r.email}. All prior sessions revoked.` });
                            await loadAll();
                          } catch (err: any) {
                            setFeedback({ type: 'err', text: err?.response?.data?.error || 'Approval requires recent Super Admin MFA verification.' });
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="rounded bg-emerald-500 px-3 py-1 text-[11px] font-bold text-slate-950"
                      >
                        Approve Reset
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Immutable Audit Logs */}
      {canViewAudit && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="text-sm font-bold text-white">Immutable Administrative Audit Trail</span>
            <span className="text-[11px] text-slate-400">Append-only database trigger protected</span>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Target</th>
                <th className="px-4 py-2.5">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No audit records yet.
                  </td>
                </tr>
              ) : (
                auditLogs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                    <td className="px-4 py-2.5 text-slate-200">
                      {l.actor_email} <span className="text-[10px] text-amber-300">({l.actor_admin_role})</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-bold text-cyan-300">{l.action}</td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {l.target_type} {l.target_id}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-400">{l.ip_address || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
