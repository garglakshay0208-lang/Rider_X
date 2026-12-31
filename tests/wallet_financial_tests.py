"""
Comprehensive Financial, Gateway, Refund & Concurrency Test Suite for Rider X Wallet.
Exercises live C++20 Crow backend <-> PostgreSQL 18 <-> Python FastAPI ML Service.
"""

from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import hmac
import json
import os
import struct
import time
import uuid

import httpx

BASE_CPP = os.environ.get("RIDERX_API_BASE", "http://127.0.0.1:8085")
PG_DSN = os.environ.get(
    "RIDERX_PG_DSN",
    "host=127.0.0.1 port=5432 dbname=riderx_hunt user=postgres connect_timeout=5",
)
WEBHOOK_SECRET = os.environ.get(
    "RIDERX_RAZORPAY_WEBHOOK_SECRET",
    os.environ.get("RIDERX_PAYMENT_WEBHOOK_SECRET", "dev_sandbox_webhook_secret_32bytes"),
)
KEY_SECRET = os.environ.get("RIDERX_RAZORPAY_KEY_SECRET", WEBHOOK_SECRET)
BOOTSTRAP_SECRET = os.environ.get("RIDERX_ADMIN_BOOTSTRAP_SECRET", "dev_admin_bootstrap_secret_2026")


def sign_rzp_payment(secret: str, order_id: str, payment_id: str) -> str:
    return hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def sign_rzp_webhook(secret: str, raw_body: bytes) -> str:
    return hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()


def compute_totp(secret_b32: str, step_offset: int = 0) -> str:
    padded = secret_b32 + "=" * ((8 - len(secret_b32) % 8) % 8)
    key = base64.b32decode(padded.upper())
    step = int(time.time() // 30) + step_offset
    msg = struct.pack(">Q", step)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1000000
    return f"{code_int:06d}"


def run_wallet_suite() -> None:
    suffix = uuid.uuid4().hex[:8]
    p_email = f"wallet_user_{suffix}@riderx.test"
    p_pw = "WalletPass!2026"

    with httpx.Client(base_url=BASE_CPP, timeout=20.0) as client:
        # 1. Register passenger
        reg = client.post(
            "/api/auth/register",
            json={
                "full_name": "Wallet Test Passenger",
                "email": p_email,
                "phone": "9811223344",
                "password": p_pw,
                "role": "passenger",
            },
        )
        assert reg.status_code == 201, reg.text
        tok = reg.json()["token"]
        rtok = reg.json()["refresh_token"]
        uid = reg.json()["user"]["id"]
        assert reg.json()["user"]["wallet_balance"] == 0, f"Expected initial balance 0, got {reg.json()['user']}"
        hdr = {"Authorization": f"Bearer {tok}"}

        me0 = client.get("/api/auth/me", headers=hdr)
        assert me0.status_code == 200 and me0.json()["user"]["wallet_balance"] == 0, me0.text

        # 2. Legacy direct unverified topup endpoint MUST be rejected (403)
        legacy = client.post("/api/passenger/wallet/topup", headers=hdr, json={"amount": 5000})
        assert legacy.status_code == 403, legacy.text
        assert legacy.json()["code"] == "GATEWAY_VERIFICATION_REQUIRED"

        # 3. Initial wallet state: INR 0 cash balance, empty ledger
        w0 = client.get("/api/passenger/wallet", headers=hdr)
        assert w0.status_code == 200, w0.text
        assert w0.json()["balance"] == 0
        assert w0.json()["balance_paise"] == 0
        assert w0.json()["transactions"] == []
        assert w0.json()["gateway"]["configured"] is True

        # 4. Book a ride using Wallet pre-ride with 0 balance -> MUST fail (400 insufficient balance)
        ra = client.post(
            "/api/routes/analyze",
            headers=hdr,
            json={
                "pickup_lat": 28.6139,
                "pickup_lng": 77.2090,
                "drop_lat": 28.5562,
                "drop_lng": 77.1000,
                "vehicle_category_id": 6,
                "departure_hour": 10,
                "pickup_name": "Connaught Place",
                "drop_name": "IGI Airport T3",
            },
        )
        assert ra.status_code == 200, ra.text
        routes = ra.json()["route_analysis"]["routes"]
        ai_route = next(r for r in routes if r["is_ai_recommended"])
        drivers = ra.json()["ranked_drivers"]
        assert len(drivers) >= 1, "Need at least 1 active driver for wallet tests"

        insuff_book = client.post(
            "/api/rides",
            headers=hdr,
            json={
                "vehicle_category_id": 6,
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
                "driver_id": drivers[0]["id"],
                "payment_timing": "pre_ride",
                "payment_method": "wallet",
            },
        )
        assert insuff_book.status_code == 400, f"Expected insufficient wallet rejection, got {insuff_book.text}"

        # 5. Create Recharge Order #1 (INR 1000) -> Attempt invalid signature -> Confirm balance NOT credited
        rec1 = client.post(
            "/api/passenger/wallet/recharges",
            headers={**hdr, "Idempotency-Key": f"idem-rec1-{suffix}"},
            json={"amount": 1000.0},
        )
        assert rec1.status_code == 201, rec1.text
        ord1 = rec1.json()["order_id"]
        assert rec1.json()["amount_paise"] == 100000

        # Idempotent order creation replay returns same order_id
        rec1_dup = client.post(
            "/api/passenger/wallet/recharges",
            headers={**hdr, "Idempotency-Key": f"idem-rec1-{suffix}"},
            json={"amount": 1000.0},
        )
        assert rec1_dup.status_code == 200 and rec1_dup.json()["order_id"] == ord1

        bad_verify = client.post(
            "/api/passenger/wallet/recharges/verify",
            headers=hdr,
            json={"order_id": ord1, "payment_id": "pay_fake", "signature": "0000invalid"},
        )
        assert bad_verify.status_code == 400, bad_verify.text
        assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 0

        # 6. Create Recharge Order #2 (INR 1500) -> Verify via signed Razorpay HMAC-SHA256 -> Duplicate replay safe!
        rec2 = client.post(
            "/api/passenger/wallet/recharges",
            headers={**hdr, "Idempotency-Key": f"idem-rec2-{suffix}"},
            json={"amount": 1500.0},
        )
        assert rec2.status_code == 201, rec2.text
        ord2 = rec2.json()["order_id"]
        pay2 = f"pay_rzp_{suffix}_2"
        sig2 = sign_rzp_payment(KEY_SECRET, ord2, pay2)

        v2 = client.post(
            "/api/passenger/wallet/recharges/verify",
            headers=hdr,
            json={"order_id": ord2, "payment_id": pay2, "signature": sig2},
        )
        assert v2.status_code == 200, v2.text
        assert v2.json()["balance_paise"] == 150000

        # Duplicate webhook callback on already-settled order -> MUST NOT double credit!
        wh_body = json.dumps({
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"order_id": ord2, "id": pay2, "amount": 150000, "currency": "INR"}}},
        }).encode()
        wh_sig = sign_rzp_webhook(WEBHOOK_SECRET, wh_body)
        wh_replay = client.post(
            "/api/payments/razorpay/webhook",
            content=wh_body,
            headers={"X-Razorpay-Signature": wh_sig, "Content-Type": "application/json"},
        )
        assert wh_replay.status_code == 200, wh_replay.text
        assert wh_replay.json()["already_processed"] is True
        assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 150000

        # 7. Create Recharge Order #3 (INR 500) -> Settle via Razorpay webhook directly -> Check INR 2000 total
        rec3 = client.post("/api/passenger/wallet/recharges", headers=hdr, json={"amount": 500.0})
        assert rec3.status_code == 201
        ord3 = rec3.json()["order_id"]
        wh3_body = json.dumps({
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"order_id": ord3, "id": f"pay_wh_{suffix}", "amount": 50000, "currency": "INR"}}},
        }).encode()
        wh3 = client.post(
            "/api/payments/razorpay/webhook",
            content=wh3_body,
            headers={"X-Razorpay-Signature": sign_rzp_webhook(WEBHOOK_SECRET, wh3_body), "Content-Type": "application/json"},
        )
        assert wh3.status_code == 200, wh3.text
        assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 200000

        # 8. Ride Booking (post_ride) -> Pay with Wallet + Idempotency -> Cancel -> Full Refund -> Verify Balance Restored
        ride_res = client.post(
            "/api/rides",
            headers=hdr,
            json={
                "vehicle_category_id": 6,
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
                "driver_id": drivers[0]["id"],
                "payment_timing": "post_ride",
                "payment_method": "wallet",
            },
        )
        assert ride_res.status_code == 201, ride_res.text
        ride = ride_res.json()["ride"]
        rid = ride["id"]
        fare_paise = round(ride["final_fare"] * 100)

        idem_pay = f"pay-idem-{suffix}"
        pay_ok = client.post(
            f"/api/rides/{rid}/pay",
            headers={**hdr, "Idempotency-Key": idem_pay},
            json={"method": "wallet", "payment_timing": "pre_ride"},
        )
        assert pay_ok.status_code == 200, pay_ok.text
        assert pay_ok.json()["wallet_balance_after_paise"] == 200000 - fare_paise

        # Duplicate payment with same idempotency key -> returns same transaction_ref, NO duplicate deduction
        pay_dup = client.post(
            f"/api/rides/{rid}/pay",
            headers={**hdr, "Idempotency-Key": idem_pay},
            json={"method": "wallet", "payment_timing": "pre_ride"},
        )
        assert pay_dup.status_code == 200
        assert pay_dup.json()["transaction_ref"] == pay_ok.json()["transaction_ref"]
        assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 200000 - fare_paise

        # Cancel ride before dispatch acceptance -> 100% refund policy applied cleanly!
        can = client.post(f"/api/rides/{rid}/cancel", headers=hdr, json={"reason": "Plan changed"})
        assert can.status_code == 200, can.text
        assert can.json()["ride"]["payment_status"] == "refunded"
        assert can.json()["refund_policy"]["policy_code"] == "FULL_REFUND_PRE_DISPATCH"
        assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 200000

        # 9. Test UPI ID validation, UPI intent URI, status polling & sandbox-complete
        bad_upi = client.post(
            "/api/passenger/wallet/recharges",
            headers=hdr,
            json={"amount": 250.0, "payment_channel": "upi_id", "upi_id": "invalid-vpa"},
        )
        assert bad_upi.status_code == 400 and bad_upi.json()["code"] == "INVALID_UPI_ID", bad_upi.text

        sbx_order = client.post(
            "/api/passenger/wallet/recharges",
            headers=hdr,
            json={"amount": 250.0, "payment_channel": "upi_id", "upi_id": "walletuser@okicici"},
        )
        assert sbx_order.status_code == 201, sbx_order.text
        sbx_json = sbx_order.json()
        assert sbx_json["upi_id"] == "walletuser@okicici"
        assert sbx_json["upi_intent_uri"].startswith("upi://pay?pa=")
        sbx_oid = sbx_json["order_id"]

        st_check = client.get(f"/api/passenger/wallet/recharges/{sbx_oid}/status", headers=hdr)
        assert st_check.status_code == 200 and st_check.json()["status"] == "pending"

        sbx_cancel = client.post(
            "/api/passenger/wallet/recharges/sandbox-complete",
            headers=hdr,
            json={"order_id": sbx_oid, "outcome": "cancelled"},
        )
        assert sbx_cancel.status_code == 200 and sbx_cancel.json()["status"] == "cancelled"
        assert sbx_cancel.json()["balance_paise"] == 200000

        # Concurrency test: 4 parallel wallet recharges (INR 100 each) -> Zero drift!
        def do_recharge(idx: int) -> None:
            r = client.post(
                "/api/passenger/wallet/recharges",
                headers={**hdr, "Idempotency-Key": f"conc-{suffix}-{idx}"},
                json={"amount": 100.0},
            )
            assert r.status_code == 201, r.text
            oid = r.json()["order_id"]
            pid = f"pay_conc_{suffix}_{idx}"
            s = sign_rzp_payment(KEY_SECRET, oid, pid)
            v = client.post(
                "/api/passenger/wallet/recharges/verify",
                headers=hdr,
                json={"order_id": oid, "payment_id": pid, "signature": s},
            )
            assert v.status_code == 200, v.text

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            futs = [pool.submit(do_recharge, i) for i in range(4)]
            for f in futs:
                f.result()

        # After 4 x INR 100 recharges -> exact INR 2,400 (240000 paise)
        w_after_conc = client.get("/api/passenger/wallet", headers=hdr).json()
        assert w_after_conc["balance_paise"] == 240000, f"Concurrent race drift: {w_after_conc}"

        # 9b. Logout + Re-Login persistence: balance before logout (INR 2,400) MUST remain exact after signing back in!
        lo = client.post("/api/auth/logout", json={"refresh_token": rtok})
        assert lo.status_code == 200, lo.text
        relogin = client.post("/api/auth/login", json={"identifier": p_email, "password": p_pw})
        assert relogin.status_code == 200, relogin.text
        assert abs(relogin.json()["user"]["wallet_balance"] - 2400.0) < 0.001, relogin.json()["user"]
        tok = relogin.json()["token"]
        hdr = {"Authorization": f"Bearer {tok}"}
        me_re = client.get("/api/auth/me", headers=hdr)
        assert me_re.status_code == 200 and abs(me_re.json()["user"]["wallet_balance"] - 2400.0) < 0.001, me_re.text
        assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 240000

        # 10. Check Transaction History filters (`recharge`, `ride_payment`, `refund`, `failed`)
        tx_failed = client.get("/api/passenger/wallet?status=failed", headers=hdr).json()["transactions"]
        assert len(tx_failed) >= 1 and all(t["status"] == "failed" for t in tx_failed)

        tx_refund = client.get("/api/passenger/wallet?type=refund", headers=hdr).json()["transactions"]
        assert len(tx_refund) == 1 and tx_refund[0]["category"] == "refund"

        tx_ride = client.get("/api/passenger/wallet?type=ride_payment", headers=hdr).json()["transactions"]
        assert len(tx_ride) == 1 and tx_ride[0]["category"] == "ride_payment"

        # 11. Admin Reconciliation, Audited Promo Credit (20% cap), & Duplicate Admin Refund Prevention
        admin_tok = None
        boot_email = f"wallet_sa_{suffix}@riderx.test"
        boot = client.post(
            "/api/admin/bootstrap",
            headers={"X-Bootstrap-Secret": BOOTSTRAP_SECRET},
            json={
                "full_name": "Wallet Super Admin",
                "email": boot_email,
                "phone": "9800000099",
                "password": "SuperStrongPassword!2026",
            },
        )
        if boot.status_code == 201:
            sa_ch = boot.json()["mfa_challenge_token"]
            enroll = client.post("/api/admin/mfa/enroll", json={"mfa_challenge_token": sa_ch})
            assert enroll.status_code == 200, enroll.text
            totp_code = compute_totp(enroll.json()["secret_base32"])
            ve = client.post(
                "/api/admin/mfa/verify-enrollment",
                json={"mfa_challenge_token": sa_ch, "code": totp_code},
            )
            assert ve.status_code == 200, ve.text
            admin_tok = ve.json()["token"]

        if admin_tok:
            ahdr = {"Authorization": f"Bearer {admin_tok}"}
            rec_rpt = client.get("/api/admin/wallet/reconcile", headers=ahdr)
            assert rec_rpt.status_code == 200, rec_rpt.text
            assert rec_rpt.json()["discrepancy_count"] == 0, rec_rpt.json()

            # Duplicate admin refund on already-refunded booking must fail 409!
            dup_ref = client.post(
                f"/api/admin/refunds/{rid}",
                headers=ahdr,
                json={"reason": "Attempt second refund on cancelled ride"},
            )
            assert dup_ref.status_code == 409, dup_ref.text
            assert dup_ref.json()["code"] == "DUPLICATE_REFUND_PREVENTED"

            # Audited Promo credit -> INR 200 promo valid 30 days -> pay next ride -> max 20% offset verified!
            promo_adj = client.post(
                "/api/admin/wallet/adjust",
                headers=ahdr,
                json={
                    "user_id": uid,
                    "bucket": "promo",
                    "direction": "credit",
                    "amount": 200.0,
                    "promo_valid_days": 30,
                    "reason": "Welcome wallet upgrade cashback promo",
                },
            )
            assert promo_adj.status_code == 200, promo_adj.text
            assert promo_adj.json()["promo_balance_paise"] == 20000

            ride2 = client.post(
                "/api/rides",
                headers=hdr,
                json={
                    "vehicle_category_id": 6,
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
                    "driver_id": drivers[-1]["id"],
                    "payment_timing": "pre_ride",
                    "payment_method": "wallet",
                },
            )
            assert ride2.status_code == 201, ride2.text
            fare2_paise = round(ride2.json()["ride"]["final_fare"] * 100)
            expected_promo_used = min(20000, (fare2_paise * 20) // 100)
            expected_cash_used = fare2_paise - expected_promo_used

            w_final = client.get("/api/passenger/wallet", headers=hdr).json()
            assert w_final["balance_paise"] == 240000 - expected_cash_used, w_final
            assert w_final["promo_balance_paise"] == 20000 - expected_promo_used, w_final

            rec_final = client.get("/api/admin/wallet/reconcile", headers=ahdr).json()
            assert rec_final["discrepancy_count"] == 0, rec_final

            # Release fleet driver cleanly by cancelling ride2 and checking post-refund reconciliation
            rel = client.post(
                f"/api/rides/{ride2.json()['ride']['id']}/cancel",
                headers=hdr,
                json={"reason": "Release fleet driver after test"},
            )
            assert rel.status_code == 200, rel.text
            rec_rel = client.get("/api/admin/wallet/reconcile", headers=ahdr).json()
            assert rec_rel["discrepancy_count"] == 0, rec_rel

            print("Admin Reconciliation, Duplicate Refund Prevention & 20% Promo Split Verified!")

    print("ALL WALLET FINANCIAL, GATEWAY, REFUND & CONCURRENCY TESTS PASSED!")


if __name__ == "__main__":
    run_wallet_suite()
