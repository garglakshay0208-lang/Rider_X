"""
Rider X Comprehensive Authentication, Forgot/Reset Password, Email Verification,
Universal 2FA (TOTP), Recovery Codes, Lost-Device Recovery & Role Security E2E Suite.

Runs live against PostgreSQL 18 + C++20 Crow backend with a real local HTTP email
sink receiving outbound libcurl email payloads via RIDERX_EMAIL_PROVIDER=test_webhook.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import struct
import subprocess
import threading
import time
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx

BASE_CPP = os.environ.get("RIDERX_API_BASE", "http://127.0.0.1:8085")
PG_PORT = os.environ.get("RIDERX_PG_PORT", "55432")
PG_BIN = r"C:\msys64\ucrt64\bin"
BOOTSTRAP_SECRET = os.environ.get("RIDERX_ADMIN_BOOTSTRAP_SECRET", "dev_admin_bootstrap_secret_2026_32bytes")

CAPTURED_EMAILS: list[dict] = []
EMAIL_LOCK = threading.Lock()


class EmailSinkHandler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            payload = {"raw": raw.decode("utf-8", errors="replace")}
        with EMAIL_LOCK:
            CAPTURED_EMAILS.append(payload)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"accepted":true}')

    def log_message(self, format: str, *args: object) -> None:  # noqa: A003
        return


def pop_emails_for(recipient: str, category: str | None = None) -> list[dict]:
    with EMAIL_LOCK:
        matches = [
            e
            for e in CAPTURED_EMAILS
            if e.get("to", "").lower() == recipient.lower()
            and (category is None or e.get("category") == category)
        ]
    return matches


def extract_token_from_email(email_item: dict) -> str:
    text = str(email_item.get("text", ""))
    m = re.search(r"token=([A-Za-z0-9_\-]+)", text)
    assert m, f"No token query param found in email text: {text}"
    return m.group(1)


def compute_totp(secret_b32: str, step_offset: int = 0) -> tuple[str, int]:
    padded = secret_b32 + "=" * ((8 - len(secret_b32) % 8) % 8)
    key = base64.b32decode(padded.upper())
    step = int(time.time() // 30) + step_offset
    msg = struct.pack(">Q", step)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1000000
    return f"{code_int:06d}", step


def psql_exec(sql: str) -> subprocess.CompletedProcess[str]:
    psql = os.path.join(PG_BIN, "psql.exe")
    return subprocess.run(
        [psql, "-h", "127.0.0.1", "-p", PG_PORT, "-U", "postgres", "-d", "riderx_hunt", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True,
        text=True,
    )


def run_all_tests() -> None:
    sink_port = int(os.environ.get("RIDERX_TEST_EMAIL_SINK_PORT", "19025"))
    server = ThreadingHTTPServer(("127.0.0.1", sink_port), EmailSinkHandler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()

    try:
        sfx = uuid.uuid4().hex[:8]
        with httpx.Client(base_url=BASE_CPP, timeout=15.0) as client:
            # 0. Capabilities check (real test_webhook sink active)
            caps = client.get("/api/auth/capabilities").json()
            assert caps["email_configured"] is True and caps["email_provider"] == "test_webhook", caps
            print("[PASS 0] Backend capabilities report test_webhook email provider accurately")

            # 1. Registration & Email Verification (cannot forge email_verified via client payload!)
            pas_email = f"auth_{sfx}@riderx.test"
            pas_phone = "9811223344"
            pw1 = "InitialStrong!2026"
            reg = client.post(
                "/api/auth/register",
                json={
                    "full_name": "Security Audit Passenger",
                    "email": pas_email,
                    "phone": pas_phone,
                    "password": pw1,
                    "role": "passenger",
                    "email_verified": True,  # attempt client-side forgery -> MUST be ignored
                },
            )
            assert reg.status_code == 201, reg.text
            u = reg.json()["user"]
            assert u["email_verified"] is False, f"Client forged email_verified! {u}"
            tok1 = reg.json()["token"]
            rt1 = reg.json()["refresh_token"]
            hdr1 = {"Authorization": f"Bearer {tok1}"}

            # Try forging via profile update
            client.put("/api/passenger/profile", headers=hdr1, json={"full_name": "Security Audit Passenger", "email_verified": True})
            assert client.get("/api/auth/me", headers=hdr1).json()["user"]["email_verified"] is False

            ev_emails = pop_emails_for(pas_email, "email_verification")
            assert len(ev_emails) == 1, f"Expected 1 verification email, got {ev_emails}"
            ev_tok1 = extract_token_from_email(ev_emails[0])

            # Test resend verification: invalidates ev_tok1 and issues ev_tok2
            resend = client.post("/api/auth/resend-verification", headers=hdr1, json={})
            assert resend.status_code == 200 and resend.json()["delivered"] is True, resend.text
            ev_emails = pop_emails_for(pas_email, "email_verification")
            assert len(ev_emails) == 2
            ev_tok2 = extract_token_from_email(ev_emails[-1])
            assert ev_tok1 != ev_tok2

            # Old invalidated verification token MUST fail
            fail_old = client.post("/api/auth/verify-email", json={"token": ev_tok1})
            assert fail_old.status_code == 400 and fail_old.json()["verified"] is False

            # Bogus token fails
            assert client.post("/api/auth/verify-email", json={"token": "rxev_bad_token_1234567890"}).status_code == 400

            # Valid verification token succeeds once, reuse fails
            ok_ev = client.post("/api/auth/verify-email", json={"token": ev_tok2})
            assert ok_ev.status_code == 200 and ok_ev.json()["verified"] is True, ok_ev.text
            assert client.get("/api/auth/me", headers=hdr1).json()["user"]["email_verified"] is True
            reuse_ev = client.post("/api/auth/verify-email", json={"token": ev_tok2})
            assert reuse_ev.status_code == 400, reuse_ev.text
            print("[PASS 1] Email verification: forgery blocked, resend invalidates old token, verified once, reuse rejected")

            # 2. Forgot Password: Unknown email does NOT enumerate & sends zero emails
            unk_email = f"unknown_{sfx}@riderx.test"
            fp_unk = client.post("/api/auth/forgot-password", json={"email": unk_email})
            fp_known = client.post("/api/auth/forgot-password", json={"email": pas_email})
            assert fp_unk.status_code == 200 and fp_known.status_code == 200
            assert fp_unk.json()["message"] == fp_known.json()["message"], "Enumeration leak in response text!"
            assert "verification_code_preview" not in fp_known.text and "rxrst_" not in fp_known.text
            assert len(pop_emails_for(unk_email, "password_reset")) == 0
            rst_emails = pop_emails_for(pas_email, "password_reset")
            assert len(rst_emails) == 1
            rst_tok1 = extract_token_from_email(rst_emails[0])

            # Validate link works before use
            assert client.get("/api/auth/reset-password/validate", params={"token": rst_tok1}).json()["valid"] is True

            # Mismatched confirm_password rejected
            pw2 = "ResetStrong!2026"
            bad_conf = client.post(
                "/api/auth/reset-password",
                json={"token": rst_tok1, "new_password": pw2, "confirm_password": "Different!2026"},
            )
            assert bad_conf.status_code == 400

            # Valid reset succeeds & revokes ALL refresh tokens + existing JWT access tokens!
            ok_rst = client.post(
                "/api/auth/reset-password",
                json={"token": rst_tok1, "new_password": pw2, "confirm_password": pw2},
            )
            assert ok_rst.status_code == 200 and ok_rst.json()["sessions_revoked"] is True, ok_rst.text

            # Prior refresh token AND prior access token MUST both be rejected (401)!
            assert client.post("/api/auth/refresh", json={"refresh_token": rt1}).status_code == 401
            assert client.get("/api/auth/me", headers=hdr1).status_code == 401
            assert client.get("/api/passenger/wallet", headers=hdr1).status_code == 401

            # Reusing the reset token MUST fail
            assert client.post("/api/auth/reset-password", json={"token": rst_tok1, "new_password": pw2, "confirm_password": pw2}).status_code == 400
            assert client.get("/api/auth/reset-password/validate", params={"token": rst_tok1}).status_code == 400

            # Expired reset token MUST fail
            fp_exp = client.post("/api/auth/forgot-password", json={"email": pas_email})
            assert fp_exp.status_code == 200
            rst_tok_exp = extract_token_from_email(pop_emails_for(pas_email, "password_reset")[-1])
            exp_hash = hashlib.sha256(rst_tok_exp.encode()).hexdigest()
            assert psql_exec(f"UPDATE password_resets SET expires_at = NOW() - INTERVAL '5 minutes' WHERE token_hash = '{exp_hash}';").returncode == 0
            assert client.post("/api/auth/reset-password", json={"token": rst_tok_exp, "new_password": pw2, "confirm_password": pw2}).status_code == 400

            # Verify plaintext reset token is NOT stored in password_resets
            db_check = psql_exec(f"SELECT COUNT(*) FROM password_resets WHERE token_hash = '{rst_tok1}';")
            assert "0" in db_check.stdout
            print("[PASS 2] Forgot/Reset password: non-enumerating, hashed 20m token, expiry, single-use & session revocation")

            # Sign in with new password
            assert client.post("/api/auth/login", json={"email": pas_email, "password": pw1}).status_code == 401
            login1 = client.post("/api/auth/login", json={"email": pas_email, "password": pw2})
            assert login1.status_code == 200, login1.text
            hdr_pas = {"Authorization": f"Bearer {login1.json()['token']}"}

            # 3. Two-Step Verification (TOTP) Enrollment, Code Verification, Replay Guard, Recovery Codes & Disable
            enroll = client.post("/api/auth/2fa/enroll", headers=hdr_pas, json={})
            assert enroll.status_code == 200, enroll.text
            sec_b32 = enroll.json()["secret_base32"]
            uri = enroll.json()["otpauth_uri"]
            rec_codes = enroll.json()["recovery_codes"]
            assert uri.startswith("otpauth://totp/RiderX:") and len(rec_codes) == 8

            # Confirm TOTP secret encrypted at rest (`gcm1$...`) and NOT plaintext
            db_sec = psql_exec(f"SELECT secret_enc FROM user_mfa WHERE user_id = {u['id']};")
            assert "gcm1$" in db_sec.stdout and sec_b32 not in db_sec.stdout

            # Bad TOTP cannot enable 2FA
            assert client.post("/api/auth/2fa/enable", headers=hdr_pas, json={"code": "000000"}).status_code == 401

            # Expired TOTP step rejected
            old_code, _ = compute_totp(sec_b32, -5)
            assert client.post("/api/auth/2fa/enable", headers=hdr_pas, json={"code": old_code}).status_code == 401

            # Valid TOTP enables 2FA cleanly
            live_code, step_used = compute_totp(sec_b32, 0)
            en_ok = client.post("/api/auth/2fa/enable", headers=hdr_pas, json={"code": live_code})
            assert en_ok.status_code == 200 and en_ok.json()["two_factor_enabled"] is True

            # Login now requires Step-2 TOTP challenge
            ch1 = client.post("/api/auth/login", json={"email": pas_email, "password": pw2})
            assert ch1.status_code == 200 and ch1.json()["mfa_required"] is True
            ch_tok = ch1.json()["mfa_challenge_token"]

            # Replay of exact TOTP code used at the same 30s time step MUST be rejected!
            replay = client.post("/api/auth/2fa/verify", json={"mfa_challenge_token": ch_tok, "code": live_code})
            assert replay.status_code == 401, f"Expected TOTP replay blocked, got {replay.status_code}: {replay.text}"

            # Invalid recovery code rejected; valid recovery code works ONCE then fails reuse
            assert client.post("/api/auth/2fa/verify", json={"mfa_challenge_token": ch_tok, "recovery_code": "BAD00-CODE0"}).status_code == 401
            rec_ok = client.post("/api/auth/2fa/verify", json={"mfa_challenge_token": ch_tok, "recovery_code": rec_codes[0]})
            assert rec_ok.status_code == 200 and rec_ok.json()["mfa_verified"] is True
            assert rec_ok.json()["remaining_recovery_codes"] == 7
            hdr_pas2 = {"Authorization": f"Bearer {rec_ok.json()['token']}"}

            # Reusing rec_codes[0] on a new challenge fails!
            ch2 = client.post("/api/auth/login", json={"email": pas_email, "password": pw2}).json()["mfa_challenge_token"]
            assert client.post("/api/auth/2fa/verify", json={"mfa_challenge_token": ch2, "recovery_code": rec_codes[0]}).status_code == 401

            # Next step (+1) TOTP succeeds (also verify regeneration of recovery codes requires password + valid non-replayed TOTP)
            next_code, _ = compute_totp(sec_b32, 1)
            if next_code == live_code:
                next_code, _ = compute_totp(sec_b32, 2)
            # Wrong password fails regenerate
            assert client.post("/api/auth/2fa/recovery-codes/regenerate", headers=hdr_pas2, json={"password": "WrongPassword", "code": next_code}).status_code == 401
            regen = client.post("/api/auth/2fa/recovery-codes/regenerate", headers=hdr_pas2, json={"password": pw2, "code": next_code})
            assert regen.status_code == 200 and len(regen.json()["recovery_codes"]) == 8
            new_codes = regen.json()["recovery_codes"]
            print("[PASS 3] Universal 2FA: AES-GCM encryption, TOTP replay rejection, single-use & rotated recovery codes")

            # 4. Lost Authenticator Device Recovery (Additional Identity Proof)
            ch3 = client.post("/api/auth/login", json={"email": pas_email, "password": pw2}).json()["mfa_challenge_token"]
            # Wrong phone rejected
            assert client.post("/api/auth/2fa/recovery/request", json={"mfa_challenge_token": ch3, "phone": "9900000000"}).status_code == 403
            # Valid phone + verified email sends recovery email
            rec_req = client.post("/api/auth/2fa/recovery/request", json={"mfa_challenge_token": ch3, "phone": pas_phone})
            assert rec_req.status_code == 200 and rec_req.json()["status"] == "email_sent"
            rec_tok = extract_token_from_email(pop_emails_for(pas_email, "mfa_recovery")[-1])
            # Complete requires token + phone + password; revokes old session & clears 2FA
            assert client.post("/api/auth/2fa/recovery/complete", json={"token": rec_tok, "phone": pas_phone, "password": "WrongPassword"}).status_code == 401
            comp = client.post("/api/auth/2fa/recovery/complete", json={"token": rec_tok, "phone": pas_phone, "password": pw2})
            assert comp.status_code == 200 and comp.json()["recovered"] is True
            assert client.get("/api/auth/me", headers=hdr_pas2).status_code == 401
            login_after_rec = client.post("/api/auth/login", json={"email": pas_email, "password": pw2})
            assert login_after_rec.status_code == 200 and "token" in login_after_rec.json()
            print("[PASS 4] Lost-device 2FA recovery: phone+email+password verification cleared 2FA and revoked prior sessions")

            # 5. Role-Based Security: Admin Mandatory 2FA + Super Admin Policy for Drivers
            sa_email = f"super_{sfx}@riderx.ai"
            bs = client.post(
                "/api/admin/bootstrap",
                headers={"X-Bootstrap-Secret": BOOTSTRAP_SECRET},
                json={"full_name": "Root SA", "email": sa_email, "phone": "9999888877", "password": "SuperStrong!2026"},
            )
            assert bs.status_code == 201, bs.text
            sa_ch = bs.json()["mfa_challenge_token"]
            # Admin blocked from admin endpoints before completing MFA!
            assert client.get("/api/admin/overview", headers={"Authorization": f"Bearer {sa_ch}"}).status_code == 401
            sa_enroll = client.post("/api/admin/mfa/enroll", json={"mfa_challenge_token": sa_ch}).json()
            sa_code, _ = compute_totp(sa_enroll["secret_base32"], 0)
            sa_ver = client.post("/api/admin/mfa/verify-enrollment", json={"mfa_challenge_token": sa_ch, "code": sa_code})
            assert sa_ver.status_code == 200
            sa_hdr = {"Authorization": f"Bearer {sa_ver.json()['token']}"}

            # Admin CANNOT disable 2FA
            assert client.post("/api/auth/2fa/disable", headers=sa_hdr, json={"password": "SuperStrong!2026", "code": sa_code}).status_code == 403

            # Driver Policy Enforcement ("required")
            pol = client.put("/api/admin/security/driver-policy", headers=sa_hdr, json={"driver_2fa_policy": "required"})
            assert pol.status_code == 200 and pol.json()["driver_2fa_policy"] == "required"

            drv_email = f"drv_{sfx}@riderx.test"
            drv_reg = client.post(
                "/api/auth/register",
                json={"full_name": "Required 2FA Driver", "email": drv_email, "phone": "9811334455", "password": pw2, "role": "driver"},
            )
            assert drv_reg.status_code == 201 and drv_reg.json()["mfa_setup_required"] is True, drv_reg.text
            drv_ch = drv_reg.json()["mfa_challenge_token"]
            drv_en = client.post("/api/auth/2fa/enroll", json={"mfa_challenge_token": drv_ch}).json()
            drv_code, _ = compute_totp(drv_en["secret_base32"], 0)
            drv_ok = client.post("/api/auth/2fa/enable", json={"mfa_challenge_token": drv_ch, "code": drv_code})
            assert drv_ok.status_code == 200 and "token" in drv_ok.json()
            drv_hdr = {"Authorization": f"Bearer {drv_ok.json()['token']}"}
            # Driver CANNOT disable 2FA when platform policy is 'required'
            assert client.post("/api/auth/2fa/disable", headers=drv_hdr, json={"password": pw2, "code": drv_en["recovery_codes"][0]}).status_code == 403

            # 5 failures trigger 10-min MFA lockout (429)
            drv_ch2 = client.post("/api/auth/login", json={"email": drv_email, "password": pw2}).json()["mfa_challenge_token"]
            for _ in range(5):
                client.post("/api/auth/2fa/verify", json={"mfa_challenge_token": drv_ch2, "code": "000000"})
            locked = client.post("/api/auth/2fa/verify", json={"mfa_challenge_token": drv_ch2, "code": "000000"})
            assert locked.status_code == 429 and locked.json()["code"] == "MFA_LOCKED"
            print("[PASS 5] Role enforcement: Admin & policy-required Driver 2FA enforced, lockout verified")

            # 6. Immutable auth_audit_logs PostgreSQL trigger
            mut = psql_exec("DELETE FROM auth_audit_logs WHERE id = (SELECT MIN(id) FROM auth_audit_logs);")
            assert mut.returncode != 0 and "append-only" in mut.stderr.lower()
            print("[PASS 6] PostgreSQL auth_audit_logs append-only immutability verified")

        print("ALL FORGOT PASSWORD, EMAIL VERIFICATION, 2FA & ROLE SECURITY E2E TESTS PASSED!")
    finally:
        server.shutdown()


if __name__ == "__main__":
    run_all_tests()
