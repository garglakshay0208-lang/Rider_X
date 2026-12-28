# Rider X 2.0 — Admin Security, Provisioning & Access Control Architecture

## 1. Security Model Overview

Rider X 2.0 enforces strict backend-enforced Zero-Trust separation between public mobility users (`passenger`, `driver`) and internal platform administrators (`admin`):

- **Public Registration Hard-Block (`POST /api/auth/register`)**:
  - Public registration strictly accepts only `passenger` and `driver` roles.
  - Any attempt to pass `role: "admin"`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `SUPPORT_ADMIN`, or `FINANCE_ADMIN` returns `403 ADMIN_REGISTER_FORBIDDEN` and logs a `PUBLIC_ADMIN_REGISTER_BLOCKED` security event to `admin_audit_logs`.
- **No Hardcoded or Default Admin Passwords**:
  - Database seeding (`seed_repo.hpp`) initializes vehicle categories, saved hubs, and optional demo fleet drivers only. No default admin account or public admin password is ever created.
- **One-Time Super Admin Bootstrap (`POST /api/admin/bootstrap`)**:
  - Controlled by an operator-injected server environment variable `RIDERX_ADMIN_BOOTSTRAP_SECRET` (`>= 24` chars, constant-time verified).
  - Protected by PostgreSQL `pg_advisory_xact_lock(99887766)` and permanently closes (`409 BOOTSTRAP_CLOSED`) once the initial `SUPER_ADMIN` exists in `admin_accounts`.
  - Newly bootstrapped Super Admins must immediately enroll TOTP MFA before receiving an operational access JWT.

---

## 2. Granular RBAC Roles & Permissions

Defined in `database/migrations/005_admin_security_rbac.sql` (`admin_accounts`, `admin_permissions`, `admin_role_permissions`):

| Admin Role | Permissions | Creation Rule |
|---|---|---|
| `SUPER_ADMIN` | All 13 permissions including `admins:manage`, `invitations:manage`, `audit:view`, `system:config`, `finance:sensitive` | One-time bootstrap only; never via public signup or invitation |
| `OPERATIONS_ADMIN` | `overview:read`, `passengers:manage`, `drivers:verify`, `bookings:monitor`, `vehicles:manage`, `complaints:manage`, `analytics:view` | Invited by `SUPER_ADMIN` (`admin_invitations`) |
| `SUPPORT_ADMIN` | `overview:read`, `passengers:manage`, `bookings:monitor`, `complaints:manage`, `analytics:view` | Invited by `SUPER_ADMIN` |
| `FINANCE_ADMIN` | `overview:read`, `bookings:monitor`, `vehicles:manage`, `payments:monitor`, `finance:sensitive`, `analytics:view` | Invited by `SUPER_ADMIN` |

Every `/api/admin/*` route passes through `riderx::middleware::authorize_admin(ctx, req, required_permission, recent_auth_sec)` in `backend-cpp/src/middleware/admin_auth.hpp`. Frontend route guards (`ProtectedRoute`) serve UX only and are never trusted for security.

---

## 3. Single-Use Invitation Lifecycle (`admin_invitations`)

1. **Create (`POST /api/admin/invitations`)**: Restricted strictly to `SUPER_ADMIN` with `invitations:manage` permission and recent MFA verification (`<= 15 min`). Generates a 24-byte CSPRNG `rxinv_...` token, stores only its SHA-256 hash (`token_hash`), binds the invite to an exact `email` + subordinate role (`OPERATIONS_ADMIN | SUPPORT_ADMIN | FINANCE_ADMIN`), and sets an expiry (1–72h, default 24h).
2. **Validate (`GET /api/admin/invitations/validate?token=...`)**: Non-destructively checks hash existence, non-revoked, non-accepted, and unexpired state.
3. **Accept (`POST /api/admin/invitations/accept`)**: Uses `SELECT ... FOR UPDATE` inside a PostgreSQL transaction to guarantee single-use atomicity against concurrent acceptance races, checks email binding, rejects duplicate emails or `SUPER_ADMIN` escalation, provisions `users` + `admin_accounts`, and issues a scoped `mfa_challenge_token` requiring immediate TOTP MFA setup.
4. **Revoke (`POST /api/admin/invitations/:id/revoke`)**: Invalidates unused invitations and writes an audit record.

---

## 4. TOTP Multi-Factor Authentication (`admin_mfa`)

- **Cipher & Standard**: RFC 6238 6-digit HMAC-SHA1 TOTP (`30s` step, `±1` step skew tolerance) with AES-256-GCM encrypted Base32 secrets stored in `admin_mfa.secret_enc`.
- **Replay Protection**: Tracks `last_used_step` so an already accepted 6-digit TOTP code cannot be replayed in the same 30-second window.
- **Brute-Force Lockout**: 5 consecutive failed MFA attempts trigger a 10-minute account lock (`locked_until`).
- **Recovery Codes**: 8 one-time recovery codes (`XXXXX-XXXXX`) generated during enrollment, stored solely as salted SHA-256 hashes in `recovery_hashes_json`, and consumed permanently when redeemed.
- **Scoped Challenge Tokens & Session Revocation**: Password login for an admin returns a short-lived `purpose: "mfa_challenge"` token that is rejected by all `verify_jwt(..., "access")` checks until `/api/admin/mfa/verify` succeeds. Suspending an admin or revoking sessions increments `admin_accounts.token_version` and revokes `refresh_tokens`, immediately invalidating previously minted access JWTs.
- **Recent Auth Requirement**: Sensitive actions (creating/revoking invitations, role updates, admin suspension, vehicle rate changes) require MFA verification within the past 15 minutes (`RECENT_AUTH_REQUIRED`, refreshable via `POST /api/admin/mfa/reauth`).

---

## 5. Immutable Audit Logging (`admin_audit_logs`)

All privileged actions (`ADMIN_BOOTSTRAP`, `ADMIN_INVITE_*`, `ADMIN_ROLE_CHANGED`, `ADMIN_SUSPENDED`, `ADMIN_REACTIVATED`, `ADMIN_MFA_*`, `ADMIN_SESSION_REVOKED`, `ADMIN_SENSITIVE_FINANCIAL`, `PUBLIC_ADMIN_REGISTER_BLOCKED`, etc.) are recorded in `admin_audit_logs`. A PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`trg_admin_audit_immutable`) blocks modification or deletion of audit rows at the database layer.

---

## 6. Operational Security Limitations & Recommendations

1. **Key Management**: `admin_mfa.secret_enc` derives its AES-256-GCM wrapping key from `RIDERX_JWT_SECRET`; rotate via dedicated KMS/envelope key (`RIDERX_MFA_KEY`) in multi-region deployments.
2. **Email / Invite Delivery**: Invitation URLs are returned once over TLS upon creation for out-of-band delivery by the Super Admin until an enterprise SMTP/SES integration is configured.
3. **Database Superuser Separation**: Connect the C++ backend with a non-superuser PostgreSQL application role that lacks `ALTER TRIGGER` privileges so DB-level audit immutability holds even against application-layer SQL misuse.
4. **Netlify Static Showcase**: The static Netlify Functions serverless fallback (`netlify/functions/api.mts`) blocks public admin signup and removes default admin passwords; full C++20 Argon2id + PostgreSQL RBAC/TOTP enforcement runs on the C++20 Crow backend.
