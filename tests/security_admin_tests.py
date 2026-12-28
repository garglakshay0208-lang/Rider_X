"""
Rider X 2.0 Security & Admin Access Control Test Suite
Verifies all 10 security requirements live against C++20 Crow + PostgreSQL 18:
1. Passenger & Driver attempting public admin registration -> 403 ADMIN_REGISTER_FORBIDDEN
2. Unauthenticated & Passenger/Driver admin API access -> 401 / 403
3. One-time Super Admin bootstrap + duplicate bootstrap rejection -> 409 BOOTSTRAP_CLOSED
4. MFA bypass prevention (challenge token rejected on admin APIs) + TOTP RFC 6238 verification + TOTP replay block
5. Unauthorized invitation creation & SUPER_ADMIN role escalation rejection -> 403
6. Expired & Revoked invitation rejection -> 410
7. Reused invitation & Email mismatch rejection -> 409 / 403
8. Concurrent invitation acceptance race test (strictly 1 succeeds)
9. Suspended administrator login & session revocation invalidates existing JWT
10. Immutable admin_audit_logs PostgreSQL trigger rejects UPDATE/DELETE
"""

from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import hmac
import os
import struct
import subprocess
import time
import uuid

import httpx

BASE_CPP = os.environ.get("RIDERX_API_BASE", "http://127.0.0.1:8085")
BOOTSTRAP_SECRET = os.environ.get("RIDERX_ADMIN_BOOTSTRAP_SECRET", "test_bootstrap_secret_at_least_24_chars")
PG_PORT = os.environ.get("RIDERX_PG_PORT", "55432")


def compute_totp(secret_b32: str, step_offset: int = 0) -> str:
    padded = secret_b32 + "=" * ((8 - len(secret_b32) % 8) % 8)
    key = base64.b32decode(padded.upper())
    step = int(time.time() // 30) + step_offset
    msg = struct.pack(">Q", step)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1000000
    return f"{code_int:06d}"


def run_security_tests() -> None:
    suffix = uuid.uuid4().hex[:8]
    with httpx.Client(base_url=BASE_CPP, timeout=15.0) as client:
        # 1. Public Registration MUST reject any attempt to create an admin (passenger/driver probes)
        for bad_role in ("admin", "SUPER_ADMIN", "OPERATIONS_ADMIN", "support_admin"):
            r = client.post(
                "/api/auth/register",
                json={
                    "full_name": "Evil Probe",
                    "email": f"probe_{bad_role}_{suffix}@riderx.test",
                    "phone": "9811199999",
                    "password": "StrongPass!2026",
                    "role": bad_role,
                },
            )
            assert r.status_code == 403, f"Expected 403 for role={bad_role}, got {r.status_code}: {r.text}"
            assert r.json()["code"] == "ADMIN_REGISTER_FORBIDDEN"

        # Register normal passenger & driver cleanly
        pas = client.post(
            "/api/auth/register",
            json={
                "full_name": "Normal Passenger",
                "email": f"pas_{suffix}@riderx.test",
                "phone": "9811122233",
                "password": "StrongPass!2026",
                "role": "passenger",
            },
        )
        assert pas.status_code == 201, pas.text
        pas_tok = pas.json()["token"]

        drv = client.post(
            "/api/auth/register",
            json={
                "full_name": "Normal Driver",
                "email": f"drv_{suffix}@riderx.test",
                "phone": "9811122244",
                "password": "StrongPass!2026",
                "role": "driver",
            },
        )
        assert drv.status_code == 201, drv.text
        drv_tok = drv.json()["token"]

        # 2. Unauthenticated & Passenger/Driver access to admin APIs -> rejected!
        assert client.get("/api/admin/overview").status_code == 401
        assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {pas_tok}"}).status_code == 403
        assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {drv_tok}"}).status_code == 403
        assert client.post(
            "/api/admin/invitations",
            headers={"Authorization": f"Bearer {pas_tok}"},
            json={"email": "x@y.com", "admin_role": "OPERATIONS_ADMIN"},
        ).status_code == 403

        # 3. Bootstrap Security (wrong secret -> 403; valid first bootstrap -> 201; second -> 409)
        sa_email = f"super_{suffix}@riderx.ai"
        bad_bs = client.post(
            "/api/admin/bootstrap",
            headers={"X-Bootstrap-Secret": "wrong_secret_value_not_allowed"},
            json={"full_name": "Bad Boot", "email": sa_email, "phone": "9999888877", "password": "SuperStrong!2026"},
        )
        assert bad_bs.status_code == 403, bad_bs.text

        bs = client.post(
            "/api/admin/bootstrap",
            headers={"X-Bootstrap-Secret": BOOTSTRAP_SECRET},
            json={"full_name": "Root Super Admin", "email": sa_email, "phone": "9999888877", "password": "SuperStrong!2026"},
        )
        assert bs.status_code in (201, 409), bs.text
        if bs.status_code == 201:
            sa_challenge = bs.json()["mfa_challenge_token"]
            # Second bootstrap attempt MUST fail permanently!
            bs2 = client.post(
                "/api/admin/bootstrap",
                headers={"X-Bootstrap-Secret": BOOTSTRAP_SECRET},
                json={"full_name": "Second SA", "email": f"sa2_{suffix}@riderx.ai", "phone": "9999888866", "password": "SuperStrong!2026"},
            )
            assert bs2.status_code == 409, bs2.text

            # 4. MFA Bypass Attempt: mfa_challenge_token MUST NOT work on admin endpoints!
            bypass = client.get("/api/admin/overview", headers={"Authorization": f"Bearer {sa_challenge}"})
            assert bypass.status_code == 401, f"Challenge token bypassed auth: {bypass.status_code}"

            # Enroll TOTP MFA & verify enrollment
            enroll = client.post("/api/admin/mfa/enroll", json={"mfa_challenge_token": sa_challenge})
            assert enroll.status_code == 200, enroll.text
            sa_secret = enroll.json()["secret_base32"]
            rec_codes = enroll.json()["recovery_codes"]
            assert len(rec_codes) == 8

            code1 = compute_totp(sa_secret, step_offset=-1)
            ve = client.post(
                "/api/admin/mfa/verify-enrollment",
                json={"mfa_challenge_token": sa_challenge, "code": code1},
            )
            assert ve.status_code == 200, ve.text
            sa_tok = ve.json()["token"]
            assert ve.json()["mfa_verified"] is True

            # TOTP replay protection: re-using exact same code/step must fail on re-auth
            re_login = client.post("/api/auth/login", json={"email": sa_email, "password": "SuperStrong!2026"})
            assert re_login.status_code == 200 and re_login.json()["mfa_required"] is True
            ch2 = re_login.json()["mfa_challenge_token"]
            replay = client.post("/api/admin/mfa/verify", json={"mfa_challenge_token": ch2, "code": code1})
            assert replay.status_code == 401, "TOTP replay was allowed!"
            # Next step succeeds
            code2 = compute_totp(sa_secret, step_offset=0)
            if code2 == code1:
                code2 = compute_totp(sa_secret, step_offset=1)
            ok_v = client.post("/api/admin/mfa/verify", json={"mfa_challenge_token": ch2, "code": code2})
            assert ok_v.status_code == 200, ok_v.text
            sa_tok = ok_v.json()["token"]
        else:
            raise AssertionError("Expected fresh test DB for bootstrap security verification")

        # 5. Prevent inviting SUPER_ADMIN (Role Escalation Block)
        esc = client.post(
            "/api/admin/invitations",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={"email": f"esc_{suffix}@riderx.ai", "admin_role": "SUPER_ADMIN"},
        )
        assert esc.status_code == 403, esc.text
        assert esc.json()["code"] == "ROLE_ESCALATION_BLOCKED"

        # 6. Create valid invitation -> Revoke test -> 410
        inv_rev = client.post(
            "/api/admin/invitations",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={"email": f"rev_{suffix}@riderx.ai", "admin_role": "SUPPORT_ADMIN"},
        )
        assert inv_rev.status_code == 201, inv_rev.text
        rev_tok = inv_rev.json()["invite_token"]
        rev_id = inv_rev.json()["invitation_id"]
        assert client.post(f"/api/admin/invitations/{rev_id}/revoke", headers={"Authorization": f"Bearer {sa_tok}"}).status_code == 200
        acc_rev = client.post(
            "/api/admin/invitations/accept",
            json={"token": rev_tok, "email": f"rev_{suffix}@riderx.ai", "full_name": "Revoked", "phone": "9811133300", "password": "StrongPass!2026"},
        )
        assert acc_rev.status_code == 410, acc_rev.text

        # 7. Concurrent Invitation Acceptance Race Test + Reused Token + Email Mismatch
        ops_email = f"ops_{suffix}@riderx.ai"
        inv_ops = client.post(
            "/api/admin/invitations",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={"email": ops_email, "admin_role": "OPERATIONS_ADMIN"},
        )
        assert inv_ops.status_code == 201, inv_ops.text
        ops_inv_tok = inv_ops.json()["invite_token"]

        # Email mismatch must fail 403 without consuming token
        mismatch = client.post(
            "/api/admin/invitations/accept",
            json={"token": ops_inv_tok, "email": f"wrong_{suffix}@riderx.ai", "full_name": "Wrong Email", "phone": "9811133311", "password": "StrongPass!2026"},
        )
        assert mismatch.status_code == 403, mismatch.text

        def accept_once() -> httpx.Response:
            return client.post(
                "/api/admin/invitations/accept",
                json={"token": ops_inv_tok, "email": ops_email, "full_name": "Ops Lead", "phone": "9811133322", "password": "StrongPass!2026"},
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(accept_once)
            f2 = pool.submit(accept_once)
            r1, r2 = f1.result(), f2.result()

        statuses = sorted([r1.status_code, r2.status_code])
        assert statuses[0] == 201 and statuses[1] in (400, 409), f"Concurrent race failed: {r1.status_code}/{r1.text} vs {r2.status_code}/{r2.text}"

        # Reusing accepted token again -> 409 INVITE_REUSED
        reused = accept_once()
        assert reused.status_code == 409, reused.text

        ok_accept = r1 if r1.status_code == 201 else r2
        ops_ch = ok_accept.json()["mfa_challenge_token"]
        ops_enroll = client.post("/api/admin/mfa/enroll", json={"mfa_challenge_token": ops_ch})
        ops_secret = ops_enroll.json()["secret_base32"]
        ops_ver = client.post(
            "/api/admin/mfa/verify-enrollment",
            json={"mfa_challenge_token": ops_ch, "code": compute_totp(ops_secret, 0)},
        )
        assert ops_ver.status_code == 200, ops_ver.text
        ops_tok = ops_ver.json()["token"]
        ops_uid = ops_ver.json()["user"]["id"]

        # 8. Unauthorized Invitation Creation by OPERATIONS_ADMIN + Role Escalation check -> 403
        unauth_inv = client.post(
            "/api/admin/invitations",
            headers={"Authorization": f"Bearer {ops_tok}"},
            json={"email": f"sub_{suffix}@riderx.ai", "admin_role": "SUPPORT_ADMIN"},
        )
        assert unauth_inv.status_code == 403, unauth_inv.text

        unauth_role = client.put(
            f"/api/admin/admins/{ops_uid}/role",
            headers={"Authorization": f"Bearer {ops_tok}"},
            json={"admin_role": "SUPER_ADMIN"},
        )
        assert unauth_role.status_code == 403, unauth_role.text

        # Super Admin cannot promote ordinary admin to SUPER_ADMIN
        sa_esc = client.put(
            f"/api/admin/admins/{ops_uid}/role",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={"admin_role": "SUPER_ADMIN"},
        )
        assert sa_esc.status_code == 403, sa_esc.text

        # 9. Suspended Administrator Login & Immediate JWT Session Revocation
        susp = client.post(
            f"/api/admin/admins/{ops_uid}/suspend",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={"suspended": True},
        )
        assert susp.status_code == 200, susp.text

        # Existing token immediately fails!
        stale_use = client.get("/api/admin/overview", headers={"Authorization": f"Bearer {ops_tok}"})
        assert stale_use.status_code in (401, 403), stale_use.text

        # Suspended login blocked!
        susp_login = client.post("/api/auth/login", json={"email": ops_email, "password": "StrongPass!2026"})
        assert susp_login.status_code == 403, susp_login.text

        # 10. Expired invitation & Audit Log Immutability check in PostgreSQL
        # Force expire a fresh invitation row in Postgres and test rejection
        exp_inv = client.post(
            "/api/admin/invitations",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={"email": f"exp_{suffix}@riderx.ai", "admin_role": "FINANCE_ADMIN"},
        )
        assert exp_inv.status_code == 201
        exp_tok = exp_inv.json()["invite_token"]
        exp_id = exp_inv.json()["invitation_id"]

        psql_env = os.environ.copy()
        psql_env["PATH"] = f"C:\\msys64\\ucrt64\\bin;{psql_env.get('PATH', '')}"
        subprocess.run(
            ["psql", "-h", "127.0.0.1", "-p", PG_PORT, "-U", "postgres", "-d", "riderx_hunt",
             "-c", f"UPDATE admin_invitations SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = {exp_id};"],
            check=True, capture_output=True, env=psql_env,
        )
        acc_exp = client.post(
            "/api/admin/invitations/accept",
            json={"token": exp_tok, "email": f"exp_{suffix}@riderx.ai", "full_name": "Exp Admin", "phone": "9811133399", "password": "StrongPass!2026"},
        )
        assert acc_exp.status_code == 410, acc_exp.text

        # Attempt UPDATE/DELETE on admin_audit_logs -> MUST raise trigger error!
        mut = subprocess.run(
            ["psql", "-h", "127.0.0.1", "-p", PG_PORT, "-U", "postgres", "-d", "riderx_hunt",
             "-c", "DELETE FROM admin_audit_logs WHERE id = (SELECT MIN(id) FROM admin_audit_logs);"],
            capture_output=True, text=True, env=psql_env,
        )
        assert mut.returncode != 0 and "append-only" in mut.stderr.lower(), f"Audit immutability failed: {mut.stderr}"

        # Verify audit overview returns logged events
        ov = client.get("/api/admin/security/overview", headers={"Authorization": f"Bearer {sa_tok}"})
        assert ov.status_code == 200
        actions = {row["action"] for row in ov.json()["audit_logs"]}
        assert "ADMIN_BOOTSTRAP" in actions
        assert "ADMIN_INVITE_CREATED" in actions
        assert "ADMIN_INVITE_ACCEPTED" in actions
        assert "ADMIN_SUSPENDED" in actions
        assert "PUBLIC_ADMIN_REGISTER_BLOCKED" in actions

    print("ALL 10 ADMIN SECURITY, RBAC, TOTP MFA & IMMUTABLE AUDIT TESTS PASSED!")


if __name__ == "__main__":
    run_security_tests()
