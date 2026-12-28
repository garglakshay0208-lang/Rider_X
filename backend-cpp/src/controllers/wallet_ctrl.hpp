#pragma once

#include <crow.h>
#include <iomanip>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <sstream>
#include <string>

#include "../http_client.hpp"
#include "../middleware/admin_auth.hpp"
#include "../middleware/http_middleware.hpp"
#include "../repositories/booking_repo.hpp"
#include "../security/crypto.hpp"
#include "../services/expense_tracker.hpp"
#include "../services/payment_checkout.hpp"
#include "../services/wallet_ledger.hpp"
#include "../services/wallet_service.hpp"
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"

namespace riderx::controllers {

template <typename App>
void register_wallet_routes(App& app, riderx::middleware::AppContext& ctx) {
    auto build_tx_where = [](const std::string& filter_type, const std::string& filter_status) {
        std::string w = "WHERE wt.wallet_id = $1";
        if (filter_type == "credit") {
            w += " AND wt.tx_type IN ('credit','topup','refund')";
        } else if (filter_type == "debit") {
            w += " AND wt.tx_type = 'debit'";
        } else if (filter_type == "deposit" || filter_type == "recharge" || filter_type == "topup") {
            w += " AND (wt.category IN ('deposit','recharge') OR wt.tx_type = 'topup')";
        } else if (filter_type == "ride_payment") {
            w += " AND wt.category = 'ride_payment'";
        } else if (filter_type == "refund") {
            w += " AND (wt.category = 'refund' OR wt.tx_type = 'refund')";
        } else if (filter_type == "promo_credit") {
            w += " AND wt.balance_bucket = 'promo'";
        } else if (filter_type == "withdrawal") {
            w += " AND wt.category = 'withdrawal'";
        } else if (filter_type == "admin_adjustment") {
            w += " AND wt.category = 'admin_adjustment'";
        }
        if (filter_status == "pending" || filter_status == "completed" || filter_status == "failed" || filter_status == "cancelled") {
            w += " AND wt.status = '" + filter_status + "'";
        }
        return w;
    };

    // Shared Handler: GET /api/passenger/wallet & /api/wallet
    auto get_wallet_dashboard = [&](const crow::request& req) -> crow::response {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            const char* q_type = req.url_params.get("type");
            const char* q_status = req.url_params.get("status");
            const char* q_page = req.url_params.get("page");
            const char* q_limit = req.url_params.get("limit");
            std::string filter_type = q_type ? riderx::validators::to_lower(q_type) : "all";
            std::string filter_status = q_status ? riderx::validators::to_lower(q_status) : "all";
            int limit = q_limit ? std::clamp(std::atoi(q_limit), 1, 200) : 25;
            int page = q_page ? std::max(1, std::atoi(q_page)) : 1;
            int offset = (page - 1) * limit;

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto lw = riderx::services::lock_and_sync_wallet(tx, claims->user_id);

            auto agg = tx.exec(
                "SELECT "
                "COALESCE(SUM(amount_paise) FILTER (WHERE status='completed' AND category IN ('deposit','recharge','credit','admin_adjustment') AND tx_type IN ('topup','credit')), 0) AS total_added_paise, "
                "COALESCE(SUM(amount_paise) FILTER (WHERE status='completed' AND category='ride_payment' AND balance_bucket='cash'), 0) AS total_spent_paise, "
                "COALESCE(SUM(amount_paise) FILTER (WHERE status='completed' AND category='refund'), 0) AS total_refunded_paise, "
                "(SELECT COUNT(*) FROM wallet_recharges WHERE user_id = $2 AND status IN ('created','pending')) AS pending_recharges "
                "FROM wallet_transactions WHERE wallet_id = $1",
                pqxx::params{lw.wallet_id, claims->user_id}
            );

            std::string where_clause = build_tx_where(filter_type, filter_status);
            auto cnt_res = tx.exec("SELECT COUNT(*) AS cnt FROM wallet_transactions wt " + where_clause, pqxx::params{lw.wallet_id});
            int total_tx = cnt_res[0]["cnt"].as<int>();
            int total_pages = std::max(1, (total_tx + limit - 1) / limit);

            auto txs = tx.exec(
                "SELECT wt.id, wt.passenger_id, wt.booking_id, wt.payment_id, wt.recharge_id, wt.refund_id, "
                "wt.tx_type, wt.category, wt.balance_bucket, wt.payment_method, wt.status, "
                "wt.amount_paise, wt.balance_after_paise, wt.description, wt.gateway_ref, wt.metadata_json, wt.created_at, "
                "COALESCE(b.booking_code, '') AS booking_code "
                "FROM wallet_transactions wt LEFT JOIN bookings b ON b.id = wt.booking_id " +
                where_clause + " ORDER BY wt.created_at DESC, wt.id DESC LIMIT $2 OFFSET $3",
                pqxx::params{lw.wallet_id, limit, offset}
            );

            nlohmann::json arr = nlohmann::json::array();
            for (const auto& t : txs) {
                int64_t amt_p = t["amount_paise"].as<int64_t>();
                int64_t bal_p = t["balance_after_paise"].as<int64_t>();
                arr.push_back({
                    {"id", t["id"].as<int>()},
                    {"passenger_id", t["passenger_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["passenger_id"].as<int>())},
                    {"user_id", claims->user_id},
                    {"booking_id", t["booking_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["booking_id"].as<int>())},
                    {"booking_code", t["booking_code"].as<std::string>()},
                    {"payment_id", t["payment_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["payment_id"].as<int>())},
                    {"recharge_id", t["recharge_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["recharge_id"].as<int>())},
                    {"refund_id", t["refund_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["refund_id"].as<int>())},
                    {"tx_type", t["tx_type"].as<std::string>()},
                    {"category", t["category"].as<std::string>()},
                    {"balance_bucket", t["balance_bucket"].as<std::string>()},
                    {"payment_method", t["payment_method"].as<std::string>()},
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

            // Current IST month spend card
            auto cur_ym = tx.exec(
                "SELECT EXTRACT(YEAR FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS y, "
                "EXTRACT(MONTH FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS m"
            );
            int cur_y = cur_ym[0]["y"].as<int>();
            int cur_m = cur_ym[0]["m"].as<int>();
            auto cur_month = riderx::services::compute_monthly_tracker(tx, claims->user_id, cur_y, cur_m);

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
                {"promo_rule", "Promotional credits can offset up to 20% of ride fare per trip before expiry and cannot be withdrawn as cash."},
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
                {"monthly_spend", cur_month["summary"]},
                {"monthly_period", cur_month["period"]},
                {"pagination", {{"page", page}, {"limit", limit}, {"total", total_tx}, {"total_pages", total_pages}}},
                {"gateway", {
                    {"provider", "razorpay"},
                    {"mode", ctx.config.payment_mode},
                    {"configured", gw_configured},
                    {"checkout_key_id", gw_configured ? ctx.config.razorpay_key_id : ""},
                    {"webhook_enabled", !ctx.config.razorpay_webhook_secret.empty()},
                    {"withdrawals_enabled", ctx.config.withdrawals_enabled},
                    {"presets_inr", {100, 500, 1000, 2000}}
                }},
                {"transactions", arr},
                {"recharges", rec_arr}
            });
        } catch (const std::exception& ex) {
            riderx::logger::error("wallet_load_failed", {{"user_id", claims->user_id}, {"error", ex.what()}});
            return riderx::middleware::json_res(500, {{"error", "Could not load wallet ledger."}});
        }
    };
    CROW_ROUTE(app, "/api/passenger/wallet").methods(crow::HTTPMethod::Get)(get_wallet_dashboard);
    CROW_ROUTE(app, "/api/wallet").methods(crow::HTTPMethod::Get)(get_wallet_dashboard);
    CROW_ROUTE(app, "/api/wallet/transactions").methods(crow::HTTPMethod::Get)(get_wallet_dashboard);

    CROW_ROUTE(app, "/api/wallet/balance").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto lw = riderx::services::lock_and_sync_wallet(tx, claims->user_id);
        tx.commit();
        return riderx::middleware::json_res(200, {
            {"wallet_id", lw.wallet_id},
            {"user_id", claims->user_id},
            {"balance", riderx::services::paise_to_inr(lw.balance_paise)},
            {"balance_paise", lw.balance_paise},
            {"promo_balance", riderx::services::paise_to_inr(lw.promo_balance_paise)},
            {"promo_balance_paise", lw.promo_balance_paise},
            {"currency", lw.currency}
        });
    });

    // Single TX Detail + Downloadable Receipt (Strict IDOR Ownership Check)
    auto get_single_tx = [&](const crow::request& req, int tx_id) -> crow::response {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto res = tx.exec(
            "SELECT wt.*, w.user_id AS owner_user_id, u.full_name, u.email, COALESCE(b.booking_code, '') AS booking_code "
            "FROM wallet_transactions wt "
            "JOIN wallets w ON w.id = wt.wallet_id "
            "JOIN users u ON u.id = w.user_id "
            "LEFT JOIN bookings b ON b.id = wt.booking_id "
            "WHERE wt.id = $1",
            pqxx::params{tx_id}
        );
        if (res.empty()) return riderx::middleware::json_res(404, {{"error", "Transaction not found."}});
        if (res[0]["owner_user_id"].as<int>() != claims->user_id && claims->role != "admin") {
            return riderx::middleware::json_res(403, {{"error", "Forbidden: cannot access another passenger's transaction."}});
        }
        const auto& t = res[0];
        tx.commit();
        return riderx::middleware::json_res(200, {
            {"transaction", {
                {"id", t["id"].as<int>()},
                {"passenger_id", t["passenger_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["passenger_id"].as<int>())},
                {"user_id", t["owner_user_id"].as<int>()},
                {"passenger_name", t["full_name"].as<std::string>()},
                {"tx_type", t["tx_type"].as<std::string>()},
                {"category", t["category"].as<std::string>()},
                {"payment_method", t["payment_method"].as<std::string>()},
                {"balance_bucket", t["balance_bucket"].as<std::string>()},
                {"status", t["status"].as<std::string>()},
                {"amount", riderx::services::paise_to_inr(t["amount_paise"].as<int64_t>())},
                {"amount_paise", t["amount_paise"].as<int64_t>()},
                {"balance_after", riderx::services::paise_to_inr(t["balance_after_paise"].as<int64_t>())},
                {"description", t["description"].as<std::string>()},
                {"booking_id", t["booking_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["booking_id"].as<int>())},
                {"booking_code", t["booking_code"].as<std::string>()},
                {"gateway_ref", t["gateway_ref"].as<std::string>()},
                {"created_at", t["created_at"].as<std::string>()}
            }}
        });
    };
    CROW_ROUTE(app, "/api/wallet/transactions/<int>").methods(crow::HTTPMethod::Get)(get_single_tx);

    CROW_ROUTE(app, "/api/wallet/transactions/<int>/receipt").methods(crow::HTTPMethod::Get)([&](const crow::request& req, int tx_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto res = tx.exec(
            "SELECT wt.*, w.user_id AS owner_user_id, u.full_name, u.email, COALESCE(b.booking_code, '') AS booking_code "
            "FROM wallet_transactions wt "
            "JOIN wallets w ON w.id = wt.wallet_id JOIN users u ON u.id = w.user_id "
            "LEFT JOIN bookings b ON b.id = wt.booking_id WHERE wt.id = $1",
            pqxx::params{tx_id}
        );
        if (res.empty()) return riderx::middleware::json_res(404, {{"error", "Transaction not found."}});
        if (res[0]["owner_user_id"].as<int>() != claims->user_id && claims->role != "admin") {
            return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
        }
        const auto& t = res[0];
        std::ostringstream doc;
        doc << "========================================\n"
            << "         RIDER X WALLET RECEIPT         \n"
            << "========================================\n"
            << "Receipt ID    : TX-" << t["id"].as<int>() << "\n"
            << "Passenger     : " << t["full_name"].as<std::string>() << " (" << t["email"].as<std::string>() << ")\n"
            << "Date / Time   : " << t["created_at"].as<std::string>() << "\n"
            << "Category      : " << t["category"].as<std::string>() << "\n"
            << "Payment Method: " << t["payment_method"].as<std::string>() << "\n"
            << "Amount (INR)  : " << std::fixed << std::setprecision(2) << riderx::services::paise_to_inr(t["amount_paise"].as<int64_t>()) << "\n"
            << "Balance After : " << std::fixed << std::setprecision(2) << riderx::services::paise_to_inr(t["balance_after_paise"].as<int64_t>()) << "\n"
            << "Status        : " << t["status"].as<std::string>() << "\n"
            << "Booking Code  : " << (t["booking_code"].as<std::string>().empty() ? "N/A" : t["booking_code"].as<std::string>()) << "\n"
            << "Gateway Ref   : " << (t["gateway_ref"].as<std::string>().empty() ? "N/A" : t["gateway_ref"].as<std::string>()) << "\n"
            << "Description   : " << t["description"].as<std::string>() << "\n"
            << "========================================\n";
        tx.commit();
        crow::response r(200, doc.str());
        r.set_header("Content-Type", "text/plain; charset=utf-8");
        r.set_header("Content-Disposition", "attachment; filename=\"riderx-receipt-TX-" + std::to_string(tx_id) + ".txt\"");
        return r;
    });

    // Reject unverified direct topup
    CROW_ROUTE(app, "/api/passenger/wallet/topup").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        return riderx::middleware::json_res(403, {
            {"error", "Direct unverified wallet top-up is disabled. Initiate a payment gateway order and settle with verified signature or webhook."},
            {"code", "GATEWAY_VERIFICATION_REQUIRED"}
        });
    });

    // Shared Handler: Create Deposit / Recharge Order
    auto create_deposit_order = [&](const crow::request& req) -> crow::response {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (!ctx.rate_limiter.allow("wallet_dep:" + std::to_string(claims->user_id), 20, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many deposit order requests. Try again shortly."}});
        }
        if (ctx.config.payment_mode == "disabled") {
            return riderx::middleware::json_res(503, {
                {"error", "Payment gateway credentials (RIDERX_RAZORPAY_KEY_ID / RIDERX_RAZORPAY_KEY_SECRET) are not configured. Wallet top-up requires merchant verification."},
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
            if (pay_channel != "upi_id" && pay_channel != "upi_qr" && pay_channel != "upi_app" &&
                pay_channel != "gpay" && pay_channel != "phonepe" && pay_channel != "bhim" &&
                pay_channel != "card" && pay_channel != "netbanking" && pay_channel != "gateway") {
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
                    std::string amt_s = std::to_string(riderx::services::paise_to_inr(ap));
                    amt_s = amt_s.substr(0, amt_s.find('.') + 3);
                    std::string uri = vpa.empty() ? "" : ("upi://pay?pa=" + vpa + "&pn=RiderX%20Wallet&am=" + amt_s + "&cu=INR&tr=" + oid + "&tn=Wallet%20Topup");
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
                ? ("UPI Deposit Pending (" + upi_id + ")")
                : ("Wallet Recharge Pending (" + order_id + ")");
            std::string pm_label = (pay_channel == "card" || pay_channel == "netbanking" || pay_channel == "gateway") ? pay_channel : "upi";

            tx.exec(
                "INSERT INTO wallet_transactions "
                "(wallet_id, passenger_id, recharge_id, tx_type, category, balance_bucket, payment_method, status, amount, amount_paise, "
                "balance_after, balance_after_paise, description, gateway_ref) "
                "VALUES ($1, $2, $3, 'topup', 'recharge', 'cash', $4, 'pending', $5, $6, $7, $8, $9, $10)",
                pqxx::params{
                    lw.wallet_id, lw.passenger_id, rid, pm_label,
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
    };
    CROW_ROUTE(app, "/api/passenger/wallet/recharges").methods(crow::HTTPMethod::Post)(create_deposit_order);
    CROW_ROUTE(app, "/api/wallet/deposit/create-order").methods(crow::HTTPMethod::Post)(create_deposit_order);

    // Order Status Check (Auto-Sync)
    CROW_ROUTE(app, "/api/passenger/wallet/recharges/<string>/status").methods(crow::HTTPMethod::Get)([&](const crow::request& req, const std::string& order_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto r = tx.exec(
                "SELECT id, user_id, amount_paise, payment_channel, upi_id, gateway_payment_id, status, expires_at < NOW() AS is_expired "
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

    // Shared Handler: Verify Deposit Signature or Failed/Cancelled
    auto verify_deposit_order = [&](const crow::request& req) -> crow::response {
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

            if (r[0]["status"].as<std::string>() == "paid") {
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
    };
    CROW_ROUTE(app, "/api/passenger/wallet/recharges/verify").methods(crow::HTTPMethod::Post)(verify_deposit_order);
    CROW_ROUTE(app, "/api/wallet/deposit/verify").methods(crow::HTTPMethod::Post)(verify_deposit_order);

    // Server-signed Sandbox Checkout Completion (strictly disabled in live/production!)
    CROW_ROUTE(app, "/api/passenger/wallet/recharges/sandbox-complete").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (ctx.config.payment_mode != "sandbox") {
            return riderx::middleware::json_res(403, {{"error", "Sandbox checkout is disabled outside sandbox mode."}, {"code", "SANDBOX_DISABLED"}});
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
                "SELECT id, user_id, expires_at < NOW() AS is_expired FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE",
                pqxx::params{order_id}
            );
            if (r.empty()) return riderx::middleware::json_res(404, {{"error", "Recharge order not found."}});
            if (r[0]["user_id"].as<int>() != claims->user_id && claims->role != "admin") {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }
            if (r[0]["is_expired"].as<bool>()) {
                auto res = riderx::services::settle_recharge_order(tx, order_id, "", "", "expired", "Sandbox order expired");
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Recharge order expired."}, {"status", res.status}});
            }
            std::string sbx_secret = !ctx.config.razorpay_key_secret.empty() ? ctx.config.razorpay_key_secret : ctx.config.razorpay_webhook_secret;
            std::string sbx_pay_id = "pay_sbx_" + riderx::security::random_hex(6);
            std::string sbx_sig = (outcome == "paid" && !sbx_secret.empty())
                ? riderx::services::hmac_sha256_hex_str(sbx_secret, order_id + "|" + sbx_pay_id)
                : "";
            std::string reason = (outcome == "failed") ? "Simulated payment failure" : ((outcome == "cancelled") ? "Cancelled by user" : "");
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

    // Shared Handler: Payment Webhook (`/api/payments/razorpay/webhook` & `/api/webhooks/payment`)
    auto handle_payment_webhook = [&](const crow::request& req) -> crow::response {
        if (ctx.config.razorpay_webhook_secret.empty()) {
            return riderx::middleware::json_res(503, {{"error", "Webhook secret not configured."}});
        }
        std::string sig = req.get_header_value("X-Razorpay-Signature");
        if (sig.empty()) sig = req.get_header_value("X-Webhook-Signature");
        if (!riderx::services::verify_razorpay_webhook_signature(ctx.config.razorpay_webhook_secret, req.body, sig)) {
            riderx::logger::security("razorpay_webhook_bad_sig", {});
            return riderx::middleware::json_res(401, {{"error", "Invalid webhook signature."}});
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
                return riderx::middleware::json_res(200, {{"ok", true}, {"already_processed", res.already_processed}, {"status", res.status}, {"balance_paise", res.balance_paise}});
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
    };
    CROW_ROUTE(app, "/api/payments/razorpay/webhook").methods(crow::HTTPMethod::Post)(handle_payment_webhook);
    CROW_ROUTE(app, "/api/webhooks/payment").methods(crow::HTTPMethod::Post)(handle_payment_webhook);

    // Direct Ride Wallet Checkout Route (`POST /api/wallet/pay`)
    CROW_ROUTE(app, "/api/wallet/pay").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (!ctx.rate_limiter.allow("pay:" + std::to_string(claims->user_id), 25, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many payment requests."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            int booking_id = body.at("booking_id").get<int>();
            std::string timing = body.value("payment_timing", "post_ride");
            std::string idem_key = req.get_header_value("Idempotency-Key");
            if (idem_key.empty()) idem_key = riderx::validators::trim(body.value("idempotency_key", ""));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = riderx::services::execute_booking_payment(
                tx, ctx.config, claims->user_id, claims->role, booking_id, "wallet", timing, "", idem_key
            );
            if (!res.ok) return riderx::middleware::json_res(res.http_status, res.body);
            tx.commit();
            return riderx::middleware::json_res(res.http_status, res.body);
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Wallet ride payment failed: ") + ex.what()}});
        }
    });

    // ======================== MONTHLY & YEARLY TRAVEL EXPENSE TRACKER ========================
    CROW_ROUTE(app, "/api/wallet/analytics/monthly").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto now_ym = tx.exec(
                "SELECT EXTRACT(YEAR FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS y, "
                "EXTRACT(MONTH FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS m"
            );
            int year = req.url_params.get("year") ? std::atoi(req.url_params.get("year")) : now_ym[0]["y"].as<int>();
            int month = req.url_params.get("month") ? std::atoi(req.url_params.get("month")) : now_ym[0]["m"].as<int>();
            std::optional<int> cmp_y = req.url_params.get("compare_year") ? std::optional<int>(std::atoi(req.url_params.get("compare_year"))) : std::nullopt;
            std::optional<int> cmp_m = req.url_params.get("compare_month") ? std::optional<int>(std::atoi(req.url_params.get("compare_month"))) : std::nullopt;

            auto data = riderx::services::compute_monthly_tracker(tx, claims->user_id, year, month, cmp_y, cmp_m);
            tx.commit();
            return riderx::middleware::json_res(200, data);
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Could not compute monthly expense analytics."}});
        }
    });

    CROW_ROUTE(app, "/api/wallet/analytics/yearly").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto now_y = tx.exec("SELECT EXTRACT(YEAR FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS y");
            int year = req.url_params.get("year") ? std::atoi(req.url_params.get("year")) : now_y[0]["y"].as<int>();
            auto data = riderx::services::compute_yearly_tracker(tx, claims->user_id, year);
            tx.commit();
            return riderx::middleware::json_res(200, data);
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Could not compute yearly expenditure."}});
        }
    });

    CROW_ROUTE(app, "/api/wallet/reports/monthly").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto now_ym = tx.exec(
                "SELECT EXTRACT(YEAR FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS y, "
                "EXTRACT(MONTH FROM NOW() AT TIME ZONE 'Asia/Kolkata')::int AS m"
            );
            int year = req.url_params.get("year") ? std::atoi(req.url_params.get("year")) : now_ym[0]["y"].as<int>();
            int month = req.url_params.get("month") ? std::atoi(req.url_params.get("month")) : now_ym[0]["m"].as<int>();
            std::string fmt = req.url_params.get("format") ? riderx::validators::to_lower(req.url_params.get("format")) : "csv";

            auto data = riderx::services::compute_monthly_tracker(tx, claims->user_id, year, month);
            tx.commit();

            if (fmt == "json") {
                return riderx::middleware::json_res(200, data);
            }
            std::string csv = riderx::services::format_monthly_report_csv(data);
            crow::response res(200, csv);
            res.set_header("Content-Type", "text/csv; charset=utf-8");
            std::string fname = "riderx-expense-" + std::to_string(year) + "-" + (month < 10 ? "0" : "") + std::to_string(month) + ".csv";
            res.set_header("Content-Disposition", "attachment; filename=\"" + fname + "\"");
            return res;
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Could not export monthly report."}});
        }
    });

    // ======================== PROMOTIONAL CAMPAIGNS & WITHDRAWAL ASSESSMENT ========================
    CROW_ROUTE(app, "/api/wallet/promos").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto camps = tx.exec(
            "SELECT c.id, c.code, c.title, c.reward_type, c.amount_paise, c.valid_days, c.eligibility_note, "
            "c.max_uses, c.used_count, COALESCE(c.expires_at::text, '') AS exp, "
            "(EXISTS (SELECT 1 FROM promo_redemptions r WHERE r.campaign_id = c.id AND r.user_id = $1)) AS redeemed "
            "FROM promo_campaigns c WHERE c.is_active = TRUE AND (c.expires_at IS NULL OR c.expires_at > NOW()) "
            "ORDER BY c.id DESC",
            pqxx::params{claims->user_id}
        );
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& c : camps) {
            arr.push_back({
                {"id", c["id"].as<int>()},
                {"code", c["code"].as<std::string>()},
                {"title", c["title"].as<std::string>()},
                {"reward_type", c["reward_type"].as<std::string>()},
                {"amount_inr", riderx::services::paise_to_inr(c["amount_paise"].as<int64_t>())},
                {"valid_days", c["valid_days"].as<int>()},
                {"eligibility_note", c["eligibility_note"].as<std::string>()},
                {"redeemed", c["redeemed"].as<bool>()},
                {"expires_at", c["exp"].as<std::string>()}
            });
        }
        tx.commit();
        return riderx::middleware::json_res(200, {{"campaigns", arr}});
    });

    CROW_ROUTE(app, "/api/wallet/promos/claim").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (!ctx.rate_limiter.allow("promo_claim:" + std::to_string(claims->user_id), 10, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many promo claim attempts."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string code = riderx::validators::trim(body.at("code").get<std::string>());
            for (char& ch : code) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto c = tx.exec(
                "SELECT id, title, reward_type, amount_paise, valid_days, max_uses, used_count, "
                "is_active, (expires_at IS NOT NULL AND expires_at <= NOW()) AS is_expired "
                "FROM promo_campaigns WHERE UPPER(code) = $1 FOR UPDATE",
                pqxx::params{code}
            );
            if (c.empty() || !c[0]["is_active"].as<bool>() || c[0]["is_expired"].as<bool>()) {
                return riderx::middleware::json_res(404, {{"error", "Promo campaign code is invalid or expired."}});
            }
            int cid = c[0]["id"].as<int>();
            if (c[0]["used_count"].as<int>() >= c[0]["max_uses"].as<int>()) {
                return riderx::middleware::json_res(400, {{"error", "Promo campaign redemption limit reached."}});
            }
            auto prev = tx.exec("SELECT id FROM promo_redemptions WHERE campaign_id = $1 AND user_id = $2", pqxx::params{cid, claims->user_id});
            if (!prev.empty()) {
                return riderx::middleware::json_res(409, {{"error", "Promo campaign already claimed for this account."}, {"code", "DUPLICATE_PROMO_CLAIM"}});
            }

            if (c[0]["reward_type"].as<std::string>() == "FIRST_RIDE") {
                auto rides = tx.exec(
                    "SELECT COUNT(*) AS cnt FROM bookings b JOIN passengers p ON p.id = b.passenger_id "
                    "WHERE p.user_id = $1 AND b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED')",
                    pqxx::params{claims->user_id}
                );
                if (rides[0]["cnt"].as<int>() < 1) {
                    return riderx::middleware::json_res(400, {{"error", "Complete at least 1 ride to unlock this FIRST_RIDE reward."}});
                }
            }

            int64_t amt_p = c[0]["amount_paise"].as<int64_t>();
            int days = c[0]["valid_days"].as<int>();
            auto pr = riderx::services::credit_promo_paise(
                tx, claims->user_id, amt_p, days,
                "Promo Campaign (" + code + "): " + c[0]["title"].as<std::string>(),
                "promo:" + std::to_string(cid) + ":" + std::to_string(claims->user_id)
            );
            if (!pr.ok) return riderx::middleware::json_res(400, {{"error", pr.error}});

            tx.exec(
                "INSERT INTO promo_redemptions (campaign_id, user_id, wallet_tx_id, amount_paise) VALUES ($1,$2,$3,$4)",
                pqxx::params{cid, claims->user_id, pr.tx_id, amt_p}
            );
            tx.exec("UPDATE promo_campaigns SET used_count = used_count + 1 WHERE id = $1", pqxx::params{cid});
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"ok", true},
                {"promo_balance_paise", pr.promo_balance_paise},
                {"promo_balance", riderx::services::paise_to_inr(pr.promo_balance_paise)},
                {"credited_inr", riderx::services::paise_to_inr(amt_p)}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Promo claim failed: ") + ex.what()}});
        }
    });

    CROW_ROUTE(app, "/api/wallet/withdrawals").methods(crow::HTTPMethod::Get, crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        if (!ctx.config.withdrawals_enabled) {
            return riderx::middleware::json_res(403, {
                {"enabled", false},
                {"code", "WITHDRAWALS_DISABLED_REGULATORY"},
                {"error", "Customer wallet withdrawals are disabled under RBI PPI compliance and Razorpay Standard Checkout constraints."},
                {"assessment", {
                    {"provider_capability", "Razorpay Standard Checkout supports inbound collection only; outbound bank payouts require RazorpayX Payouts + full PPI/KYC onboarding."},
                    {"regulatory_rule", "Closed/semi-closed wallet cash-out requires explicit KYC bank verification and RBI PPI authorization."}
                }}
            });
        }
        return riderx::middleware::json_res(501, {{"error", "Controlled payout adapter not yet attached."}});
    });

    // ======================== ADMIN FINANCIAL CONTROLS ========================
    CROW_ROUTE(app, "/api/admin/wallet/transactions").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "payments:monitor");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            std::string search = req.url_params.get("search") ? riderx::validators::to_lower(riderx::validators::trim(req.url_params.get("search"))) : "";
            std::string cat = req.url_params.get("category") ? riderx::validators::to_lower(req.url_params.get("category")) : "all";
            std::string st = req.url_params.get("status") ? riderx::validators::to_lower(req.url_params.get("status")) : "all";

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto txs = tx.exec(
                "SELECT wt.id, wt.tx_type, wt.category, wt.balance_bucket, wt.payment_method, wt.status, wt.amount_paise, "
                "wt.balance_after_paise, wt.description, wt.gateway_ref, wt.created_at, "
                "u.id AS user_id, u.full_name AS user_name, u.email AS user_email, COALESCE(b.booking_code, '') AS booking_code "
                "FROM wallet_transactions wt "
                "JOIN wallets w ON w.id = wt.wallet_id "
                "JOIN users u ON u.id = w.user_id "
                "LEFT JOIN bookings b ON b.id = wt.booking_id "
                "ORDER BY wt.created_at DESC, wt.id DESC LIMIT 200"
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& t : txs) {
                std::string tcat = t["category"].as<std::string>();
                std::string tst = t["status"].as<std::string>();
                if (cat != "all" && tcat != cat) continue;
                if (st != "all" && tst != st) continue;

                std::string uname = riderx::validators::to_lower(t["user_name"].as<std::string>());
                std::string uemail = riderx::validators::to_lower(t["user_email"].as<std::string>());
                std::string gref = riderx::validators::to_lower(t["gateway_ref"].as<std::string>());
                std::string txstr = "tx-" + std::to_string(t["id"].as<int>());
                std::string uidstr = std::to_string(t["user_id"].as<int>());
                if (!search.empty() && uname.find(search) == std::string::npos &&
                    uemail.find(search) == std::string::npos && gref.find(search) == std::string::npos &&
                    txstr.find(search) == std::string::npos && uidstr != search) {
                    continue;
                }
                arr.push_back({
                    {"id", t["id"].as<int>()},
                    {"user_id", t["user_id"].as<int>()},
                    {"user_name", t["user_name"].as<std::string>()},
                    {"user_email", t["user_email"].as<std::string>()},
                    {"tx_type", t["tx_type"].as<std::string>()},
                    {"category", tcat},
                    {"balance_bucket", t["balance_bucket"].as<std::string>()},
                    {"payment_method", t["payment_method"].as<std::string>()},
                    {"status", tst},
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

    CROW_ROUTE(app, "/api/admin/promos").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "payments:monitor");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto rows = tx.exec("SELECT id, code, title, reward_type, amount_paise, valid_days, max_uses, used_count, is_active, created_at FROM promo_campaigns ORDER BY id DESC");
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& r : rows) {
            arr.push_back({
                {"id", r["id"].as<int>()},
                {"code", r["code"].as<std::string>()},
                {"title", r["title"].as<std::string>()},
                {"reward_type", r["reward_type"].as<std::string>()},
                {"amount_inr", riderx::services::paise_to_inr(r["amount_paise"].as<int64_t>())},
                {"valid_days", r["valid_days"].as<int>()},
                {"max_uses", r["max_uses"].as<int>()},
                {"used_count", r["used_count"].as<int>()},
                {"is_active", r["is_active"].as<bool>()},
                {"created_at", r["created_at"].as<std::string>()}
            });
        }
        tx.commit();
        return riderx::middleware::json_res(200, {{"campaigns", arr}});
    });

    CROW_ROUTE(app, "/api/admin/promos").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "finance:sensitive", 300);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string code = riderx::validators::trim(body.at("code").get<std::string>());
            for (char& ch : code) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
            std::string title = riderx::validators::trim(body.at("title").get<std::string>());
            std::string rtype = body.value("reward_type", "CAMPAIGN");
            int64_t amt_p = riderx::services::inr_to_paise(body.at("amount").get<double>());
            int days = body.value("valid_days", 30);
            int max_uses = body.value("max_uses", 500);
            std::string note = riderx::validators::trim(body.value("eligibility_note", ""));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto ins = tx.exec(
                "INSERT INTO promo_campaigns (code, title, reward_type, amount_paise, valid_days, max_uses, eligibility_note, created_by_user_id) "
                "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
                pqxx::params{code, title, rtype, amt_p, days, max_uses, note, auth.admin->user_id}
            );
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "PROMO_CAMPAIGN_CREATED", "promo_campaign", code,
                {{"amount_paise", amt_p}, {"reward_type", rtype}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(201, {{"id", ins[0]["id"].as<int>()}, {"code", code}});
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Could not create promo campaign: ") + ex.what()}});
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
                "FROM wallets w JOIN users u ON u.id = w.user_id LEFT JOIN wallet_transactions wt ON wt.wallet_id = w.id "
                "GROUP BY w.id, w.user_id, u.email, w.balance_paise ORDER BY w.id ASC"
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
            auto gw_summary = tx.exec("SELECT status, COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS total_paise FROM wallet_recharges GROUP BY status");
            nlohmann::json gw_obj = nlohmann::json::object();
            for (const auto& g : gw_summary) {
                gw_obj[g["status"].as<std::string>()] = {{"count", g["cnt"].as<int>()}, {"total_inr", riderx::services::paise_to_inr(g["total_paise"].as<int64_t>())}};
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
            if (reason.size() < 5) return riderx::middleware::json_res(400, {{"error", "Audit reason (at least 5 characters) is mandatory."}});
            int64_t amt_paise = riderx::services::inr_to_paise(amount_inr);
            if (amt_paise <= 0 || amt_paise > 5000000) return riderx::middleware::json_res(400, {{"error", "Adjustment amount must be between INR 0.01 and INR 50,000."}});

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
                    {{"admin_user_id", auth.admin->user_id}, {"reason", reason}}, "system"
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
                {"ok", true}, {"tx_id", res.tx_id},
                {"balance", riderx::services::paise_to_inr(res.balance_paise)}, {"balance_paise", res.balance_paise},
                {"promo_balance", riderx::services::paise_to_inr(res.promo_balance_paise)}, {"promo_balance_paise", res.promo_balance_paise}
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
            if (reason.size() < 5) return riderx::middleware::json_res(400, {{"error", "Refund reason (at least 5 characters) required."}});

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec(
                "SELECT b.id, b.booking_code, pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            auto existing_ref = tx.exec("SELECT id FROM refunds WHERE booking_id = $1", pqxx::params{booking_id});
            if (!existing_ref.empty()) {
                return riderx::middleware::json_res(409, {{"error", "Refund already processed for this booking."}, {"code", "DUPLICATE_REFUND_PREVENTED"}});
            }

            auto pay = tx.exec(
                "SELECT id, method, amount_paise, cash_applied_paise, amount FROM payments WHERE booking_id = $1 AND status = 'completed' FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (pay.empty()) return riderx::middleware::json_res(400, {{"error", "No completed payment found to refund."}});

            int pay_id = pay[0]["id"].as<int>();
            int pas_uid = cur[0]["passenger_user_id"].as<int>();
            std::string bcode = cur[0]["booking_code"].as<std::string>();
            int64_t refund_paise = pay[0]["cash_applied_paise"].as<int64_t>() > 0
                ? pay[0]["cash_applied_paise"].as<int64_t>()
                : (pay[0]["amount_paise"].as<int64_t>() > 0 ? pay[0]["amount_paise"].as<int64_t>() : riderx::services::inr_to_paise(pay[0]["amount"].as<double>()));

            auto lw = riderx::services::lock_and_sync_wallet(tx, pas_uid);
            auto ref_ins = tx.exec(
                "INSERT INTO refunds (booking_id, payment_id, wallet_id, amount_paise, policy_applied, status, refund_route, reason, initiated_by_user_id, completed_at) "
                "VALUES ($1, $2, $3, $4, 'ADMIN_OVERRIDE_REFUND', 'SUCCESSFUL', 'wallet', $5, $6, NOW()) RETURNING id",
                pqxx::params{booking_id, pay_id, lw.wallet_id, refund_paise, reason, auth.admin->user_id}
            );
            int ref_id = ref_ins[0]["id"].as<int>();

            auto wres = riderx::services::credit_wallet_cash_paise(
                tx, pas_uid, refund_paise, "refund", "refund",
                "Admin Approved Refund (" + bcode + "): " + reason,
                "REF-" + bcode, booking_id, pay_id, std::nullopt, ref_id,
                "refund:booking:" + std::to_string(booking_id),
                nlohmann::json::object(), "wallet"
            );
            if (!wres.ok) return riderx::middleware::json_res(400, {{"error", wres.error}});

            tx.exec("UPDATE payments SET status = 'refunded' WHERE id = $1", pqxx::params{pay_id});
            tx.exec("UPDATE bookings SET payment_status = 'refunded', updated_at = NOW() WHERE id = $1", pqxx::params{booking_id});

            riderx::repositories::create_notification(
                tx, pas_uid, booking_id, "ADMIN_REFUND_CREDITED",
                "Refund Credited: " + bcode,
                "Admin approved refund for booking " + bcode + " has been added to your Wallet."
            );
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_REFUND_ISSUED", "booking", std::to_string(booking_id),
                {{"booking_code", bcode}, {"payment_id", pay_id}, {"refund_paise", refund_paise}, {"reason", reason}},
                riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"ok", true}, {"refund_id", ref_id},
                {"refund_paise", refund_paise}, {"refund_inr", riderx::services::paise_to_inr(refund_paise)},
                {"wallet_balance_paise", wres.balance_paise}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Admin refund failed: ") + ex.what()}});
        }
    });
}

} // namespace riderx::controllers
