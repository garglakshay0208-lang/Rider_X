"""
End-to-End Integration Test Suite for Rider X 2.0
Tests live C++20 Crow backend <-> PostgreSQL 18 <-> Python FastAPI ML Service.
Run when Postgres, ai-service (:8011), and riderx_server (:8085) are active.
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import hmac
import os
import uuid

import httpx

BASE_CPP = os.environ.get("RIDERX_API_BASE", "http://127.0.0.1:8085")


def run_integration_suite() -> None:
    suffix = uuid.uuid4().hex[:8]
    p1_email = f"passenger1_{suffix}@riderx.test"
    p2_email = f"passenger2_{suffix}@riderx.test"

    with httpx.Client(base_url=BASE_CPP, timeout=15.0) as client:
        # 1. Health & Security Checks
        h = client.get("/api/health")
        assert h.status_code == 200, h.text
        hj = h.json()
        assert hj["database_connected"] is True, hj
        assert hj["ai_service_connected"] is True, hj

        # 2. Register & Login + Refresh Token
        reg1 = client.post(
            "/api/auth/register",
            json={
                "full_name": "Integration Passenger One",
                "email": p1_email,
                "phone": "9811100001",
                "password": "StrongPass!2026",
                "role": "passenger",
            },
        )
        assert reg1.status_code == 201, reg1.text
        d1 = reg1.json()
        tok1 = d1["token"]
        rtok1 = d1["refresh_token"]
        assert tok1 and rtok1

        me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok1}"})
        assert me.status_code == 200
        assert me.json()["user"]["email"] == p1_email

        ref = client.post("/api/auth/refresh", json={"refresh_token": rtok1})
        assert ref.status_code == 200, ref.text
        tok1 = ref.json()["token"]
        rtok1 = ref.json()["refresh_token"]

        # 3. Route Analysis (C++ -> Python FastAPI)
        ra = client.post(
            "/api/routes/analyze",
            headers={"Authorization": f"Bearer {tok1}"},
            json={
                "pickup_lat": 28.6139,
                "pickup_lng": 77.2090,
                "drop_lat": 28.5562,
                "drop_lng": 77.1000,
                "vehicle_category_id": 6,
                "departure_hour": 9,
                "pickup_name": "Connaught Place",
                "drop_name": "IGI Airport T3",
            },
        )
        assert ra.status_code == 200, ra.text
        routes = ra.json()["route_analysis"]["routes"]
        assert len(routes) == 4
        ai_route = next(r for r in routes if r["is_ai_recommended"])
        ranked_drivers = ra.json()["ranked_drivers"]
        assert len(ranked_drivers) >= 1

        # 4. Concurrent Booking Atomicity (FOR UPDATE SKIP LOCKED)
        reg2 = client.post(
            "/api/auth/register",
            json={
                "full_name": "Integration Passenger Two",
                "email": p2_email,
                "phone": "9811100001",  # Same phone, different email allowed!
                "password": "StrongPass!2026",
                "role": "passenger",
            },
        )
        assert reg2.status_code == 201, reg2.text
        tok2 = reg2.json()["token"]

        def book_for(tok: str) -> dict:
            res = client.post(
                "/api/rides",
                headers={"Authorization": f"Bearer {tok}"},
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
                    "driver_id": ranked_drivers[0]["id"],
                    "payment_timing": "post_ride",
                    "payment_method": "upi",
                    "upi_id": "tester@okicici",
                },
            )
            assert res.status_code == 201, res.text
            return res.json()["ride"]

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(book_for, tok1)
            f2 = pool.submit(book_for, tok2)
            ride1 = f1.result()
            ride2 = f2.result()

        # Both cannot own the exact same driver concurrently!
        if ride1["driver_id"] is not None and ride2["driver_id"] is not None:
            assert ride1["driver_id"] != ride2["driver_id"], "Concurrency lock failed: double-assigned driver!"

        # 5. OTP Verification Security (passenger gets OTP, unauthorized user cannot read ride, wrong OTP fails, admin/driver verifies)
        assert len(ride1["otp_code"]) == 4
        assert ride1["status"] == "DRIVER_ASSIGNED"

        # Unauthorized passenger 2 cannot read ride 1
        unauth_read = client.get(f"/api/rides/{ride1['id']}", headers={"Authorization": f"Bearer {tok2}"})
        assert unauth_read.status_code == 403, unauth_read.text

        # Assigned Driver login to verify OTP and complete ride (no hardcoded admin accounts!)
        drv_email = "manish@riderx.ai" if "Manish" in (ride1.get("driver_name") or "") else "suresh@riderx.ai"
        drv_res = client.post("/api/auth/login", json={"email": drv_email, "password": os.environ.get("RIDERX_DEMO_DRIVER_PASS", "driver123")})
        assert drv_res.status_code == 200, drv_res.text
        adm_tok = drv_res.json()["token"]

        wrong_otp = "0000" if ride1["otp_code"] != "0000" else "9999"
        bad_v = client.post(
            f"/api/rides/{ride1['id']}/verify-otp",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"otp": wrong_otp},
        )
        assert bad_v.status_code == 400, bad_v.text

        good_v = client.post(
            f"/api/rides/{ride1['id']}/verify-otp",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"otp": ride1["otp_code"]},
        )
        assert good_v.status_code == 200, good_v.text
        assert good_v.json()["ride"]["status"] == "RIDE_STARTED"

        # Complete Ride
        comp = client.post(
            f"/api/rides/{ride1['id']}/complete",
            headers={"Authorization": f"Bearer {adm_tok}"},
        )
        assert comp.status_code == 200, comp.text
        assert comp.json()["ride"]["status"] == "RIDE_COMPLETED"

        # Idempotent Payment
        idem = f"idem-{uuid.uuid4().hex}"
        pay1 = client.post(
            f"/api/rides/{ride1['id']}/pay",
            headers={"Authorization": f"Bearer {tok1}", "Idempotency-Key": idem},
            json={"method": "cash", "payment_timing": "post_ride"},
        )
        assert pay1.status_code == 200, pay1.text
        pay2 = client.post(
            f"/api/rides/{ride1['id']}/pay",
            headers={"Authorization": f"Bearer {tok1}", "Idempotency-Key": idem},
            json={"method": "cash", "payment_timing": "post_ride"},
        )
        assert pay2.status_code == 200
        assert pay1.json()["transaction_ref"] == pay2.json()["transaction_ref"]
        assert pay1.json()["ride"]["status"] == "PAYMENT_COMPLETED"

        # 6. Wallet Gateway Order -> HMAC Verify -> Wallet Payment -> Cancel -> Refund Verification
        rec = client.post(
            "/api/passenger/wallet/recharges",
            headers={"Authorization": f"Bearer {tok2}", "Idempotency-Key": f"e2e-rec-{suffix}"},
            json={"amount": 2500.0},
        )
        assert rec.status_code == 201, rec.text
        order_id = rec.json()["order_id"]
        pay_id = f"pay_e2e_{suffix}"
        rzp_secret = os.environ.get("RIDERX_RAZORPAY_KEY_SECRET", os.environ.get("RIDERX_PAYMENT_WEBHOOK_SECRET", "dev_sandbox_webhook_secret_32bytes"))
        sig = hmac.new(rzp_secret.encode(), f"{order_id}|{pay_id}".encode(), hashlib.sha256).hexdigest()
        topup = client.post(
            "/api/passenger/wallet/recharges/verify",
            headers={"Authorization": f"Bearer {tok2}"},
            json={"order_id": order_id, "payment_id": pay_id, "signature": sig},
        )
        assert topup.status_code == 200, topup.text
        bal_before = topup.json()["balance"]

        wpay = client.post(
            f"/api/rides/{ride2['id']}/pay",
            headers={"Authorization": f"Bearer {tok2}"},
            json={"method": "wallet", "payment_timing": "pre_ride"},
        )
        assert wpay.status_code == 200, wpay.text
        cancel2 = client.post(
            f"/api/rides/{ride2['id']}/cancel",
            headers={"Authorization": f"Bearer {tok2}"},
            json={"reason": "E2E refund check"},
        )
        assert cancel2.status_code == 200, cancel2.text
        assert cancel2.json()["ride"]["payment_status"] == "refunded"
        wcheck = client.get("/api/passenger/wallet", headers={"Authorization": f"Bearer {tok2}"})
        assert abs(wcheck.json()["balance"] - bal_before) < 0.01

        # 7. Non-Enumerating Forgot Password + Refresh Token Rotation + Logout Revocation
        fp = client.post("/api/auth/forgot-password", json={"email": p1_email})
        if fp.status_code == 503:
            assert fp.json().get("code") == "EMAIL_PROVIDER_UNCONFIGURED", fp.text
        else:
            assert fp.status_code == 200 and "verification_code_preview" not in fp.text, fp.text
        ref = client.post("/api/auth/refresh", json={"refresh_token": rtok1})
        assert ref.status_code == 200 and ref.json()["refresh_token"] != rtok1, ref.text
        # Old rotated refresh token cannot be reused
        assert client.post("/api/auth/refresh", json={"refresh_token": rtok1}).status_code == 401
        lo = client.post("/api/auth/logout", json={"refresh_token": ref.json()["refresh_token"]})
        assert lo.status_code == 200
        assert client.post("/api/auth/refresh", json={"refresh_token": ref.json()["refresh_token"]}).status_code == 401

    print("ALL 7 LIVE E2E INTEGRATION CHECKS PASSED (C++20 <-> PostgreSQL 18 <-> FastAPI)")


if __name__ == "__main__":
    run_integration_suite()
