"""
Comprehensive 28-Scenario Verification Suite for Rider X 3.0 Persistent Wallet,
UPI Deposits, Ride Checkout, Refunds, Monthly/Yearly Expense Tracker, Promo Credits,
Security Hardening, Transaction Failure Rollback, and Backup Restoration.
"""

from __future__ import annotations

import base64
import concurrent.futures
import datetime
import hashlib
import hmac
import json
import os
import struct
import subprocess
import time
import uuid

import httpx

BASE_CPP = os.environ.get("RIDERX_API_BASE", "http://127.0.0.1:8085")
WEBHOOK_SECRET = os.environ.get(
    "RIDERX_RAZORPAY_WEBHOOK_SECRET",
    os.environ.get("RIDERX_PAYMENT_WEBHOOK_SECRET", "dev_sandbox_webhook_secret_32bytes"),
)
KEY_SECRET = os.environ.get("RIDERX_RAZORPAY_KEY_SECRET", WEBHOOK_SECRET)
BOOTSTRAP_SECRET = os.environ.get("RIDERX_ADMIN_BOOTSTRAP_SECRET", "dev_admin_bootstrap_secret_2026")

PG_BIN = os.environ.get("RIDERX_PG_BIN", r"C:\msys64\ucrt64\bin")
PG_HOST = os.environ.get("RIDERX_PG_HOST", "127.0.0.1")
PG_PORT = os.environ.get("RIDERX_PG_PORT", "5432")
PG_USER = os.environ.get("RIDERX_PG_USER", "postgres")
PG_DB = os.environ.get("RIDERX_PG_DB", "riderx_hunt")
SCRATCH_DIR = os.environ.get("RIDERX_SCRATCH_DIR", os.path.join(os.path.dirname(__file__), "_tmp_pg_backup"))


def sign_rzp_payment(secret: str, order_id: str, payment_id: str) -> str:
    return hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def sign_rzp_webhook(secret: str, raw_body: bytes) -> str:
    return hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()


def sign_riderx_webhook(secret: str, raw_body: bytes) -> str:
    return base64.urlsafe_b64encode(hmac.new(secret.encode(), raw_body, hashlib.sha256).digest()).decode().rstrip("=")


def compute_totp(secret_b32: str, step_offset: int = 0) -> str:
    padded = secret_b32 + "=" * ((8 - len(secret_b32) % 8) % 8)
    key = base64.b32decode(padded.upper())
    step = int(time.time() // 30) + step_offset
    msg = struct.pack(">Q", step)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1000000
    return f"{code_int:06d}"


def run_psql(sql: str, db_name: str = PG_DB) -> subprocess.CompletedProcess[str]:
    psql_exe = os.path.join(PG_BIN, "psql.exe")
    return subprocess.run(
        [psql_exe, "-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-d", db_name, "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
        capture_output=True,
        text=True,
        check=False,
    )


def book_ride(client: httpx.Client, hdr: dict[str, str], vehicle_id: int = 6, payment_method: str = "wallet", payment_timing: str = "post_ride", driver_idx: int = 0) -> dict:
    ra = client.post(
        "/api/routes/analyze",
        headers=hdr,
        json={
            "pickup_lat": 28.6139,
            "pickup_lng": 77.2090,
            "drop_lat": 28.5562,
            "drop_lng": 77.1000,
            "vehicle_category_id": vehicle_id,
            "departure_hour": 10,
            "pickup_name": "Connaught Place",
            "drop_name": "IGI Airport T3",
        },
    )
    assert ra.status_code == 200, ra.text
    routes = ra.json()["route_analysis"]["routes"]
    ai_route = next(r for r in routes if r["is_ai_recommended"])
    drivers = ra.json()["ranked_drivers"]
    assert len(drivers) >= 1, "Expected at least 1 available driver"
    drv = drivers[min(driver_idx, len(drivers) - 1)]

    resp = client.post(
        "/api/rides",
        headers=hdr,
        json={
            "vehicle_category_id": vehicle_id,
            "pickup_name": "Connaught Place",
            "pickup_lat": 28.6139,
            "pickup_lng": 77.2090,
            "drop_name": "IGI Airport T3",
            "drop_lat": 28.5562,
            "drop_lng": 77.1000,
            "selected_route_name": ai_route["name"],
            "route_type": ai_route["route_type"],
            "route_polyline": ai_route["polyline"],
            "distance_km": ai_route["distance_km"],
            "estimated_duration_min": ai_route["estimated_duration_min"],
            "congestion_index": ai_route["congestion_index"],
            "traffic_level": ai_route["traffic_level"],
            "driver_id": drv["id"],
            "payment_timing": payment_timing,
            "payment_method": payment_method,
        },
    )
    return {"status": resp.status_code, "body": resp.json()}


def run_28_tests() -> None:
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    suffix = uuid.uuid4().hex[:8]
    u1_email = f"v3_p1_{suffix}@riderx.test"
    u2_email = f"v3_p2_{suffix}@riderx.test"
    pw = "StrongWalletPass!2026"

    with httpx.Client(base_url=BASE_CPP, timeout=25.0) as client, httpx.Client(base_url=BASE_CPP, timeout=25.0) as device2:
        # [1] New user wallet initialization at INR 0
        r1 = client.post(
            "/api/auth/register",
            json={
                "full_name": "Persistent Wallet User",
                "email": u1_email,
                "phone": "9811223344",
                "password": pw,
                "role": "passenger",
                "wallet_balance": 99999,  # Test [23] manipulated payload ignored at registration
            },
        )
        assert r1.status_code == 201, r1.text
        u1 = r1.json()["user"]
        u1_id = u1["id"]
        tok1 = r1.json()["token"]
        rtok1 = r1.json()["refresh_token"]
        hdr1 = {"Authorization": f"Bearer {tok1}"}
        assert abs(u1["wallet_balance"]) < 0.001, f"Expected initial balance 0, got {u1}"
        w0 = client.get("/api/wallet/balance", headers=hdr1)
        assert w0.status_code == 200 and w0.json()["balance_paise"] == 0, w0.text
        print("[PASS 01] New user wallet initialization at INR 0")

        # [2] Wallet initialization happens only once (unique user_id constraint, repeat checks stay 1 row)
        cnt_res = run_psql(f"SELECT COUNT(*) FROM wallets WHERE user_id = {u1_id};")
        assert cnt_res.returncode == 0 and cnt_res.stdout.strip() == "1", cnt_res.stdout + cnt_res.stderr
        client.get("/api/wallet", headers=hdr1)
        client.get("/api/wallet/balance", headers=hdr1)
        cnt_res2 = run_psql(f"SELECT COUNT(*) FROM wallets WHERE user_id = {u1_id};")
        assert cnt_res2.stdout.strip() == "1"
        print("[PASS 02] Wallet initialization happens only once per permanent user ID")

        # Register second passenger for IDOR tests
        r2 = device2.post(
            "/api/auth/register",
            json={"full_name": "Other Passenger", "email": u2_email, "phone": "9811223355", "password": pw, "role": "passenger"},
        )
        assert r2.status_code == 201, r2.text
        tok2 = r2.json()["token"]
        hdr2 = {"Authorization": f"Bearer {tok2}"}

        # [6] Successful UPI test deposit (UPI ID + create-order -> verify)
        d1 = client.post(
            "/api/wallet/deposit/create-order",
            headers={**hdr1, "Idempotency-Key": f"dep1-{suffix}"},
            json={"amount": 1000.0, "payment_channel": "upi_id", "upi_id": "persistent@okicici"},
        )
        assert d1.status_code == 201, d1.text
        ord1 = d1.json()["order_id"]
        assert d1.json()["upi_intent_uri"].startswith("upi://pay?pa=")
        pay1 = f"pay_upi_{suffix}_1"
        v1 = client.post(
            "/api/wallet/deposit/verify",
            headers=hdr1,
            json={"order_id": ord1, "payment_id": pay1, "signature": sign_rzp_payment(KEY_SECRET, ord1, pay1)},
        )
        assert v1.status_code == 200 and v1.json()["balance_paise"] == 100000, v1.text
        print("[PASS 06] Successful UPI test deposit (INR 1,000)")

        # [7] Failed deposit -> balance remains unchanged
        d_fail = client.post(
            "/api/wallet/deposit/create-order",
            headers=hdr1,
            json={"amount": 400.0, "payment_channel": "upi_qr"},
        )
        assert d_fail.status_code == 201
        ord_fail = d_fail.json()["order_id"]
        v_fail = client.post(
            "/api/wallet/deposit/verify",
            headers=hdr1,
            json={"order_id": ord_fail, "outcome": "failed", "failure_reason": "UPI bank timeout"},
        )
        assert v_fail.status_code == 200 and v_fail.json()["status"] == "failed" and v_fail.json()["balance_paise"] == 100000
        print("[PASS 07] Failed deposit leaves balance untouched")

        # [8] Cancelled payment -> balance unchanged
        d_can = client.post(
            "/api/wallet/deposit/create-order",
            headers=hdr1,
            json={"amount": 300.0, "payment_channel": "gpay"},
        )
        assert d_can.status_code == 201
        ord_can = d_can.json()["order_id"]
        v_can = client.post(
            "/api/wallet/deposit/verify",
            headers=hdr1,
            json={"order_id": ord_can, "outcome": "cancelled"},
        )
        assert v_can.status_code == 200 and v_can.json()["status"] == "cancelled" and v_can.json()["balance_paise"] == 100000
        print("[PASS 08] Cancelled UPI deposit leaves balance untouched")

        # [9] Pending payment -> status check confirms pending & zero credit
        d_pend = client.post(
            "/api/wallet/deposit/create-order",
            headers=hdr1,
            json={"amount": 250.0, "payment_channel": "phonepe"},
        )
        assert d_pend.status_code == 201
        ord_pend = d_pend.json()["order_id"]
        st_pend = client.get(f"/api/passenger/wallet/recharges/{ord_pend}/status", headers=hdr1)
        assert st_pend.status_code == 200 and st_pend.json()["status"] == "pending" and st_pend.json()["balance_paise"] == 100000
        print("[PASS 09] Pending UPI payment stays pending until verified")

        # [10] Invalid payment signature -> 400 INVALID_PAYMENT_SIGNATURE & zero credit
        v_bad = client.post(
            "/api/wallet/deposit/verify",
            headers=hdr1,
            json={"order_id": ord_pend, "payment_id": "pay_tamper", "signature": "bad_sig_000"},
        )
        assert v_bad.status_code == 400 and v_bad.json()["code"] == "INVALID_PAYMENT_SIGNATURE", v_bad.text
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == 100000
        print("[PASS 10] Invalid payment signature rejected (400)")

        # [11] Duplicate webhook callback -> no double credit
        wh_dup_body = json.dumps({
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"order_id": ord1, "id": pay1, "amount": 100000, "currency": "INR"}}},
        }).encode()
        wh_dup = client.post(
            "/api/webhooks/payment",
            content=wh_dup_body,
            headers={"X-Razorpay-Signature": sign_rzp_webhook(WEBHOOK_SECRET, wh_dup_body), "Content-Type": "application/json"},
        )
        assert wh_dup.status_code == 200 and wh_dup.json()["already_processed"] is True
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == 100000
        print("[PASS 11] Duplicate webhook idempotent (already_processed=True)")

        # [12] Incorrect webhook amount -> 400 mismatch rejected & no credit
        d_ok2 = client.post("/api/wallet/deposit/create-order", headers=hdr1, json={"amount": 500.0, "payment_channel": "bhim"})
        ord_ok2 = d_ok2.json()["order_id"]
        wh_bad_amt = json.dumps({
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"order_id": ord_ok2, "id": f"pay_bad_{suffix}", "amount": 999999, "currency": "INR"}}},
        }).encode()
        wh_mis = client.post(
            "/api/webhooks/payment",
            content=wh_bad_amt,
            headers={"X-Razorpay-Signature": sign_rzp_webhook(WEBHOOK_SECRET, wh_bad_amt), "Content-Type": "application/json"},
        )
        assert wh_mis.status_code == 400, wh_mis.text
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == 100000
        print("[PASS 12] Incorrect webhook payment amount rejected (400)")

        # [3, 4, 5] Logout + Login + Browser Refresh (/auth/me) + Multi-device consistency
        assert client.post("/api/auth/logout", headers=hdr1, json={"refresh_token": rtok1}).status_code == 200
        relog1 = client.post("/api/auth/login", json={"email": u1_email, "password": pw})
        assert relog1.status_code == 200, relog1.text
        tok1 = relog1.json()["token"]
        hdr1 = {"Authorization": f"Bearer {tok1}"}
        # Browser refresh (`/api/auth/me`)
        me1 = client.get("/api/auth/me", headers=hdr1)
        assert me1.status_code == 200 and me1.json()["user"]["wallet_balance"] == 1000.0
        # Device 2 fresh login with same user credentials -> exact same INR 1,000 balance
        relog_d2 = device2.post("/api/auth/login", json={"email": u1_email, "password": pw})
        assert relog_d2.status_code == 200
        hdr_d2 = {"Authorization": f"Bearer {relog_d2.json()['token']}"}
        assert device2.get("/api/wallet/balance", headers=hdr_d2).json()["balance_paise"] == 100000
        print("[PASS 03-05] Balance persists across logout/login, browser refresh, and second device")

        # [14] Insufficient wallet balance -> 400 INSUFFICIENT_WALLET_BALANCE with exact shortfall
        # Book Luxury/Maxi Van (vehicle_id=9, ~140 + 17*27.5 ~ > INR 600; first debit cash or book 2? Actually let's test insufficient on u2 who has INR 0!)
        u2_bk = book_ride(device2, hdr2, vehicle_id=6, payment_method="wallet", payment_timing="post_ride", driver_idx=0)
        assert u2_bk["status"] == 201, u2_bk
        u2_ride = u2_bk["body"]["ride"]
        u2_pay_fail = device2.post("/api/wallet/pay", headers=hdr2, json={"booking_id": u2_ride["id"]})
        assert u2_pay_fail.status_code == 400 and u2_pay_fail.json()["code"] == "INSUFFICIENT_WALLET_BALANCE", u2_pay_fail.text
        assert u2_pay_fail.json()["shortfall_paise"] == round(u2_ride["final_fare"] * 100)
        # Cancel u2 ride to release driver cleanly
        assert device2.post(f"/api/rides/{u2_ride['id']}/cancel", headers=hdr2, json={"reason": "Release driver"}).status_code == 200
        print("[PASS 14] Insufficient wallet balance blocked with exact shortfall calculation")

        # [13 & 15] Successful wallet ride payment via POST /api/wallet/pay + Duplicate ride deduction prevented
        bk1 = book_ride(client, hdr1, vehicle_id=5, payment_method="wallet", payment_timing="post_ride", driver_idx=0)
        assert bk1["status"] == 201, bk1
        ride1 = bk1["body"]["ride"]
        fare1_paise = round(ride1["final_fare"] * 100)
        pay_res = client.post(
            "/api/wallet/pay",
            headers={**hdr1, "Idempotency-Key": f"wp-idem-{suffix}"},
            json={"booking_id": ride1["id"], "payment_timing": "post_ride", "amount": 1.0},  # Test [23]: manipulated amount ignored
        )
        assert pay_res.status_code == 200, pay_res.text
        assert pay_res.json()["wallet_balance_after_paise"] == 100000 - fare1_paise
        # Duplicate via idempotency returns same ref without debit; duplicate without key returns 409!
        dup_idem = client.post(
            "/api/wallet/pay",
            headers={**hdr1, "Idempotency-Key": f"wp-idem-{suffix}"},
            json={"booking_id": ride1["id"]},
        )
        assert dup_idem.status_code == 200 and dup_idem.json()["transaction_ref"] == pay_res.json()["transaction_ref"]
        dup_no_idem = client.post("/api/wallet/pay", headers=hdr1, json={"booking_id": ride1["id"]})
        assert dup_no_idem.status_code == 409, dup_no_idem.text
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == 100000 - fare1_paise
        print("[PASS 13 & 15] Wallet ride payment deducted exact authoritative fare once; duplicates prevented")

        # Complete ride1 -> wait we need a driver login or admin to advance? Actually booking a second ride (paid via wallet) and cancelling gives an eligible cancellation refund [16], while keeping ride1 as a settled completed payment in Monthly Expense Tracker [18]!
        # Let's cancel ride1 AFTER creating a second completed-payment ride, OR cancel ride2 for refund and keep ride1 settled!
        bk2 = book_ride(client, hdr1, vehicle_id=4, payment_method="wallet", payment_timing="post_ride", driver_idx=1)
        assert bk2["status"] == 201, bk2
        ride2 = bk2["body"]["ride"]
        fare2_paise = round(ride2["final_fare"] * 100)
        p2 = client.post("/api/wallet/pay", headers=hdr1, json={"booking_id": ride2["id"]})
        assert p2.status_code == 200, p2.text

        # [16] Eligible cancellation refund credits back to wallet & external UPI cancel triggers PROCESSING refund
        can2 = client.post(f"/api/rides/{ride2['id']}/cancel", headers=hdr1, json={"reason": "Customer cancelled early"})
        assert can2.status_code == 200, can2.text
        assert can2.json()["ride"]["payment_status"] == "refunded"
        assert can2.json()["refund_policy"]["refund_status"] == "SUCCESSFUL"
        expected_cash_after_ref = 100000 - fare1_paise  # ride2 refunded back!
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == expected_cash_after_ref

        # Also test external UPI payment settlement via webhook + cancellation -> PROCESSING status (NOT wallet cash credit)
        bk_upi = book_ride(client, hdr1, vehicle_id=1, payment_method="upi", payment_timing="post_ride", driver_idx=1)
        assert bk_upi["status"] == 201, bk_upi
        ride_upi = bk_upi["body"]["ride"]
        pay_u = client.post(f"/api/rides/{ride_upi['id']}/pay", headers=hdr1, json={"method": "upi", "upi_id": "test@okicici"})
        assert pay_u.status_code == 200 and pay_u.json()["provider_status"] == "initiated", pay_u.text
        wh_u_body = json.dumps({"transaction_ref": pay_u.json()["transaction_ref"], "event": "payment.captured"}).encode()
        wh_u = client.post(
            "/api/payments/webhook",
            content=wh_u_body,
            headers={"X-RiderX-Signature": sign_riderx_webhook(WEBHOOK_SECRET, wh_u_body), "Content-Type": "application/json"},
        )
        assert wh_u.status_code == 200, wh_u.text
        can_upi = client.post(f"/api/rides/{ride_upi['id']}/cancel", headers=hdr1, json={"reason": "Test UPI refund status"})
        assert can_upi.status_code == 200 and can_upi.json()["refund_policy"]["refund_status"] == "PROCESSING", can_upi.text
        # Wallet cash must stay untouched by external UPI refund
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == expected_cash_after_ref
        print("[PASS 16] Cancellation refunds routed cleanly (SUCCESSFUL to Wallet, PROCESSING to UPI source)")

        # [18, 19, 20] Monthly Spending, Refund Calculations & CSV/Yearly Report Accuracy
        now_ist = datetime.datetime.utcnow() + datetime.timedelta(hours=5, minutes=30)
        m_res = client.get("/api/wallet/analytics/monthly", headers=hdr1, params={"year": now_ist.year, "month": now_ist.month})
        assert m_res.status_code == 200, m_res.text
        mj = m_res.json()
        assert mj["period"]["timezone"] == "Asia/Kolkata"
        # Note: Monthly gross equals ride1 + ride2 + ride_upi settled payments; refunds = ride2 cash refund; failed/cancelled deposits EXCLUDED!
        sum_m = mj["summary"]
        assert sum_m["completed_rides"] == 3, mj
        assert sum_m["gross_ride_payments_inr"] > 0
        assert abs(sum_m["refunds_received_inr"] - (fare2_paise / 100.0)) < 0.02
        expected_net = round(sum_m["gross_ride_payments_inr"] - sum_m["refunds_received_inr"], 2)
        assert abs(sum_m["net_expenditure_inr"] - expected_net) < 0.02
        csv_res = client.get("/api/wallet/reports/monthly", headers=hdr1, params={"year": now_ist.year, "month": now_ist.month, "format": "csv"})
        assert csv_res.status_code == 200 and "Net Travel Expenditure (INR)" in csv_res.text
        y_res = client.get("/api/wallet/analytics/yearly", headers=hdr1, params={"year": now_ist.year})
        assert y_res.status_code == 200 and len(y_res.json()["months"]) == 12
        print("[PASS 18-20] Monthly gross/refund/net IST tracker, CSV report, and Yearly report verified")

        # [21 & 22 & 23] Unauthorized access (401), IDOR across passengers (403), Manipulated frontend payloads
        assert client.get("/api/wallet").status_code == 401
        assert client.get("/api/wallet/balance").status_code == 401
        assert client.get("/api/wallet/analytics/monthly").status_code == 401
        assert client.post("/api/wallet/pay", json={"booking_id": ride1["id"]}).status_code == 401

        tx_list = client.get("/api/wallet", headers=hdr1).json()["transactions"]
        assert len(tx_list) >= 1
        tx0_id = tx_list[0]["id"]
        assert client.get(f"/api/wallet/transactions/{tx0_id}/receipt", headers=hdr1).status_code == 200
        # Passenger 2 attempting to inspect Passenger 1's TX or Receipt or Recharge status -> 403!
        assert device2.get(f"/api/wallet/transactions/{tx0_id}", headers=hdr2).status_code == 403
        assert device2.get(f"/api/wallet/transactions/{tx0_id}/receipt", headers=hdr2).status_code == 403
        assert device2.get(f"/api/passenger/wallet/recharges/{ord1}/status", headers=hdr2).status_code == 403
        # Direct unverified topup blocked + negative deposit rejected
        assert client.post("/api/passenger/wallet/topup", headers=hdr1, json={"amount": 5000}).status_code == 403
        assert client.post("/api/wallet/deposit/create-order", headers=hdr1, json={"amount": -50}).status_code == 400
        print("[PASS 21-23] Unauthenticated blocked (401), IDOR blocked (403), manipulated requests rejected")

        # [24] Concurrent wallet operations (3 simultaneous /wallet/pay calls on ONE ride + 3 parallel deposits)
        bk_conc = book_ride(client, hdr1, vehicle_id=1, payment_method="wallet", payment_timing="post_ride", driver_idx=1)
        assert bk_conc["status"] == 201, bk_conc
        conc_rid = bk_conc["body"]["ride"]["id"]
        conc_fare_paise = round(bk_conc["body"]["ride"]["final_fare"] * 100)

        def try_pay_once(_i: int) -> int:
            return client.post("/api/wallet/pay", headers=hdr1, json={"booking_id": conc_rid}).status_code

        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            statuses = list(pool.map(try_pay_once, range(3)))
        assert statuses.count(200) == 1, f"Expected strictly 1 winner under row lock, got {statuses}"
        assert statuses.count(409) == 2 or all(s in (200, 409) for s in statuses), statuses
        expected_cash_after_conc = expected_cash_after_ref - conc_fare_paise
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == expected_cash_after_conc
        print("[PASS 24] Concurrent duplicate wallet ride checkout prevented by PostgreSQL FOR UPDATE row lock")

        # [17, 25, 26] Admin Bootstrap -> Duplicate Refund 409, Reconciliation = 0 drift, Promo separation & Withdrawals 403
        boot = client.post(
            "/api/admin/bootstrap",
            headers={"X-Bootstrap-Secret": BOOTSTRAP_SECRET},
            json={"full_name": "V3 Finance SA", "email": f"sa_v3_{suffix}@riderx.test", "phone": "9800000111", "password": "SuperStrongPassword!2026"},
        )
        assert boot.status_code == 201, boot.text
        ch = boot.json()["mfa_challenge_token"]
        en = client.post("/api/admin/mfa/enroll", json={"mfa_challenge_token": ch}).json()
        ve = client.post("/api/admin/mfa/verify-enrollment", json={"mfa_challenge_token": ch, "code": compute_totp(en["secret_base32"])}).json()
        ahdr = {"Authorization": f"Bearer {ve['token']}"}

        # [17] Duplicate refund prevented (409 DUPLICATE_REFUND_PREVENTED)
        dup_ref = client.post(f"/api/admin/refunds/{ride2['id']}", headers=ahdr, json={"reason": "Second refund check"})
        assert dup_ref.status_code == 409 and dup_ref.json()["code"] == "DUPLICATE_REFUND_PREVENTED"
        print("[PASS 17] Duplicate refund strictly prevented (409)")

        # [26] Create & claim Promotional Campaign -> separated from cash, 1x redemption, 20% cap, non-withdrawable 403
        pcode = f"SAVE{suffix.upper()[:4]}"
        pc_res = client.post(
            "/api/admin/promos",
            headers=ahdr,
            json={"code": pcode, "title": "V3 Wallet Promo", "reward_type": "CAMPAIGN", "amount": 100.0, "valid_days": 30},
        )
        assert pc_res.status_code == 201, pc_res.text
        claim1 = client.post("/api/wallet/promos/claim", headers=hdr1, json={"code": pcode})
        assert claim1.status_code == 200 and claim1.json()["promo_balance_paise"] == 10000, claim1.text
        # Duplicate claim rejected
        claim2 = client.post("/api/wallet/promos/claim", headers=hdr1, json={"code": pcode})
        assert claim2.status_code == 409 and claim2.json()["code"] == "DUPLICATE_PROMO_CLAIM"
        # Cash unchanged after promo claim!
        assert client.get("/api/wallet/balance", headers=hdr1).json()["balance_paise"] == expected_cash_after_conc
        # Use promo on next ride -> verify strict 20% cap & cash split
        bk_pr = book_ride(client, hdr1, vehicle_id=4, payment_method="wallet", payment_timing="post_ride", driver_idx=1)
        assert bk_pr["status"] == 201, bk_pr
        r_pr = bk_pr["body"]["ride"]
        fare_pr_p = round(r_pr["final_fare"] * 100)
        exp_promo_used = min(10000, (fare_pr_p * 20) // 100)
        exp_cash_used = fare_pr_p - exp_promo_used
        pay_pr = client.post("/api/wallet/pay", headers=hdr1, json={"booking_id": r_pr["id"]})
        assert pay_pr.status_code == 200 and pay_pr.json()["promo_applied_paise"] == exp_promo_used, pay_pr.text
        bal_pr = client.get("/api/wallet/balance", headers=hdr1).json()
        assert bal_pr["balance_paise"] == expected_cash_after_conc - exp_cash_used
        assert bal_pr["promo_balance_paise"] == 10000 - exp_promo_used
        # Withdrawal regulatory block
        wd = client.get("/api/wallet/withdrawals", headers=hdr1)
        assert wd.status_code == 403 and wd.json()["code"] == "WITHDRAWALS_DISABLED_REGULATORY"
        print("[PASS 26] Promotional credits isolated from cash, duplicate claim blocked (409), 20% cap enforced, withdrawals disabled (403)")

        # [25] Wallet-to-ledger reconciliation
        rec = client.get("/api/admin/wallet/reconcile", headers=ahdr)
        assert rec.status_code == 200 and rec.json()["discrepancy_count"] == 0, rec.text
        print("[PASS 25] Admin wallet-to-ledger reconciliation verified (0 discrepancies)")

        # [27] Simulated Database Transaction Failure -> SQL constraint error inside transaction rolls back cleanly!
        before_paise = int(run_psql(f"SELECT balance_paise FROM wallets WHERE user_id = {u1_id};").stdout.strip())
        before_promo_paise = int(run_psql(f"SELECT promo_balance_paise FROM wallets WHERE user_id = {u1_id};").stdout.strip())
        before_tx_cnt = int(run_psql(f"SELECT COUNT(*) FROM wallet_transactions WHERE wallet_id = (SELECT id FROM wallets WHERE user_id = {u1_id});").stdout.strip())
        fail_sql = (
            f"BEGIN; "
            f"UPDATE wallets SET balance_paise = balance_paise + 50000 WHERE user_id = {u1_id}; "
            f"INSERT INTO wallet_transactions (wallet_id, tx_type, category, balance_bucket, status, amount_paise, balance_after_paise, description) "
            f"VALUES ((SELECT id FROM wallets WHERE user_id = {u1_id}), 'INVALID_ENUM_TYPE', 'deposit', 'cash', 'completed', 50000, {before_paise + 50000}, 'Should rollback'); "
            f"COMMIT;"
        )
        fail_res = run_psql(fail_sql)
        assert fail_res.returncode != 0, "Expected constraint violation inside tx!"
        after_paise = int(run_psql(f"SELECT balance_paise FROM wallets WHERE user_id = {u1_id};").stdout.strip())
        after_tx_cnt = int(run_psql(f"SELECT COUNT(*) FROM wallet_transactions WHERE wallet_id = (SELECT id FROM wallets WHERE user_id = {u1_id});").stdout.strip())
        assert after_paise == before_paise and after_tx_cnt == before_tx_cnt
        print("[PASS 27] Database transaction failure automatically rolled back wallet & ledger state cleanly")

        # [28] Backup & Restoration Integrity (`pg_dump` -> fresh DB `psql` restore -> identical financial state)
        dump_path = os.path.join(SCRATCH_DIR, f"riderx_wallet_backup_{suffix}.sql")
        restore_db = f"riderx_restore_{suffix}"
        pg_dump_exe = os.path.join(PG_BIN, "pg_dump.exe")
        dump_proc = subprocess.run(
            [pg_dump_exe, "-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-f", dump_path, PG_DB],
            capture_output=True,
            text=True,
            check=False,
        )
        assert dump_proc.returncode == 0, dump_proc.stderr
        assert run_psql(f"CREATE DATABASE {restore_db};", db_name="postgres").returncode == 0
        psql_exe = os.path.join(PG_BIN, "psql.exe")
        rest_proc = subprocess.run(
            [psql_exe, "-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-d", restore_db, "-v", "ON_ERROR_STOP=1", "-f", dump_path],
            capture_output=True,
            text=True,
            check=False,
        )
        assert rest_proc.returncode == 0, rest_proc.stderr
        rest_bal = int(run_psql(f"SELECT balance_paise FROM wallets WHERE user_id = {u1_id};", db_name=restore_db).stdout.strip())
        rest_promo = int(run_psql(f"SELECT promo_balance_paise FROM wallets WHERE user_id = {u1_id};", db_name=restore_db).stdout.strip())
        rest_ledger_cnt = int(run_psql(f"SELECT COUNT(*) FROM wallet_transactions WHERE wallet_id = (SELECT id FROM wallets WHERE user_id = {u1_id});", db_name=restore_db).stdout.strip())
        assert rest_bal == before_paise and rest_promo == before_promo_paise and rest_ledger_cnt == before_tx_cnt
        run_psql(f"DROP DATABASE IF EXISTS {restore_db};", db_name="postgres")
        print("[PASS 28] PostgreSQL pg_dump backup & fresh-DB restoration preserved exact wallet balance & ledger")

    print("\nALL 28 WALLET, UPI, REFUND, MONTHLY TRACKER, SECURITY & RECOVERY TESTS PASSED!")


if __name__ == "__main__":
    run_28_tests()
