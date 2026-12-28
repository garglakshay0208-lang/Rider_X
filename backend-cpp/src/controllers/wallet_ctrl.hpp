#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

#include "../http_client.hpp"
#include "../middleware/admin_auth.hpp"
#include "../middleware/http_middleware.hpp"
#include "../repositories/booking_repo.hpp"
#include "../security/crypto.hpp"
#include "../services/wallet_ledger.hpp"
#include "../services/wallet_service.hpp"
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"
#include "upi_wallet_routes.hpp"

namespace riderx::controllers {

template <typename App>
void register_wallet_routes(App& app, riderx::middleware::AppContext& ctx) {
    // 1. WALLET DASHBOARD, METRICS & FILTERED TRANSACTION HISTORY
    CROW_ROUTE(app, "/api/passenger/wallet").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            const char* q_type = req.url_params.get("type");
            const char* q_status = req.url_params.get("status");
            const char* q_limit = req.url_params.get("limit");
            std::string filter_type = q_type ? riderx::validators::to_lower(q_type) : "all";
            std::string filter_status = q_status ? riderx::validators::to_lower(q_status) : "all";
            int limit = q_limit ? std::clamp(std::atoi(q_limit), 1, 200) : 60;

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto lw = riderx::services::lock_and_sync_wallet(tx, claims->user_id);

            auto agg = tx.exec(
                "SELECT "
                "COALESCE(SUM(amount_paise) FILTER (WHERE status='completed' AND category IN ('recharge','credit','admin_adjustment') AND tx_type IN ('topup','credit')), 0) AS total_added_paise, "
                "COALESCE(SUM(amount_paise) FILTER (WHERE status='completed' AND category='ride_payment' AND balance_bucket='cash'), 0) AS total_spent_paise, "
                "COALESCE(SUM(amount_paise) FILTER (WHERE status='completed' AND category='refund'), 0) AS total_refunded_paise, "
                "(SELECT COUNT(*) FROM wallet_recharges WHERE user_id = $2 AND status IN ('created','pending')) AS pending_recharges "
                "FROM wallet_transactions WHERE wallet_id = $1",
                pqxx::params{lw.wallet_id, claims->user_id}
            );

            std::string where_clause = "WHERE wt.wallet_id = $1";
            if (filter_type == "credit") {
                where_clause += " AND wt.tx_type IN ('credit','topup','refund')";
            } else if (filter_type == "debit") {
                where_clause += " AND wt.tx_type = 'debit'";
            } else if (filter_type == "recharge" || filter_type == "topup") {
                where_clause += " AND (wt.category = 'recharge' OR wt.tx_type = 'topup')";
            } else if (filter_type == "ride_payment") {
                where_clause += " AND wt.category = 'ride_payment'";
            } else if (filter_type == "refund") {
                where_clause += " AND (wt.category = 'refund' OR wt.tx_type = 'refund')";
            } else if (filter_type == "promo_credit") {
                where_clause += " AND wt.balance_bucket = 'promo'";
            }

            if (filter_status == "pending" || filter_status == "completed" || filter_status == "failed" || filter_status == "cancelled") {
                where_clause += " AND wt.status = '" + filter_status + "'";
            }

            auto txs = tx.exec(
                "SELECT wt.id, wt.booking_id, wt.payment_id, wt.recharge_id, wt.refund_id, "
                "wt.tx_type, wt.category, wt.balance_bucket, wt.status, "
                "wt.amount_paise, wt.balance_after_paise, wt.description, wt.gateway_ref, wt.metadata_json, wt.created_at, "
                "COALESCE(b.booking_code, '') AS booking_code "
                "FROM wallet_transactions wt LEFT JOIN bookings b ON b.id = wt.booking_id " +
                where_clause + " ORDER BY wt.created_at DESC, wt.id DESC LIMIT $2",
                pqxx::params{lw.wallet_id, limit}
            );

            nlohmann::json arr = nlohmann::json::array();
            for (const auto& t : txs) {
                int64_t amt_p = t["amount_paise"].as<int64_t>();
                int64_t bal_p = t["balance_after_paise"].as<int64_t>();
                arr.push_back({
                    {"id", t["id"].as<int>()},
                    {"booking_id", t["booking_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["booking_id"].as<int>())},
                    {"booking_code", t["booking_code"].as<std::string>()},
                    {"payment_id", t["payment_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["payment_id"].as<int>())},
                    {"recharge_id", t["recharge_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["recharge_id"].as<int>())},
                    {"refund_id", t["refund_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["refund_id"].as<int>())},
                    {"tx_type", t["tx_type"].as<std::string>()},
                    {"category", t["category"].as<std::string>()},
                    {"balance_bucket", t["balance_bucket"].as<std::string>()},
                    {"status", t["status"].as<std::string>()},
                    {"amount", riderx::services::paise_to_inr(amt_p)},
                    {"amount_paise", amt_p},
                    {"balance_after", riderx::services::paise_to_inr(bal_p)},
                    {"balance_after_paise", bal_p},
                    {"description", t["description"].as<std::string>()},
                    {"gateway_ref", t["gateway_ref"].as<std::string>()},
                    {"metadata", nlohmann::json::parse(t["metadata_json"].as<std::string>(), nullptr, false)},
                    {"created_at", t["created_at"].as<std::string>()}
                });
            }

            std::string vpa = !ctx.config.merchant_upi_vpa.empty()
                ? ctx.config.merchant_upi_vpa
                : (ctx.config.payment_mode == "sandbox" ? "riderx.sandbox@okaxis" : "");
            auto recs = tx.exec(
                "SELECT id, gateway_order_id, gateway_payment_id, amount_paise, currency, provider, payment_channel, upi_id, status, failure_reason, expires_at, verified_at, created_at "
                "FROM wallet_recharges WHERE user_id = $1 ORDER BY created_at DESC LIMIT 15",
                pqxx::params{claims->user_id}
            );
            nlohmann::json rec_arr = nlohmann::json::array();
            for (const auto& r : recs) {
                int64_t ap = r["amount_paise"].as<int64_t>();
                std::string oid = r["gateway_order_id"].as<std::string>();
                std::string amt_s = std::to_string(riderx::services::paise_to_inr(ap));
                amt_s = amt_s.substr(0, amt_s.find('.') + 3);
                std::string uri = (vpa.empty() || r["status"].as<std::string>() != "pending")
                    ? ""
                    : ("upi://pay?pa=" + vpa + "&pn=RiderX%20Wallet&am=" + amt_s + "&cu=INR&tr=" + oid + "&tn=Wallet%20Recharge");
                rec_arr.push_back({
                    {"id", r["id"].as<int>()},
                    {"gateway_order_id", oid},
                    {"gateway_payment_id", r["gateway_payment_id"].as<std::string>()},
                    {"amount", riderx::services::paise_to_inr(ap)},
                    {"amount_paise", ap},
                    {"currency", r["currency"].as<std::string>()},
                    {"provider", r["provider"].as<std::string>()},
                    {"payment_channel", r["payment_channel"].as<std::string>()},
                    {"upi_id", r["upi_id"].as<std::string>()},
                    {"upi_intent_uri", uri},
                    {"status", r["status"].as<std::string>()},
                    {"failure_reason", r["failure_reason"].as<std::string>()},
                    {"expires_at", r["expires_at"].as<std::string>()},
                    {"verified_at", r["verified_at"].is_null() ? "" : r["verified_at"].as<std::string>()},
                    {"created_at", r["created_at"].as<std::string>()}
                });
            }

            int64_t added_p = agg[0]["total_added_paise"].as<int64_t>();
            int64_t spent_p = agg[0]["total_spent_paise"].as<int64_t>();
            int64_t refunded_p = agg[0]["total_refunded_paise"].as<int64_t>();
            int pending_cnt = agg[0]["pending_recharges"].as<int>();
            tx.commit();

            bool gw_configured = (ctx.config.payment_mode != "disabled");
            return riderx::middleware::json_res(200, {
                {"balance", riderx::services::paise_to_inr(lw.balance_paise)},
                {"balance_paise", lw.balance_paise},
                {"promo_balance", riderx::services::paise_to_inr(lw.promo_balance_paise)},
                {"promo_balance_paise", lw.promo_balance_paise},
                {"promo_expires_at", lw.promo_expires_at},
                {"promo_rule", "Promotional credits can offset up to 20% of ride fare per trip before expiry."},
                {"currency", lw.currency},
                {"summary", {
                    {"total_added", riderx::services::paise_to_inr(added_p)},
                    {"total_added_paise", added_p},
                    {"total_spent", riderx::services::paise_to_inr(spent_p)},
                    {"total_spent_paise", spent_p},
                    {"total_refunded", riderx::services::paise_to_inr(refunded_p)},
                    {"total_refunded_paise", refunded_p},
                    {"pending_recharges_count", pending_cnt}
                }},
                {"gateway", {
                    {"provider", "razorpay"},
                    {"mode", ctx.config.payment_mode},
                    {"configured", gw_configured},
                    {"checkout_key_id", gw_configured ? ctx.config.razorpay_key_id : ""},
                    {"webhook_enabled", !ctx.config.razorpay_webhook_secret.empty()},
                    {"presets_inr", {100, 500, 1000, 2000}}
                }},
                {"transactions", arr},
                {"recharges", rec_arr}
            });
        } catch (const std::exception& ex) {
            riderx::logger::error("wallet_load_failed", {{"user_id", claims->user_id}, {"error", ex.what()}});
            return riderx::middleware::json_res(500, {{"error", "Could not load wallet ledger."}});
        }
    });

    // 2. EXPLICITLY REJECT LEGACY UNVERIFIED DIRECT TOPUP ENDPOINT
    CROW_ROUTE(app, "/api/passenger/wallet/topup").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        return riderx::middleware::json_res(403, {
            {"error", "Direct unverified wallet top-up is disabled. Initiate a payment gateway order via /api/passenger/wallet/recharges and settle with verified signature or webhook."},
            {"code", "GATEWAY_VERIFICATION_REQUIRED"}
        });
    });

    // 3. CREATE WALLET RECHARGE ORDER (Gateway-Backed + Idempotent; Never Auto-Credits)
    CROW_ROUTE(app, "/api/passenger/wallet/recharges").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (ctx.config.payment_mode == "disabled") {
            return riderx::middleware::json_res(503, {
                {"error", "Payment gateway credentials (RIDERX_RAZORPAY_KEY_ID / RIDERX_RAZORPAY_KEY_SECRET or sandbox RIDERX_PAYMENT_WEBHOOK_SECRET) are not configured. Wallet top-up requires merchant verification."},
                {"code", "GATEWAY_NOT_CONFIGURED"}
            });
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            double amt_inr = body.at("amount").get<double>();
            int64_t amt_paise = riderx::services::inr_to_paise(amt_inr);
            if (amt_paise < 100 || amt_paise > 5000000) {
                return riderx::middleware::json_res(400, {{"error", "Recharge amount must be between INR 1 and INR 50,000."}});
            }

            std::string pay_channel = riderx::validators::to_lower(riderx::validators::trim(body.value("payment_channel", "gateway")));
            if (pay_channel != "upi_id" && pay_channel != "upi_qr" && pay_channel != "upi_app" && pay_channel != "gateway") {
                pay_channel = "gateway";
            }
            std::string upi_id = riderx::validators::to_lower(riderx::validators::trim(body.value("upi_id", "")));
            if (pay_channel == "upi_id" && !riderx::validators::is_valid_upi(upi_id)) {
                return riderx::middleware::json_res(400, {
                    {"error", "Please enter a valid UPI ID (e.g. yourname@okicici)."},
                    {"code", "INVALID_UPI_ID"}
                });
            }

            std::string idem_key = req.get_header_value("Idempotency-Key");
            if (idem_key.empty()) idem_key = riderx::validators::trim(body.value("idempotency_key", ""));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            if (!idem_key.empty()) {
                auto prev = tx.exec(
                    "SELECT id, gateway_order_id, amount_paise, payment_channel, upi_id, status, expires_at FROM wallet_recharges WHERE idempotency_key = $1",
                    pqxx::params{idem_key}
                );
                if (!prev.empty()) {
                    std::string oid = prev[0]["gateway_order_id"].as<std::string>();
                    int64_t ap = prev[0]["amount_paise"].as<int64_t>();
                    std::string vpa = !ctx.config.merchant_upi_vpa.empty()
                        ? ctx.config.merchant_upi_vpa
                        : (ctx.config.payment_mode == "sandbox" ? "riderx.sandbox@okaxis" : "");
                    std::string uri = vpa.empty()
                        ? ""
                        : ("upi://pay?pa=" + vpa + "&pn=RiderX%20Wallet&am=" + std::to_string(riderx::services::paise_to_inr(ap)).substr(0, std::to_string(riderx::services::paise_to_inr(ap)).find('.') + 3) + "&cu=INR&tr=" + oid + "&tn=Wallet%20Topup");
                    tx.commit();
                    return riderx::middleware::json_res(200, {
                        {"idempotent_replay", true},
                        {"recharge_id", prev[0]["id"].as<int>()},
                        {"order_id", oid},
                        {"amount_paise", ap},
                        {"amount", riderx::services::paise_to_inr(ap)},
                        {"currency", "INR"},
                        {"payment_channel", prev[0]["payment_channel"].as<std::string>()},
                        {"upi_id", prev[0]["upi_id"].as<std::string>()},
                        {"upi_intent_uri", uri},
                        {"status", prev[0]["status"].as<std::string>()},
                        {"mode", ctx.config.payment_mode},
                        {"key_id", ctx.config.razorpay_key_id},
                        {"expires_at", prev[0]["expires_at"].as<std::string>()}
                    });
                }
            }

            auto lw = riderx::services::lock_and_sync_wallet(tx, claims->user_id);

            std::string order_id;
            std::string provider_used = "razorpay";
            if (!ctx.config.razorpay_key_id.empty() && !ctx.config.razorpay_key_secret.empty()) {
                auto rzp_res = riderx::http::post_json_basic_auth(
                    "https://api.razorpay.com/v1/orders",
                    ctx.config.razorpay_key_id,
                    ctx.config.razorpay_key_secret,
                    {
                        {"amount", amt_paise},
                        {"currency", "INR"},
                        {"receipt", "rxw_" + std::to_string(claims->user_id) + "_" + riderx::security::random_hex(4)},
                        {"notes", {{"user_id", claims->user_id}, {"purpose", "riderx_wallet_recharge"}, {"channel", pay_channel}, {"upi_id", upi_id}}}
                    }
                );
                if (rzp_res && rzp_res->contains("id")) {
                    order_id = rzp_res->at("id").get<std::string>();
                } else if (ctx.config.payment_mode == "live") {
                    return riderx::middleware::json_res(502, {{"error", "Unable to create Razorpay order upstream."}, {"code", "GATEWAY_UPSTREAM_ERROR"}});
                }
            }

            if (order_id.empty()) {
                // Sandbox/local HMAC order ID when live Razorpay API keys are not enabled
                order_id = "order_rx_sbx_" + riderx::security::random_hex(6);
                provider_used = "razorpay_sandbox";
            }

            auto ins = tx.exec(
                "INSERT INTO wallet_recharges "
                "(user_id, wallet_id, amount_paise, currency, provider, payment_channel, upi_id, gateway_order_id, status, idempotency_key, expires_at) "
                "VALUES ($1, $2, $3, 'INR', $4, $5, $6, $7, 'pending', NULLIF($8,''), NOW() + INTERVAL '15 minutes') "
                "RETURNING id, expires_at",
                pqxx::params{claims->user_id, lw.wallet_id, amt_paise, provider_used, pay_channel, upi_id, order_id, idem_key}
            );
            int rid = ins[0]["id"].as<int>();
            std::string exp_at = ins[0]["expires_at"].as<std::string>();

            std::string pending_desc = !upi_id.empty()
                ? ("UPI Recharge Pending (" + upi_id + ")")
                : (pay_channel.rfind("upi", 0) == 0 ? ("UPI Recharge Pending (" + order_id + ")") : ("Wallet Recharge Pending (" + order_id + ")"));

            // Record pending ledger item for transparent User TX History without altering balance_paise
            tx.exec(
                "INSERT INTO wallet_transactions "
                "(wallet_id, recharge_id, tx_type, category, balance_bucket, status, amount, amount_paise, "
                "balance_after, balance_after_paise, description, gateway_ref) "
                "VALUES ($1, $2, 'topup', 'recharge', 'cash', 'pending', $3, $4, $5, $6, $7, $8)",
                pqxx::params{
                    lw.wallet_id, rid,
                    riderx::services::paise_to_inr(amt_paise), amt_paise,
                    riderx::services::paise_to_inr(lw.balance_paise), lw.balance_paise,
                    pending_desc, order_id
                }
            );
            tx.commit();

            std::string vpa = !ctx.config.merchant_upi_vpa.empty()
                ? ctx.config.merchant_upi_vpa
                : (ctx.config.payment_mode == "sandbox" ? "riderx.sandbox@okaxis" : "");
            std::string amt_str = std::to_string(riderx::services::paise_to_inr(amt_paise));
            amt_str = amt_str.substr(0, amt_str.find('.') + 3);
            std::string upi_uri = vpa.empty()
                ? ""
                : ("upi://pay?pa=" + vpa + "&pn=RiderX%20Wallet&am=" + amt_str + "&cu=INR&tr=" + order_id + "&tn=Wallet%20Recharge");

            return riderx::middleware::json_res(201, {
                {"recharge_id", rid},
                {"order_id", order_id},
                {"amount_paise", amt_paise},
                {"amount", riderx::services::paise_to_inr(amt_paise)},
                {"currency", "INR"},
                {"payment_channel", pay_channel},
                {"upi_id", upi_id},
                {"upi_intent_uri", upi_uri},
                {"status", "pending"},
                {"provider", provider_used},
                {"mode", ctx.config.payment_mode},
                {"key_id", ctx.config.razorpay_key_id},
                {"expires_at", exp_at}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Could not create recharge order: ") + ex.what()}});
        }
    });

    // 3b. LIVE ORDER & UPI STATUS CHECK (Enables automatic wallet update while viewing Wallet)
    CROW_ROUTE(app, "/api/passenger/wallet/recharges/<string>/status").methods(crow::HTTPMethod::Get)([&](const crow::request& req, const std::string& order_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto r = tx.exec(
                "SELECT id, user_id, amount_paise, payment_channel, upi_id, gateway_payment_id, status, expires_at < NOW() AS is_expired, verified_at "
                "FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE",
                pqxx::params{order_id}
            );
            if (r.empty()) return riderx::middleware::json_res(404, {{"error", "Recharge order not found."}});
            if (r[0]["user_id"].as<int>() != claims->user_id && claims->role != "admin") {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }
            std::string st = r[0]["status"].as<std::string>();
            if (st == "pending" && r[0]["is_expired"].as<bool>()) {
                auto exp_res = riderx::services::settle_recharge_order(tx, order_id, "", "", "expired", "UPI order window expired");
                st = exp_res.status;
            }
            auto lw = riderx::services::lock_and_sync_wallet(tx, claims->user_id);
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"order_id", order_id},
                {"status", st},
                {"payment_channel", r[0]["payment_channel"].as<std::string>()},
                {"upi_id", r[0]["upi_id"].as<std::string>()},
                {"payment_id", r[0]["gateway_payment_id"].as<std::string>()},
                {"balance", riderx::services::paise_to_inr(lw.balance_paise)},
                {"balance_paise", lw.balance_paise}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not check order status."}});
        }
    });

    // 4. VERIFY PAYMENT SIGNATURE OR RECORD FAILED/CANCELLED GATEWAY OUTCOME
    CROW_ROUTE(app, "/api/passenger/wallet/recharges/verify").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string order_id = riderx::validators::trim(body.at("order_id").get<std::string>());
            std::string outcome = riderx::validators::to_lower(riderx::validators::trim(body.value("outcome", "verify")));
            std::string payment_id = riderx::validators::trim(body.value("payment_id", ""));
            std::string signature = riderx::validators::trim(body.value("signature", ""));
            std::string failure_reason = riderx::validators::trim(body.value("failure_reason", ""));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto r = tx.exec(
                "SELECT id, user_id, amount_paise, status, expires_at < NOW() AS is_expired "
                "FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE",
                pqxx::params{order_id}
            );
            if (r.empty()) return riderx::middleware::json_res(404, {{"error", "Recharge order not found."}});
            if (r[0]["user_id"].as<int>() != claims->user_id && claims->role != "admin") {
                return riderx::middleware::json_res(403, {{"error", "Order does not belong to current passenger."}});
            }

            std::string cur_status = r[0]["status"].as<std::string>();
            if (cur_status == "paid") {
                auto lw = riderx::services::lock_and_sync_wallet(tx, claims->user_id);
                tx.commit();
                return riderx::middleware::json_res(200, {
                    {"already_processed", true},
                    {"status", "paid"},
                    {"balance", riderx::services::paise_to_inr(lw.balance_paise)},
                    {"balance_paise", lw.balance_paise}
                });
            }

            if (outcome == "failed" || outcome == "cancelled") {
                auto res = riderx::services::settle_recharge_order(
                    tx, order_id, payment_id, "", outcome,
                    failure_reason.empty() ? ("User or gateway marked " + outcome) : failure_reason
                );
                tx.commit();
                return riderx::middleware::json_res(200, {
                    {"status", res.status},
                    {"balance", riderx::services::paise_to_inr(res.balance_paise)},
                    {"balance_paise", res.balance_paise}
                });
            }

            if (r[0]["is_expired"].as<bool>()) {
                auto res = riderx::services::settle_recharge_order(tx, order_id, "", "", "expired", "Order validity window elapsed");
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Recharge order expired."}, {"status", res.status}});
            }

            // Never trust client status! Cryptographic HMAC-SHA256 verification required.
            std::string signing_secret = !ctx.config.razorpay_key_secret.empty()
                ? ctx.config.razorpay_key_secret
                : (ctx.config.payment_mode == "sandbox" ? ctx.config.razorpay_webhook_secret : "");

            if (signing_secret.empty() ||
                !riderx::services::verify_razorpay_payment_signature(signing_secret, order_id, payment_id, signature)) {
                riderx::logger::security("recharge_bad_signature", {{"user_id", claims->user_id}, {"order_id", order_id}});
                auto res = riderx::services::settle_recharge_order(
                    tx, order_id, payment_id, "", "failed", "Cryptographic payment signature verification failed"
                );
                tx.commit();
                return riderx::middleware::json_res(400, {
                    {"error", "Invalid payment signature. Wallet was not credited."},
                    {"code", "INVALID_PAYMENT_SIGNATURE"},
                    {"status", res.status}
                });
            }

            auto res = riderx::services::settle_recharge_order(tx, order_id, payment_id, signature, "paid", "");
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"already_processed", res.already_processed},
                {"status", "paid"},
                {"balance", riderx::services::paise_to_inr(res.balance_paise)},
                {"balance_paise", res.balance_paise}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Verification failed: ") + ex.what()}});
        }
    });

    // 4b. SERVER-SIGNED SANDBOX CHECKOUT COMPLETION (Only active in Sandbox Test Mode, never in Live/Production!)
    CROW_ROUTE(app, "/api/passenger/wallet/recharges/sandbox-complete").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (ctx.config.payment_mode != "sandbox") {
            return riderx::middleware::json_res(403, {
                {"error", "Sandbox checkout completion is disabled outside sandbox mode."},
                {"code", "SANDBOX_DISABLED"}
            });
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string order_id = riderx::validators::trim(body.at("order_id").get<std::string>());
            std::string outcome = riderx::validators::to_lower(riderx::validators::trim(body.value("outcome", "paid")));
            if (outcome != "paid" && outcome != "failed" && outcome != "cancelled") {
                return riderx::middleware::json_res(400, {{"error", "Outcome must be paid, failed, or cancelled."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto r = tx.exec(
                "SELECT id, user_id, status, expires_at < NOW() AS is_expired "
                "FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE",
                pqxx::params{order_id}
            );
            if (r.empty()) return riderx::middleware::json_res(404, {{"error", "Recharge order not found."}});
            if (r[0]["user_id"].as<int>() != claims->user_id && claims->role != "admin") {
                return riderx::middleware::json_res(403, {{"error", "Order does not belong to current passenger."}});
            }
            if (r[0]["is_expired"].as<bool>()) {
                auto res = riderx::services::settle_recharge_order(tx, order_id, "", "", "expired", "Sandbox order expired");
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Recharge order expired."}, {"status", res.status}});
            }

            std::string sbx_secret = !ctx.config.razorpay_key_secret.empty()
                ? ctx.config.razorpay_key_secret
                : ctx.config.razorpay_webhook_secret;
            std::string sbx_pay_id = "pay_sbx_" + riderx::security::random_hex(6);
            std::string sbx_sig = (outcome == "paid" && !sbx_secret.empty())
                ? riderx::services::hmac_sha256_hex_str(sbx_secret, order_id + "|" + sbx_pay_id)
                : "";
            std::string reason = (outcome == "failed")
                ? "Simulated payment failure in sandbox checkout"
                : ((outcome == "cancelled") ? "Cancelled by user in sandbox checkout" : "");

            auto res = riderx::services::settle_recharge_order(tx, order_id, sbx_pay_id, sbx_sig, outcome, reason);
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"already_processed", res.already_processed},
                {"status", res.status},
                {"payment_id", sbx_pay_id},
                {"balance", riderx::services::paise_to_inr(res.balance_paise)},
                {"balance_paise", res.balance_paise}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Sandbox completion failed: ") + ex.what()}});
        }
    });

    // 5. AUTHORITATIVE RAZORPAY WEBHOOK (Webhook HMAC-SHA256 Authenticated, Idempotent Replay Safe)
    CROW_ROUTE(app, "/api/payments/razorpay/webhook").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        if (ctx.config.razorpay_webhook_secret.empty()) {
            return riderx::middleware::json_res(503, {{"error", "Webhook secret not configured."}});
        }
        std::string sig = req.get_header_value("X-Razorpay-Signature");
        if (!riderx::services::verify_razorpay_webhook_signature(ctx.config.razorpay_webhook_secret, req.body, sig)) {
            riderx::logger::security("razorpay_webhook_bad_sig", {});
            return riderx::middleware::json_res(401, {{"error", "Invalid Razorpay webhook signature."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string event = body.value("event", "");
            const auto& pay_ent = body.at("payload").at("payment").at("entity");
            std::string order_id = pay_ent.at("order_id").get<std::string>();
            std::string payment_id = pay_ent.at("id").get<std::string>();
            int64_t amount_paise = pay_ent.value("amount", int64_t{0});
            std::string currency = pay_ent.value("currency", "INR");

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto r = tx.exec(
                "SELECT amount_paise, currency FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE",
                pqxx::params{order_id}
            );
            if (r.empty()) return riderx::middleware::json_res(404, {{"error", "Recharge order not found."}});

            if (amount_paise > 0 && amount_paise != r[0]["amount_paise"].as<int64_t>()) {
                return riderx::middleware::json_res(400, {{"error", "Webhook amount mismatch rejected."}});
            }
            if (currency != r[0]["currency"].as<std::string>()) {
                return riderx::middleware::json_res(400, {{"error", "Webhook currency mismatch rejected."}});
            }

            if (event == "payment.captured" || event == "order.paid") {
                auto res = riderx::services::settle_recharge_order(tx, order_id, payment_id, sig, "paid", "");
                tx.commit();
                return riderx::middleware::json_res(200, {
                    {"ok", true},
                    {"already_processed", res.already_processed},
                    {"status", res.status},
                    {"balance_paise", res.balance_paise}
                });
            }
            if (event == "payment.failed") {
                std::string reason = pay_ent.value("error_description", "Gateway reported payment failure");
                auto res = riderx::services::settle_recharge_order(tx, order_id, payment_id, sig, "failed", reason);
                tx.commit();
                return riderx::middleware::json_res(200, {{"ok", true}, {"status", res.status}});
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"ok", true}, {"ignored_event", event}});
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Malformed webhook payload: ") + ex.what()}});
        }
    });

    // 6. ADMIN FINANCIAL CONTROLS: WALLET LEDGER, RECONCILIATION, CONTROLLED REFUND & AUDITABLE ADJUSTMENT
    CROW_ROUTE(app, "/api/admin/wallet/transactions").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "payments:monitor");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto txs = tx.exec(
                "SELECT wt.id, wt.tx_type, wt.category, wt.balance_bucket, wt.status, wt.amount_paise, "
                "wt.balance_after_paise, wt.description, wt.gateway_ref, wt.created_at, "
                "u.id AS user_id, u.full_name AS user_name, u.email AS user_email, COALESCE(b.booking_code, '') AS booking_code "
                "FROM wallet_transactions wt "
                "JOIN wallets w ON w.id = wt.wallet_id "
                "JOIN users u ON u.id = w.user_id "
                "LEFT JOIN bookings b ON b.id = wt.booking_id "
                "ORDER BY wt.created_at DESC, wt.id DESC LIMIT 120"
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& t : txs) {
                arr.push_back({
                    {"id", t["id"].as<int>()},
                    {"user_id", t["user_id"].as<int>()},
                    {"user_name", t["user_name"].as<std::string>()},
                    {"user_email", t["user_email"].as<std::string>()},
                    {"tx_type", t["tx_type"].as<std::string>()},
                    {"category", t["category"].as<std::string>()},
                    {"balance_bucket", t["balance_bucket"].as<std::string>()},
                    {"status", t["status"].as<std::string>()},
                    {"amount", riderx::services::paise_to_inr(t["amount_paise"].as<int64_t>())},
                    {"amount_paise", t["amount_paise"].as<int64_t>()},
                    {"balance_after", riderx::services::paise_to_inr(t["balance_after_paise"].as<int64_t>())},
                    {"description", t["description"].as<std::string>()},
                    {"gateway_ref", t["gateway_ref"].as<std::string>()},
                    {"booking_code", t["booking_code"].as<std::string>()},
                    {"created_at", t["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"transactions", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load wallet ledger."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/wallet/reconcile").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "payments:monitor");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto rows = tx.exec(
                "SELECT w.id AS wallet_id, w.user_id, u.email, w.balance_paise, "
                "COALESCE(SUM(CASE "
                "  WHEN wt.status='completed' AND wt.balance_bucket='cash' AND wt.tx_type IN ('credit','topup','refund') THEN wt.amount_paise "
                "  WHEN wt.status='completed' AND wt.balance_bucket='cash' AND wt.tx_type='debit' THEN -wt.amount_paise "
                "  ELSE 0 END), 0) AS ledger_net_paise "
                "FROM wallets w "
                "JOIN users u ON u.id = w.user_id "
                "LEFT JOIN wallet_transactions wt ON wt.wallet_id = w.id "
                "GROUP BY w.id, w.user_id, u.email, w.balance_paise "
                "ORDER BY w.id ASC"
            );
            nlohmann::json discrepancies = nlohmann::json::array();
            int checked = 0;
            for (const auto& r : rows) {
                ++checked;
                int64_t bal_p = r["balance_paise"].as<int64_t>();
                int64_t net_p = r["ledger_net_paise"].as<int64_t>();
                if (bal_p != net_p) {
                    discrepancies.push_back({
                        {"wallet_id", r["wallet_id"].as<int>()},
                        {"user_id", r["user_id"].as<int>()},
                        {"email", r["email"].as<std::string>()},
                        {"wallet_balance_paise", bal_p},
                        {"ledger_net_paise", net_p},
                        {"drift_paise", bal_p - net_p}
                    });
                }
            }

            auto gw_summary = tx.exec(
                "SELECT status, COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS total_paise "
                "FROM wallet_recharges GROUP BY status"
            );
            nlohmann::json gw_obj = nlohmann::json::object();
            for (const auto& g : gw_summary) {
                gw_obj[g["status"].as<std::string>()] = {
                    {"count", g["cnt"].as<int>()},
                    {"total_inr", riderx::services::paise_to_inr(g["total_paise"].as<int64_t>())}
                };
            }
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"reconciled_wallets", checked},
                {"discrepancy_count", static_cast<int>(discrepancies.size())},
                {"discrepancies", discrepancies},
                {"gateway_recharges", gw_obj}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Reconciliation check failed."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/wallet/adjust").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "finance:sensitive", 300);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto body = nlohmann::json::parse(req.body);
            int target_user_id = body.at("user_id").get<int>();
            double amount_inr = body.at("amount").get<double>();
            std::string direction = riderx::validators::to_lower(body.value("direction", "credit"));
            std::string bucket = riderx::validators::to_lower(body.value("bucket", "cash"));
            std::string reason = riderx::validators::trim(body.at("reason").get<std::string>());
            if (reason.size() < 5) {
                return riderx::middleware::json_res(400, {{"error", "Audit reason (at least 5 characters) is mandatory."}});
            }
            int64_t amt_paise = riderx::services::inr_to_paise(amount_inr);
            if (amt_paise <= 0 || amt_paise > 5000000) {
                return riderx::middleware::json_res(400, {{"error", "Adjustment amount must be between INR 0.01 and INR 50,000."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            riderx::services::LedgerWriteResult res;
            std::string desc = "Admin " + bucket + " " + direction + ": " + reason;
            if (bucket == "promo") {
                int valid_days = body.value("promo_valid_days", 30);
                res = riderx::services::credit_promo_paise(tx, target_user_id, amt_paise, valid_days, desc);
            } else if (direction == "debit") {
                res = riderx::services::debit_wallet_cash_paise(
                    tx, target_user_id, amt_paise, "admin_adjustment", desc, std::nullopt, std::nullopt, "", "",
                    {{"admin_user_id", auth.admin->user_id}, {"reason", reason}}
                );
            } else {
                res = riderx::services::credit_wallet_cash_paise(
                    tx, target_user_id, amt_paise, "credit", "admin_adjustment", desc, "", std::nullopt, std::nullopt, std::nullopt, std::nullopt, "",
                    {{"admin_user_id", auth.admin->user_id}, {"reason", reason}}
                );
            }
            if (!res.ok) return riderx::middleware::json_res(400, {{"error", res.error}});

            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "WALLET_ADMIN_ADJUSTMENT", "wallet_user", std::to_string(target_user_id),
                {{"direction", direction}, {"bucket", bucket}, {"amount_paise", amt_paise}, {"reason", reason}},
                riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"ok", true},
                {"tx_id", res.tx_id},
                {"balance", riderx::services::paise_to_inr(res.balance_paise)},
                {"balance_paise", res.balance_paise},
                {"promo_balance", riderx::services::paise_to_inr(res.promo_balance_paise)},
                {"promo_balance_paise", res.promo_balance_paise}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Adjustment failed: ") + ex.what()}});
        }
    });

    CROW_ROUTE(app, "/api/admin/refunds/<int>").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "finance:sensitive", 300);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            std::string reason = riderx::validators::trim(body.value("reason", "Approved admin dispute refund"));
            if (reason.size() < 5) {
                return riderx::middleware::json_res(400, {{"error", "Refund reason (at least 5 characters) required."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto cur = tx.exec(
                "SELECT b.id, b.booking_code, b.payment_status, pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
                "WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            auto existing_ref = tx.exec("SELECT id, amount_paise, status FROM refunds WHERE booking_id = $1", pqxx::params{booking_id});
            if (!existing_ref.empty()) {
                return riderx::middleware::json_res(409, {
                    {"error", "A refund has already been processed for this booking (duplicate prevented)."},
                    {"code", "DUPLICATE_REFUND_PREVENTED"}
                });
            }

            auto pay = tx.exec(
                "SELECT id, amount_paise, cash_applied_paise, amount FROM payments WHERE booking_id = $1 AND status = 'completed' FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (pay.empty()) {
                return riderx::middleware::json_res(400, {{"error", "No completed payment found to refund for this booking."}});
            }

            int pay_id = pay[0]["id"].as<int>();
            int pas_uid = cur[0]["passenger_user_id"].as<int>();
            std::string bcode = cur[0]["booking_code"].as<std::string>();
            int64_t refund_paise = pay[0]["cash_applied_paise"].as<int64_t>() > 0
                ? pay[0]["cash_applied_paise"].as<int64_t>()
                : pay[0]["amount_paise"].as<int64_t>();
            if (refund_paise <= 0) {
                refund_paise = riderx::services::inr_to_paise(pay[0]["amount"].as<double>());
            }

            auto lw = riderx::services::lock_and_sync_wallet(tx, pas_uid);
            auto ref_ins = tx.exec(
                "INSERT INTO refunds (booking_id, payment_id, wallet_id, amount_paise, policy_applied, status, reason, initiated_by_user_id, completed_at) "
                "VALUES ($1, $2, $3, $4, 'ADMIN_OVERRIDE_REFUND', 'completed', $5, $6, NOW()) RETURNING id",
                pqxx::params{booking_id, pay_id, lw.wallet_id, refund_paise, reason, auth.admin->user_id}
            );
            int ref_id = ref_ins[0]["id"].as<int>();

            auto wres = riderx::services::credit_wallet_cash_paise(
                tx, pas_uid, refund_paise, "refund", "refund",
                "Admin Approved Refund (" + bcode + "): " + reason,
                "REF-" + bcode, booking_id, pay_id, std::nullopt, ref_id,
                "refund:booking:" + std::to_string(booking_id)
            );
            if (!wres.ok) return riderx::middleware::json_res(400, {{"error", wres.error}});

            tx.exec("UPDATE payments SET status = 'refunded' WHERE id = $1", pqxx::params{pay_id});
            tx.exec("UPDATE bookings SET payment_status = 'refunded', updated_at = NOW() WHERE id = $1", pqxx::params{booking_id});

            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_REFUND_ISSUED", "booking", std::to_string(booking_id),
                {{"booking_code", bcode}, {"payment_id", pay_id}, {"refund_paise", refund_paise}, {"reason", reason}},
                riderx::middleware::client_ip(req)
            );
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"ok", true},
                {"refund_id", ref_id},
                {"refund_paise", refund_paise},
                {"refund_inr", riderx::services::paise_to_inr(refund_paise)},
                {"wallet_balance_paise", wres.balance_paise}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Admin refund failed: ") + ex.what()}});
        }
    });

    register_upi_wallet_routes(app, ctx);
}

} // namespace riderx::controllers
