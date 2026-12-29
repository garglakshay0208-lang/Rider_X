"""
Razorpay Live-Mode Integration Test Suite (HTTP Upstream Verification + Webhooks)
Tests C++20 Crow backend running in genuine `RIDERX_PAYMENT_MODE=live` with
`RIDERX_WALLET_LIVE_APPROVED=true` against a local Razorpay REST API stub:
1. Confirms `live` mode metadata without exposing secret credentials.
2. Tests genuine order creation (`POST /v1/orders` + `/v1/payments/qr_codes`), `CREATED -> PENDING` transition.
3. Tests successful payment: valid HMAC signature + upstream `GET /v1/payments/{id}` status=`captured` -> `SUCCESSFUL`.
4. Rejects payment when upstream Razorpay status is only `authorized` (not `captured`) even with valid HMAC!
5. Rejects payment when upstream Razorpay amount mismatches stored `amount_paise` (`PAYMENT_MISMATCH`).
6. Tests failed payment (`outcome=failed` and `payment.failed` webhook) -> `FAILED`, zero credit.
7. Tests duplicate webhook delivery -> idempotent (`already_processed=True`), single wallet credit.
8. Tests invalid payment signature (`400`) & invalid webhook signature (`401`).
9. Tests incorrect webhook amount (`400 Webhook amount mismatch rejected`).
10. Confirms sandbox completion endpoint is strictly blocked (`403 SANDBOX_DISABLED`) in live mode.
11. Verifies live `/status` polling auto-settles captured payment from `GET /v1/orders/{id}/payments`.
12. Verifies preserved wallet ride payment, cancellation refund, and expense analytics.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx

BASE_CPP = os.environ.get("RIDERX_API_BASE", "http://127.0.0.1:8086")
KEY_ID = os.environ.get("RIDERX_RAZORPAY_KEY_ID", "rzp_test_mock_key_id_001")
KEY_SECRET = os.environ.get("RIDERX_RAZORPAY_KEY_SECRET", "mock_live_razorpay_secret_32chars")
WEBHOOK_SECRET = os.environ.get("RIDERX_RAZORPAY_WEBHOOK_SECRET", "mock_live_webhook_secret_32chars")
MOCK_RZP_PORT = int(os.environ.get("MOCK_RZP_PORT", "18099"))

MOCK_STATE = {
    "orders": {},      # order_id -> order dict
    "payments": {},    # payment_id -> payment dict
    "order_pays": {},  # order_id -> list[payment dict]
}


class MockRazorpayHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return

    def _authorized(self) -> bool:
        expected = base64.b64encode(f"{KEY_ID}:{KEY_SECRET}".encode()).decode()
        return self.headers.get("Authorization") == f"Basic {expected}"

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self) -> None:
        if not self._authorized():
            return self._send_json(401, {"error": {"description": "Authentication failed"}})
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode() or "{}")

        if self.path == "/v1/orders":
            oid = f"order_live_{uuid.uuid4().hex[:10]}"
            MOCK_STATE["orders"][oid] = {
                "id": oid,
                "entity": "order",
                "amount": body["amount"],
                "currency": body.get("currency", "INR"),
                "receipt": body.get("receipt", ""),
                "status": "created",
            }
            return self._send_json(200, MOCK_STATE["orders"][oid])

        if self.path == "/v1/payments/qr_codes":
            qrid = f"qr_{uuid.uuid4().hex[:10]}"
            return self._send_json(200, {
                "id": qrid,
                "entity": "qr_code",
                "type": "upi_qr",
                "image_url": f"http://127.0.0.1:{MOCK_RZP_PORT}/qr/{qrid}.png",
            })

        return self._send_json(404, {"error": "unknown endpoint"})

    def do_GET(self) -> None:
        if not self._authorized():
            return self._send_json(401, {"error": {"description": "Authentication failed"}})

        if self.path.startswith("/v1/payments/"):
            pid = self.path.split("/v1/payments/")[1].split("?")[0]
            p = MOCK_STATE["payments"].get(pid)
            if not p:
                return self._send_json(404, {"error": "payment not found"})
            return self._send_json(200, p)

        if self.path.startswith("/v1/orders/") and self.path.endswith("/payments"):
            oid = self.path.split("/v1/orders/")[1].split("/payments")[0]
            items = MOCK_STATE["order_pays"].get(oid, [])
            return self._send_json(200, {"entity": "collection", "count": len(items), "items": items})

        return self._send_json(404, {"error": "not found"})


def sign_payment(order_id: str, payment_id: str) -> str:
    return hmac.new(KEY_SECRET.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def sign_webhook(raw_body: bytes) -> str:
    return hmac.new(WEBHOOK_SECRET.encode(), raw_body, hashlib.sha256).hexdigest()


def run_live_mode_tests() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", MOCK_RZP_PORT), MockRazorpayHandler)
    thr = threading.Thread(target=server.serve_forever, daemon=True)
    thr.start()

    try:
        suffix = uuid.uuid4().hex[:8]
        email = f"live_rzp_{suffix}@riderx.test"
        with httpx.Client(base_url=BASE_CPP, timeout=20.0) as client:
            reg = client.post(
                "/api/auth/register",
                json={"full_name": "Live Mode User", "email": email, "phone": "9811224466", "password": "LiveUser!2026", "role": "passenger"},
            )
            assert reg.status_code == 201, reg.text
            hdr = {"Authorization": f"Bearer {reg.json()['token']}"}

            # 1. Verify live mode status & ensure secrets never leak
            w0 = client.get("/api/passenger/wallet", headers=hdr)
            assert w0.status_code == 200, w0.text
            w0j = w0.json()
            assert w0j["gateway"]["mode"] == "live"
            assert w0j["gateway"]["live_ready"] is True
            assert w0j["gateway"]["regulatory_approved"] is True
            assert w0j["gateway"]["checkout_key_id"] == KEY_ID
            assert KEY_SECRET not in w0.text and WEBHOOK_SECRET not in w0.text

            # 2. Sandbox completion endpoint MUST be blocked (403 SANDBOX_DISABLED) in live mode
            sbx_blk = client.post("/api/passenger/wallet/recharges/sandbox-complete", headers=hdr, json={"order_id": "order_x", "outcome": "paid"})
            assert sbx_blk.status_code == 403 and sbx_blk.json()["code"] == "SANDBOX_DISABLED"
            print("[PASS] Live mode exposes public key only (no secrets) & blocks sandbox-complete (403)")

            # 3. Create live UPI QR order with defer_open=True -> CREATED -> PENDING -> Authorized rejected -> Captured settled -> SUCCESSFUL
            ord_res = client.post(
                "/api/passenger/wallet/recharges",
                headers={**hdr, "Idempotency-Key": f"live-idem-{suffix}"},
                json={"amount": 500.0, "payment_channel": "upi_qr", "defer_open": True},
            )
            assert ord_res.status_code == 201, ord_res.text
            oj = ord_res.json()
            oid1 = oj["order_id"]
            assert oid1.startswith("order_live_")
            assert oj["payment_state"] == "CREATED"
            assert oj["upi_intent_uri"] == ""  # Never fake local QR!
            assert oj["qr_image_url"].startswith(f"http://127.0.0.1:{MOCK_RZP_PORT}/qr/")

            # Idempotent order replay returns same order_id
            ord_rep = client.post(
                "/api/passenger/wallet/recharges",
                headers={**hdr, "Idempotency-Key": f"live-idem-{suffix}"},
                json={"amount": 500.0, "payment_channel": "upi_qr", "defer_open": True},
            )
            assert ord_rep.status_code == 200 and ord_rep.json()["order_id"] == oid1

            pend = client.post(f"/api/passenger/wallet/recharges/{oid1}/pending", headers=hdr, json={})
            assert pend.status_code == 200 and pend.json()["payment_state"] == "PENDING"

            # Uncaptured (`authorized`) payment even with valid HMAC MUST NOT credit wallet
            pid_auth = f"pay_live_auth_{suffix}"
            MOCK_STATE["payments"][pid_auth] = {
                "id": pid_auth, "order_id": oid1, "amount": 50000, "currency": "INR", "status": "authorized"
            }
            v_auth = client.post(
                "/api/passenger/wallet/recharges/verify",
                headers=hdr,
                json={"order_id": oid1, "payment_id": pid_auth, "signature": sign_payment(oid1, pid_auth)},
            )
            assert v_auth.status_code == 409 and v_auth.json()["code"] == "PAYMENT_NOT_CAPTURED"
            assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 0

            # Invalid HMAC signature rejected (400) on fresh order
            ord_sig_res = client.post("/api/passenger/wallet/recharges", headers=hdr, json={"amount": 300.0, "payment_channel": "upi_intent"})
            oid_bad_sig = ord_sig_res.json()["order_id"]
            v_bad = client.post(
                "/api/passenger/wallet/recharges/verify",
                headers=hdr,
                json={"order_id": oid_bad_sig, "payment_id": "pay_bad_sig", "signature": "deadbeef"},
            )
            assert v_bad.status_code == 400 and v_bad.json()["code"] == "INVALID_PAYMENT_SIGNATURE" and v_bad.json()["payment_state"] == "FAILED"

            # Capture payment upstream -> verify succeeds -> balance becomes INR 500 (50000 paise)
            MOCK_STATE["payments"][pid_auth]["status"] = "captured"
            v_ok = client.post(
                "/api/passenger/wallet/recharges/verify",
                headers=hdr,
                json={"order_id": oid1, "payment_id": pid_auth, "signature": sign_payment(oid1, pid_auth)},
            )
            assert v_ok.status_code == 200 and v_ok.json()["payment_state"] == "SUCCESSFUL" and v_ok.json()["balance_paise"] == 50000
            print("[PASS] Live CREATED -> PENDING -> Captured verify -> SUCCESSFUL (INR 500 credited)")

            # 4. Upstream amount mismatch even with valid HMAC MUST reject (400 PAYMENT_MISMATCH)
            ord_mis = client.post("/api/passenger/wallet/recharges", headers=hdr, json={"amount": 700.0, "payment_channel": "upi_intent"}).json()["order_id"]
            pid_mis = f"pay_live_mis_{suffix}"
            MOCK_STATE["payments"][pid_mis] = {
                "id": pid_mis, "order_id": ord_mis, "amount": 1000, "currency": "INR", "status": "captured"
            }
            v_mis = client.post(
                "/api/passenger/wallet/recharges/verify",
                headers=hdr,
                json={"order_id": ord_mis, "payment_id": pid_mis, "signature": sign_payment(ord_mis, pid_mis)},
            )
            assert v_mis.status_code == 400 and v_mis.json()["code"] == "PAYMENT_MISMATCH" and v_mis.json()["payment_state"] == "FAILED"
            assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 50000
            print("[PASS] Live upstream amount mismatch rejected (400)")

            # 5. Live /status auto-reconciles from GET /v1/orders/{id}/payments
            ord_poll = client.post("/api/passenger/wallet/recharges", headers=hdr, json={"amount": 250.0, "payment_channel": "gpay"}).json()["order_id"]
            pid_poll = f"pay_live_poll_{suffix}"
            MOCK_STATE["order_pays"][ord_poll] = [
                {"id": pid_poll, "order_id": ord_poll, "amount": 25000, "currency": "INR", "status": "captured"}
            ]
            st_poll = client.get(f"/api/passenger/wallet/recharges/{ord_poll}/status", headers=hdr)
            assert st_poll.status_code == 200 and st_poll.json()["payment_state"] == "SUCCESSFUL" and st_poll.json()["balance_paise"] == 75000
            print("[PASS] Live status polling auto-reconciled captured payment (INR 750 total)")

            # 6. Duplicate webhook replay & invalid webhook signature & wrong webhook amount & payment.failed
            dup_wh = json.dumps({
                "event": "payment.captured",
                "payload": {"payment": {"entity": {"order_id": oid1, "id": pid_auth, "amount": 50000, "currency": "INR"}}},
            }).encode()
            assert client.post("/api/payments/razorpay/webhook", content=dup_wh, headers={"X-Razorpay-Signature": "wrong"}).status_code == 401
            wh_rep = client.post("/api/payments/razorpay/webhook", content=dup_wh, headers={"X-Razorpay-Signature": sign_webhook(dup_wh)})
            assert wh_rep.status_code == 200 and wh_rep.json()["already_processed"] is True
            assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 75000

            ord_wh = client.post("/api/passenger/wallet/recharges", headers=hdr, json={"amount": 400.0, "payment_channel": "phonepe"}).json()["order_id"]
            wrong_amt_wh = json.dumps({
                "event": "payment.captured",
                "payload": {"payment": {"entity": {"order_id": ord_wh, "id": "pay_wamt", "amount": 99999, "currency": "INR"}}},
            }).encode()
            assert client.post("/api/payments/razorpay/webhook", content=wrong_amt_wh, headers={"X-Razorpay-Signature": sign_webhook(wrong_amt_wh)}).status_code == 400

            fail_wh = json.dumps({
                "event": "payment.failed",
                "payload": {"payment": {"entity": {"order_id": ord_wh, "id": "pay_wfail", "amount": 40000, "currency": "INR", "error_description": "Bank declined UPI"}}},
            }).encode()
            wh_f = client.post("/api/payments/razorpay/webhook", content=fail_wh, headers={"X-Razorpay-Signature": sign_webhook(fail_wh)})
            assert wh_f.status_code == 200 and wh_f.json()["payment_state"] == "FAILED"
            assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 75000
            print("[PASS] Duplicate webhook, bad webhook sig, wrong webhook amount & payment.failed handled accurately")

            # 7. Verify existing ride booking + wallet checkout + cancellation refund + expense analytics preserved!
            ra = client.post(
                "/api/routes/analyze",
                headers=hdr,
                json={"pickup_lat": 28.6139, "pickup_lng": 77.2090, "drop_lat": 28.5562, "drop_lng": 77.1000, "vehicle_category_id": 5, "departure_hour": 10},
            ).json()
            ai_r = next(r for r in ra["route_analysis"]["routes"] if r["is_ai_recommended"])
            drv = ra["ranked_drivers"][0]
            bk = client.post(
                "/api/rides",
                headers=hdr,
                json={
                    "vehicle_category_id": 5, "pickup_name": "CP", "pickup_lat": 28.6139, "pickup_lng": 77.2090,
                    "drop_name": "IGI T3", "drop_lat": 28.5562, "drop_lng": 77.1000,
                    "selected_route_name": ai_r["name"], "route_type": ai_r["route_type"], "route_polyline": ai_r["polyline"],
                    "distance_km": ai_r["distance_km"], "estimated_duration_min": ai_r["estimated_duration_min"],
                    "congestion_index": ai_r["congestion_index"], "traffic_level": ai_r["traffic_level"],
                    "driver_id": drv["id"], "payment_timing": "post_ride", "payment_method": "wallet",
                },
            )
            assert bk.status_code == 201, bk.text
            rid = bk.json()["ride"]["id"]
            fare_p = round(bk.json()["ride"]["final_fare"] * 100)
            p_ride = client.post(f"/api/rides/{rid}/pay", headers=hdr, json={"method": "wallet", "payment_timing": "post_ride"})
            assert p_ride.status_code == 200 and p_ride.json()["wallet_balance_after_paise"] == 75000 - fare_p
            can = client.post(f"/api/rides/{rid}/cancel", headers=hdr, json={"reason": "Verify refund preserved"})
            assert can.status_code == 200 and can.json()["ride"]["payment_status"] == "refunded"
            assert client.get("/api/passenger/wallet", headers=hdr).json()["balance_paise"] == 75000
            assert client.get("/api/analytics/expenses", headers=hdr).status_code == 200
            print("[PASS] Existing wallet ride checkout, cancellation refund & expense analytics preserved!")

        print("\nALL RAZORPAY LIVE-MODE & SECURITY VERIFICATION TESTS PASSED!")
    finally:
        server.shutdown()


if __name__ == "__main__":
    run_live_mode_tests()
