#pragma once

#include <cstdint>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

#include "../config/env.hpp"
#include "../repositories/booking_repo.hpp"
#include "../security/crypto.hpp"
#include "payment_provider.hpp"
#include "wallet_service.hpp"

namespace riderx::services {

struct BookingCheckoutResponse {
    bool ok = false;
    int http_status = 200;
    nlohmann::json body;
};

/**
 * Shared atomic payment execution reused identically by `/api/rides/<id>/pay` and `/api/wallet/pay`.
 */
inline BookingCheckoutResponse execute_booking_payment(
    pqxx::work& tx,
    const riderx::config::AppConfig& cfg,
    int actor_user_id,
    const std::string& actor_role,
    int booking_id,
    const std::string& method,
    const std::string& timing,
    const std::string& upi_id,
    const std::string& idem_key
) {
    if (!idem_key.empty()) {
        auto prev_p = tx.exec("SELECT id, transaction_ref, status, cash_applied_paise, promo_applied_paise FROM payments WHERE idempotency_key = $1", pqxx::params{idem_key});
        if (!prev_p.empty()) {
            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            auto lw = lock_and_sync_wallet(tx, actor_user_id);
            return {true, 200, {
                {"idempotent_replay", true},
                {"payment_id", prev_p[0]["id"].as<int>()},
                {"transaction_ref", prev_p[0]["transaction_ref"].as<std::string>()},
                {"provider_status", prev_p[0]["status"].as<std::string>()},
                {"payment_status", prev_p[0]["status"].as<std::string>()},
                {"cash_applied_paise", prev_p[0]["cash_applied_paise"].as<int64_t>()},
                {"promo_applied_paise", prev_p[0]["promo_applied_paise"].as<int64_t>()},
                {"wallet_balance_after_paise", lw.balance_paise},
                {"ride", riderx::repositories::row_to_booking_json(full[0])}
            }};
        }
    }

    auto cur = tx.exec(
        "SELECT b.passenger_id, b.booking_code, b.final_fare, b.status, b.payment_status, pu.id AS passenger_user_id "
        "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
        "WHERE b.id = $1 FOR UPDATE",
        pqxx::params{booking_id}
    );
    if (cur.empty()) {
        return {false, 404, {{"error", "Booking not found."}}};
    }

    int pas_uid = cur[0]["passenger_user_id"].as<int>();
    if (actor_role != "admin" && actor_user_id != pas_uid) {
        return {false, 403, {{"error", "Forbidden: cannot pay for another passenger's ride."}}};
    }
    std::string st = cur[0]["status"].as<std::string>();
    if (st == "CANCELLED" || st == "REJECTED" || st == "EXPIRED") {
        return {false, 400, {{"error", "Cannot pay for a closed/cancelled booking."}}};
    }
    if (cur[0]["payment_status"].as<std::string>() == "paid") {
        return {false, 409, {{"error", "Booking is already paid."}}};
    }

    double amt = cur[0]["final_fare"].as<double>();
    int64_t amt_paise = inr_to_paise(amt);
    std::string bcode = cur[0]["booking_code"].as<std::string>();
    int passenger_id = cur[0]["passenger_id"].as<int>();

    auto pay_ins = tx.exec(
        "INSERT INTO payments (booking_id, passenger_id, amount, amount_paise, method, provider, payment_timing, upi_id, idempotency_key, transaction_ref, webhook_verified, status) "
        "VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,NULLIF($8,''),$9,FALSE,'initiated') RETURNING id",
        pqxx::params{booking_id, passenger_id, amt, amt_paise, method, timing, upi_id, idem_key, "INIT-" + bcode + "-" + riderx::security::random_hex(3)}
    );
    int payment_id = pay_ins[0]["id"].as<int>();

    auto provider = make_payment_provider(method);
    auto pr = provider->process(tx, pas_uid, booking_id, payment_id, bcode, amt, upi_id, cfg.payment_webhook_secret, idem_key);
    if (!pr.ok) {
        return {false, 400, {
            {"error", pr.error},
            {"code", method == "wallet" ? "INSUFFICIENT_WALLET_BALANCE" : "PAYMENT_FAILED"},
            {"shortfall_paise", pr.shortfall_paise},
            {"shortfall_inr", paise_to_inr(pr.shortfall_paise)},
            {"available_paise", pr.cash_balance_after_paise},
            {"available_inr", paise_to_inr(pr.cash_balance_after_paise)}
        }};
    }

    tx.exec(
        "UPDATE payments SET provider = $2, transaction_ref = $3, webhook_verified = $4, status = $5::text, "
        "cash_applied_paise = $6, promo_applied_paise = $7, "
        "paid_at = CASE WHEN $5::text='completed' THEN NOW() ELSE NULL END "
        "WHERE id = $1",
        pqxx::params{payment_id, pr.provider, pr.transaction_ref, pr.webhook_verified, pr.status, pr.cash_applied_paise, pr.promo_applied_paise}
    );

    if (pr.status == "completed") {
        std::string next_st = (st == "RIDE_COMPLETED") ? "PAYMENT_COMPLETED" : st;
        tx.exec("UPDATE bookings SET payment_status = 'paid', payment_timing = $2, status = $3, updated_at = NOW() WHERE id = $1",
                pqxx::params{booking_id, timing, next_st});
        if (next_st != st) {
            riderx::repositories::record_status_history(tx, booking_id, st, next_st, actor_user_id, "Payment settled");
        }
        riderx::repositories::create_notification(
            tx, pas_uid, booking_id, "PAYMENT_SETTLED",
            "Ride Payment Confirmed: " + bcode,
            "Paid via " + method + " (" + pr.transaction_ref + ")."
        );
    }

    auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
    return {true, 200, {
        {"payment_id", payment_id},
        {"transaction_ref", pr.transaction_ref},
        {"provider_status", pr.status},
        {"webhook_verified", pr.webhook_verified},
        {"cash_applied_paise", pr.cash_applied_paise},
        {"promo_applied_paise", pr.promo_applied_paise},
        {"wallet_balance_after_paise", pr.cash_balance_after_paise},
        {"wallet_balance_after", paise_to_inr(pr.cash_balance_after_paise)},
        {"ride", riderx::repositories::row_to_booking_json(full[0])}
    }};
}

} // namespace riderx::services
