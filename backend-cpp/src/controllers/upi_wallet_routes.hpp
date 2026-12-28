#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

#include "../middleware/http_middleware.hpp"
#include "../security/crypto.hpp"
#include "../services/wallet_service.hpp"
#include "../validators/validators.hpp"

namespace riderx::controllers {

inline nlohmann::json build_upi_wallet_response(
    pqxx::work& tx,
    const riderx::config::AppConfig& cfg,
    const std::string& upi_id
) {
    auto wres = tx.exec(
        "SELECT id, upi_id, holder_name, balance_paise, total_added_paise, total_spent_paise, created_at, updated_at "
        "FROM upi_wallets WHERE upi_id = $1",
        pqxx::params{upi_id}
    );
    if (wres.empty()) return nlohmann::json();

    int wid = wres[0]["id"].as<int>();
    int64_t bal_p = wres[0]["balance_paise"].as<int64_t>();
    int64_t add_p = wres[0]["total_added_paise"].as<int64_t>();
    int64_t spent_p = wres[0]["total_spent_paise"].as<int64_t>();

    auto txs = tx.exec(
        "SELECT id, upi_id, tx_type, status, amount_paise, balance_after_paise, order_id, payment_id, upi_intent_uri, description, created_at "
        "FROM upi_wallet_transactions WHERE upi_wallet_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50",
        pqxx::params{wid}
    );
    nlohmann::json arr = nlohmann::json::array();
    nlohmann::json pending_arr = nlohmann::json::array();
    for (const auto& t : txs) {
        int64_t ap = t["amount_paise"].as<int64_t>();
        int64_t ba = t["balance_after_paise"].as<int64_t>();
        std::string st = t["status"].as<std::string>();
        nlohmann::json item = {
            {"id", t["id"].as<int>()},
            {"upi_id", t["upi_id"].as<std::string>()},
            {"tx_type", t["tx_type"].as<std::string>()},
            {"status", st},
            {"amount", riderx::services::paise_to_inr(ap)},
            {"amount_paise", ap},
            {"balance_after", riderx::services::paise_to_inr(ba)},
            {"balance_after_paise", ba},
            {"order_id", t["order_id"].as<std::string>()},
            {"payment_id", t["payment_id"].as<std::string>()},
            {"upi_intent_uri", t["upi_intent_uri"].as<std::string>()},
            {"description", t["description"].as<std::string>()},
            {"created_at", t["created_at"].as<std::string>()}
        };
        arr.push_back(item);
        if (st == "pending" && !t["order_id"].as<std::string>().empty()) {
            pending_arr.push_back(item);
        }
    }

    bool gw_configured = (cfg.payment_mode != "disabled");
    std::string vpa = !cfg.merchant_upi_vpa.empty()
        ? cfg.merchant_upi_vpa
        : (cfg.payment_mode == "sandbox" ? "riderx.sandbox@okaxis" : "");
    std::string receive_qr_uri = vpa.empty()
        ? ("upi://pay?pa=" + upi_id + "&pn=RiderX%20UPI%20Wallet&cu=INR&tn=Wallet%20Topup")
        : ("upi://pay?pa=" + vpa + "&pn=RiderX%20UPI%20Wallet&cu=INR&tn=" + upi_id);

    return {
        {"wallet", {
            {"id", wid},
            {"upi_id", wres[0]["upi_id"].as<std::string>()},
            {"holder_name", wres[0]["holder_name"].as<std::string>()},
            {"balance", riderx::services::paise_to_inr(bal_p)},
            {"balance_paise", bal_p},
            {"total_added", riderx::services::paise_to_inr(add_p)},
            {"total_added_paise", add_p},
            {"total_spent", riderx::services::paise_to_inr(spent_p)},
            {"total_spent_paise", spent_p},
            {"receive_qr_uri", receive_qr_uri},
            {"created_at", wres[0]["created_at"].as<std::string>()},
            {"updated_at", wres[0]["updated_at"].as<std::string>()}
        }},
        {"gateway", {
            {"provider", cfg.razorpay_key_id.empty() ? "razorpay_sandbox" : "razorpay"},
            {"mode", cfg.payment_mode},
            {"configured", gw_configured},
            {"checkout_key_id", gw_configured ? cfg.razorpay_key_id : ""},
            {"presets_inr", {100, 500, 1000, 2000}}
        }},
        {"transactions", arr},
        {"pending_orders", pending_arr}
    };
}

inline crow::response handle_upi_wallet_settle(
    const crow::request& req,
    riderx::middleware::AppContext& ctx,
    bool is_sandbox_route
) {
    if (is_sandbox_route && ctx.config.payment_mode != "sandbox") {
        return riderx::middleware::json_res(403, {{"error", "Sandbox completion disabled outside sandbox mode."}, {"code", "SANDBOX_DISABLED"}});
    }
    try {
        auto body = nlohmann::json::parse(req.body);
        std::string order_id = riderx::validators::trim(body.at("order_id").get<std::string>());
        std::string outcome = riderx::validators::to_lower(riderx::validators::trim(body.value("outcome", is_sandbox_route ? "paid" : "verify")));
        std::string pay_id = riderx::validators::trim(body.value("payment_id", ""));
        std::string sig = riderx::validators::trim(body.value("signature", ""));

        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto r = tx.exec(
            "SELECT id, upi_wallet_id, upi_id, status, amount_paise "
            "FROM upi_wallet_transactions WHERE order_id = $1 FOR UPDATE",
            pqxx::params{order_id}
        );
        if (r.empty()) return riderx::middleware::json_res(404, {{"error", "UPI order not found."}});

        int wid = r[0]["upi_wallet_id"].as<int>();
        std::string upi_id = r[0]["upi_id"].as<std::string>();
        std::string cur_st = r[0]["status"].as<std::string>();
        int64_t amt_p = r[0]["amount_paise"].as<int64_t>();

        auto w = tx.exec("SELECT balance_paise FROM upi_wallets WHERE id = $1 FOR UPDATE", pqxx::params{wid});
        int64_t bal_p = w[0]["balance_paise"].as<int64_t>();

        if (cur_st == "completed") {
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"already_processed", true},
                {"status", "paid"},
                {"balance", riderx::services::paise_to_inr(bal_p)},
                {"balance_paise", bal_p}
            });
        }

        if (outcome == "failed" || outcome == "cancelled") {
            tx.exec(
                "UPDATE upi_wallet_transactions SET status = $2, description = $3 WHERE id = $1",
                pqxx::params{r[0]["id"].as<int>(), outcome, "UPI Recharge " + outcome + " (" + upi_id + ")"}
            );
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"status", outcome},
                {"balance", riderx::services::paise_to_inr(bal_p)},
                {"balance_paise", bal_p}
            });
        }

        std::string signing_secret = !ctx.config.razorpay_key_secret.empty()
            ? ctx.config.razorpay_key_secret
            : (ctx.config.payment_mode == "sandbox" ? ctx.config.razorpay_webhook_secret : "");

        if (is_sandbox_route) {
            pay_id = "pay_upi_sbx_" + riderx::security::random_hex(6);
            sig = !signing_secret.empty()
                ? riderx::services::hmac_sha256_hex_str(signing_secret, order_id + "|" + pay_id)
                : "";
        }

        if (signing_secret.empty() ||
            !riderx::services::verify_razorpay_payment_signature(signing_secret, order_id, pay_id, sig)) {
            tx.exec(
                "UPDATE upi_wallet_transactions SET status = 'failed', description = 'UPI signature verification failed' WHERE id = $1",
                pqxx::params{r[0]["id"].as<int>()}
            );
            tx.commit();
            return riderx::middleware::json_res(400, {
                {"error", "Invalid payment signature. Wallet balance unchanged."},
                {"code", "INVALID_PAYMENT_SIGNATURE"}
            });
        }

        int64_t next_bal = bal_p + amt_p;
        tx.exec(
            "UPDATE upi_wallets SET balance_paise = $2, total_added_paise = total_added_paise + $3, updated_at = NOW() WHERE id = $1",
            pqxx::params{wid, next_bal, amt_p}
        );
        tx.exec(
            "UPDATE upi_wallet_transactions SET status = 'completed', payment_id = $2, balance_after_paise = $3, "
            "description = $4 WHERE id = $1",
            pqxx::params{r[0]["id"].as<int>(), pay_id, next_bal, "Added via UPI (" + upi_id + " • " + pay_id + ")"}
        );
        tx.commit();
        return riderx::middleware::json_res(200, {
            {"already_processed", false},
            {"status", "paid"},
            {"payment_id", pay_id},
            {"balance", riderx::services::paise_to_inr(next_bal)},
            {"balance_paise", next_bal}
        });
    } catch (const std::exception& ex) {
        return riderx::middleware::json_res(400, {{"error", std::string("UPI settlement failed: ") + ex.what()}});
    }
}

template <typename App>
void register_upi_wallet_routes(App& app, riderx::middleware::AppContext& ctx) {
    // 1. CREATE OR OPEN WALLET STRICTLY BY UPI ID (Starts at INR 0)
    CROW_ROUTE(app, "/api/upi-wallet/create").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string upi_id = riderx::validators::to_lower(riderx::validators::trim(body.at("upi_id").get<std::string>()));
            std::string holder_name = riderx::validators::trim(body.value("holder_name", ""));
            if (!riderx::validators::is_valid_upi(upi_id)) {
                return riderx::middleware::json_res(400, {
                    {"error", "Enter a valid UPI ID (example: rahul@okicici)."},
                    {"code", "INVALID_UPI_ID"}
                });
            }
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto ins = tx.exec(
                "INSERT INTO upi_wallets (upi_id, holder_name, balance_paise, total_added_paise, total_spent_paise) "
                "VALUES ($1, $2, 0, 0, 0) ON CONFLICT (upi_id) DO NOTHING RETURNING id",
                pqxx::params{upi_id, holder_name}
            );
            bool created = !ins.empty();
            if (!created && !holder_name.empty()) {
                tx.exec(
                    "UPDATE upi_wallets SET holder_name = CASE WHEN holder_name='' THEN $2 ELSE holder_name END, updated_at = NOW() WHERE upi_id = $1",
                    pqxx::params{upi_id, holder_name}
                );
            }
            auto payload = build_upi_wallet_response(tx, ctx.config, upi_id);
            tx.commit();
            payload["created"] = created;
            return riderx::middleware::json_res(created ? 201 : 200, payload);
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Could not create UPI wallet: ") + ex.what()}});
        }
    });

    // 2. GET WALLET DETAILS FOR UPI ID
    CROW_ROUTE(app, "/api/upi-wallet").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        try {
            const char* q = req.url_params.get("upi_id");
            std::string upi_id = q ? riderx::validators::to_lower(riderx::validators::trim(q)) : "";
            if (!riderx::validators::is_valid_upi(upi_id)) {
                return riderx::middleware::json_res(400, {
                    {"error", "Valid upi_id query parameter is required."},
                    {"code", "INVALID_UPI_ID"}
                });
            }
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto payload = build_upi_wallet_response(tx, ctx.config, upi_id);
            tx.commit();
            if (payload.is_null()) {
                return riderx::middleware::json_res(404, {
                    {"error", "No wallet found for this UPI ID. Create one first."},
                    {"code", "UPI_WALLET_NOT_FOUND"}
                });
            }
            return riderx::middleware::json_res(200, payload);
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Could not load UPI wallet: ") + ex.what()}});
        }
    });

    // 3. INITIATE ADD MONEY TO UPI ID WALLET (Generates Order + QR/Intent)
    CROW_ROUTE(app, "/api/upi-wallet/recharges").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        if (ctx.config.payment_mode == "disabled") {
            return riderx::middleware::json_res(503, {
                {"error", "Payment gateway credentials are not configured on this backend."},
                {"code", "GATEWAY_NOT_CONFIGURED"}
            });
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string upi_id = riderx::validators::to_lower(riderx::validators::trim(body.at("upi_id").get<std::string>()));
            double amt_inr = body.at("amount").get<double>();
            int64_t amt_p = riderx::services::inr_to_paise(amt_inr);
            if (!riderx::validators::is_valid_upi(upi_id)) {
                return riderx::middleware::json_res(400, {{"error", "Enter a valid UPI ID."}, {"code", "INVALID_UPI_ID"}});
            }
            if (amt_p < 100 || amt_p > 5000000) {
                return riderx::middleware::json_res(400, {{"error", "Amount must be between INR 1 and INR 50,000."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto wres = tx.exec("SELECT id, balance_paise FROM upi_wallets WHERE upi_id = $1 FOR UPDATE", pqxx::params{upi_id});
            if (wres.empty()) {
                return riderx::middleware::json_res(404, {{"error", "Create the UPI wallet first."}, {"code", "UPI_WALLET_NOT_FOUND"}});
            }
            int wid = wres[0]["id"].as<int>();
            int64_t cur_bal = wres[0]["balance_paise"].as<int64_t>();

            std::string order_id = "order_rx_upi_" + riderx::security::random_hex(6);
            std::string vpa = !ctx.config.merchant_upi_vpa.empty()
                ? ctx.config.merchant_upi_vpa
                : (ctx.config.payment_mode == "sandbox" ? "riderx.sandbox@okaxis" : upi_id);
            std::string amt_s = std::to_string(riderx::services::paise_to_inr(amt_p));
            amt_s = amt_s.substr(0, amt_s.find('.') + 3);
            std::string upi_uri = "upi://pay?pa=" + vpa + "&pn=RiderX%20UPI%20Wallet&am=" + amt_s + "&cu=INR&tr=" + order_id + "&tn=Topup%20" + upi_id;

            auto ins = tx.exec(
                "INSERT INTO upi_wallet_transactions "
                "(upi_wallet_id, upi_id, tx_type, status, amount_paise, balance_after_paise, order_id, upi_intent_uri, description) "
                "VALUES ($1, $2, 'topup', 'pending', $3, $4, $5, $6, $7) RETURNING id, created_at",
                pqxx::params{wid, upi_id, amt_p, cur_bal, order_id, upi_uri, "UPI Recharge Pending (" + upi_id + ")"}
            );
            tx.commit();
            return riderx::middleware::json_res(201, {
                {"tx_id", ins[0]["id"].as<int>()},
                {"upi_id", upi_id},
                {"order_id", order_id},
                {"amount", riderx::services::paise_to_inr(amt_p)},
                {"amount_paise", amt_p},
                {"upi_intent_uri", upi_uri},
                {"status", "pending"},
                {"mode", ctx.config.payment_mode},
                {"key_id", ctx.config.razorpay_key_id},
                {"created_at", ins[0]["created_at"].as<std::string>()}
            });
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("Could not start UPI recharge: ") + ex.what()}});
        }
    });

    // 4. POLL LIVE STATUS OF UPI WALLET ORDER
    CROW_ROUTE(app, "/api/upi-wallet/recharges/<string>/status").methods(crow::HTTPMethod::Get)([&](const crow::request&, const std::string& order_id) {
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto r = tx.exec(
                "SELECT t.upi_id, t.status, t.payment_id, w.balance_paise "
                "FROM upi_wallet_transactions t JOIN upi_wallets w ON w.id = t.upi_wallet_id "
                "WHERE t.order_id = $1",
                pqxx::params{order_id}
            );
            if (r.empty()) return riderx::middleware::json_res(404, {{"error", "UPI order not found."}});
            int64_t bal_p = r[0]["balance_paise"].as<int64_t>();
            std::string st = r[0]["status"].as<std::string>();
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"order_id", order_id},
                {"upi_id", r[0]["upi_id"].as<std::string>()},
                {"status", st == "completed" ? "paid" : st},
                {"payment_id", r[0]["payment_id"].as<std::string>()},
                {"balance", riderx::services::paise_to_inr(bal_p)},
                {"balance_paise", bal_p}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to check order status."}});
        }
    });

    // 5. VERIFY OR SANDBOX-COMPLETE UPI WALLET RECHARGE
    CROW_ROUTE(app, "/api/upi-wallet/recharges/verify").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return handle_upi_wallet_settle(req, ctx, false);
    });
    CROW_ROUTE(app, "/api/upi-wallet/recharges/sandbox-complete").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return handle_upi_wallet_settle(req, ctx, true);
    });

    // 6. PAY / DEDUCT FROM UPI ID WALLET
    CROW_ROUTE(app, "/api/upi-wallet/pay").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string upi_id = riderx::validators::to_lower(riderx::validators::trim(body.at("upi_id").get<std::string>()));
            double amt_inr = body.at("amount").get<double>();
            int64_t amt_p = riderx::services::inr_to_paise(amt_inr);
            std::string note = riderx::validators::trim(body.value("note", "Ride / UPI Wallet Payment"));
            if (!riderx::validators::is_valid_upi(upi_id)) {
                return riderx::middleware::json_res(400, {{"error", "Enter a valid UPI ID."}, {"code", "INVALID_UPI_ID"}});
            }
            if (amt_p <= 0 || amt_p > 5000000) {
                return riderx::middleware::json_res(400, {{"error", "Payment amount must be greater than INR 0."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto w = tx.exec("SELECT id, balance_paise FROM upi_wallets WHERE upi_id = $1 FOR UPDATE", pqxx::params{upi_id});
            if (w.empty()) {
                return riderx::middleware::json_res(404, {{"error", "UPI wallet not found."}, {"code", "UPI_WALLET_NOT_FOUND"}});
            }
            int wid = w[0]["id"].as<int>();
            int64_t bal_p = w[0]["balance_paise"].as<int64_t>();
            if (bal_p < amt_p) {
                int64_t sf = amt_p - bal_p;
                return riderx::middleware::json_res(400, {
                    {"error", "Insufficient UPI wallet balance (Shortfall: INR " + std::to_string(riderx::services::paise_to_inr(sf)).substr(0, std::to_string(riderx::services::paise_to_inr(sf)).find('.') + 3) + ")."},
                    {"code", "INSUFFICIENT_UPI_WALLET_BALANCE"},
                    {"shortfall_paise", sf},
                    {"shortfall_inr", riderx::services::paise_to_inr(sf)}
                });
            }
            int64_t next_bal = bal_p - amt_p;
            std::string pay_ref = "UPIW-" + riderx::security::random_hex(4);
            tx.exec(
                "UPDATE upi_wallets SET balance_paise = $2, total_spent_paise = total_spent_paise + $3, updated_at = NOW() WHERE id = $1",
                pqxx::params{wid, next_bal, amt_p}
            );
            tx.exec(
                "INSERT INTO upi_wallet_transactions (upi_wallet_id, upi_id, tx_type, status, amount_paise, balance_after_paise, payment_id, description) "
                "VALUES ($1, $2, 'debit', 'completed', $3, $4, $5, $6)",
                pqxx::params{wid, upi_id, amt_p, next_bal, pay_ref, note.empty() ? ("Paid from UPI Wallet (" + upi_id + ")") : note}
            );
            auto payload = build_upi_wallet_response(tx, ctx.config, upi_id);
            tx.commit();
            payload["payment_ref"] = pay_ref;
            return riderx::middleware::json_res(200, payload);
        } catch (const std::exception& ex) {
            return riderx::middleware::json_res(400, {{"error", std::string("UPI wallet payment failed: ") + ex.what()}});
        }
    });
}

} // namespace riderx::controllers
