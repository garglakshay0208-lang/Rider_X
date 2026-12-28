#pragma once

#include <cstdint>
#include <nlohmann/json.hpp>
#include <optional>
#include <pqxx/pqxx>
#include <string>

#include "wallet_service.hpp"

namespace riderx::services {

struct LockedWallet {
    int wallet_id = 0;
    int user_id = 0;
    std::optional<int> passenger_id;
    int64_t balance_paise = 0;
    int64_t promo_balance_paise = 0;
    bool promo_active = false;
    std::string promo_expires_at;
    std::string currency = "INR";
};

/**
 * Ensures wallet row exists, locks it FOR UPDATE, syncs paise <-> numeric columns,
 * and expires promotional balance cleanly with a settled ledger record if past expiry.
 */
inline LockedWallet lock_and_sync_wallet(pqxx::work& tx, int user_id) {
    tx.exec(
        "INSERT INTO wallets (user_id, balance, balance_paise, promo_balance_paise) "
        "VALUES ($1, 0.00, 0, 0) ON CONFLICT (user_id) DO NOTHING",
        pqxx::params{user_id}
    );

    auto w = tx.exec(
        "SELECT w.id, w.user_id, w.balance_paise, w.promo_balance_paise, w.currency, "
        "p.id AS passenger_id, "
        "COALESCE(w.promo_expires_at::text, '') AS promo_exp_text, "
        "(w.promo_balance_paise > 0 AND (w.promo_expires_at IS NULL OR w.promo_expires_at > NOW())) AS promo_valid, "
        "(w.promo_balance_paise > 0 AND w.promo_expires_at IS NOT NULL AND w.promo_expires_at <= NOW()) AS promo_expired "
        "FROM wallets w LEFT JOIN passengers p ON p.user_id = w.user_id "
        "WHERE w.user_id = $1 FOR UPDATE OF w",
        pqxx::params{user_id}
    );

    LockedWallet lw;
    lw.wallet_id = w[0]["id"].as<int>();
    lw.user_id = w[0]["user_id"].as<int>();
    if (!w[0]["passenger_id"].is_null()) lw.passenger_id = w[0]["passenger_id"].as<int>();
    lw.balance_paise = w[0]["balance_paise"].as<int64_t>();
    lw.promo_balance_paise = w[0]["promo_balance_paise"].as<int64_t>();
    lw.currency = w[0]["currency"].as<std::string>();
    lw.promo_expires_at = w[0]["promo_exp_text"].as<std::string>();
    lw.promo_active = w[0]["promo_valid"].as<bool>();

    if (w[0]["promo_expired"].as<bool>() && lw.promo_balance_paise > 0) {
        int64_t expired_paise = lw.promo_balance_paise;
        lw.promo_balance_paise = 0;
        lw.promo_active = false;
        tx.exec(
            "UPDATE wallets SET promo_balance_paise = 0, updated_at = NOW() WHERE id = $1",
            pqxx::params{lw.wallet_id}
        );
        tx.exec(
            "INSERT INTO wallet_transactions "
            "(wallet_id, passenger_id, tx_type, category, balance_bucket, payment_method, status, amount, amount_paise, balance_after, balance_after_paise, description) "
            "VALUES ($1, $2, 'debit', 'promo_expiry', 'promo', 'promo', 'completed', $3, $4, 0.00, 0, 'Promotional credit expired')",
            pqxx::params{lw.wallet_id, lw.passenger_id, paise_to_inr(expired_paise), expired_paise}
        );
    }
    return lw;
}

struct LedgerWriteResult {
    bool ok = false;
    bool idempotent_replay = false;
    int tx_id = 0;
    int64_t balance_paise = 0;
    int64_t promo_balance_paise = 0;
    std::string error;
};

/**
 * Atomically credits passenger cash wallet in integer paise and records immutable ledger entry.
 */
inline LedgerWriteResult credit_wallet_cash_paise(
    pqxx::work& tx,
    int user_id,
    int64_t amount_paise,
    const std::string& tx_type,     // "credit" | "topup" | "refund"
    const std::string& category,    // "deposit" | "recharge" | "refund" | "admin_adjustment" | "credit"
    const std::string& description,
    const std::string& gateway_ref = "",
    std::optional<int> booking_id = std::nullopt,
    std::optional<int> payment_id = std::nullopt,
    std::optional<int> recharge_id = std::nullopt,
    std::optional<int> refund_id = std::nullopt,
    const std::string& idempotency_key = "",
    const nlohmann::json& metadata = nlohmann::json::object(),
    const std::string& payment_method = "wallet"
) {
    if (amount_paise <= 0) {
        return {false, false, 0, 0, 0, "Credit amount must be positive paise."};
    }

    if (!idempotency_key.empty()) {
        auto existing = tx.exec(
            "SELECT id, balance_after_paise FROM wallet_transactions WHERE idempotency_key = $1",
            pqxx::params{idempotency_key}
        );
        if (!existing.empty()) {
            auto lw = lock_and_sync_wallet(tx, user_id);
            return {true, true, existing[0]["id"].as<int>(), lw.balance_paise, lw.promo_balance_paise, ""};
        }
    }

    auto lw = lock_and_sync_wallet(tx, user_id);
    int64_t next_paise = lw.balance_paise + amount_paise;
    double next_inr = paise_to_inr(next_paise);

    tx.exec(
        "UPDATE wallets SET balance_paise = $2, balance = $3, updated_at = NOW() WHERE id = $1",
        pqxx::params{lw.wallet_id, next_paise, next_inr}
    );

    auto ins = tx.exec(
        "INSERT INTO wallet_transactions "
        "(wallet_id, passenger_id, booking_id, payment_id, recharge_id, refund_id, tx_type, category, balance_bucket, payment_method, status, "
        "amount, amount_paise, balance_after, balance_after_paise, description, gateway_ref, idempotency_key, metadata_json) "
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'cash', $9, 'completed', $10, $11, $12, $13, $14, $15, NULLIF($16,''), $17::jsonb) "
        "RETURNING id",
        pqxx::params{
            lw.wallet_id, lw.passenger_id,
            booking_id, payment_id, recharge_id, refund_id,
            tx_type, category, payment_method,
            paise_to_inr(amount_paise), amount_paise,
            next_inr, next_paise,
            description, gateway_ref, idempotency_key, metadata.dump()
        }
    );

    return {true, false, ins[0]["id"].as<int>(), next_paise, lw.promo_balance_paise, ""};
}

/**
 * Atomically debits cash (and optional admin adjustment / ride payment) in integer paise.
 */
inline LedgerWriteResult debit_wallet_cash_paise(
    pqxx::work& tx,
    int user_id,
    int64_t amount_paise,
    const std::string& category,
    const std::string& description,
    std::optional<int> booking_id = std::nullopt,
    std::optional<int> payment_id = std::nullopt,
    const std::string& gateway_ref = "",
    const std::string& idempotency_key = "",
    const nlohmann::json& metadata = nlohmann::json::object()
) {
    if (amount_paise <= 0) {
        return {false, false, 0, 0, 0, "Debit amount must be positive paise."};
    }

    if (!idempotency_key.empty()) {
        auto existing = tx.exec(
            "SELECT id, balance_after_paise FROM wallet_transactions WHERE idempotency_key = $1",
            pqxx::params{idempotency_key}
        );
        if (!existing.empty()) {
            auto lw = lock_and_sync_wallet(tx, user_id);
            return {true, true, existing[0]["id"].as<int>(), lw.balance_paise, lw.promo_balance_paise, ""};
        }
    }

    auto lw = lock_and_sync_wallet(tx, user_id);
    if (lw.balance_paise < amount_paise) {
        return {false, false, 0, lw.balance_paise, lw.promo_balance_paise, "Insufficient cash wallet balance."};
    }

    int64_t next_paise = lw.balance_paise - amount_paise;
    double next_inr = paise_to_inr(next_paise);

    tx.exec(
        "UPDATE wallets SET balance_paise = $2, balance = $3, updated_at = NOW() WHERE id = $1",
        pqxx::params{lw.wallet_id, next_paise, next_inr}
    );

    auto ins = tx.exec(
        "INSERT INTO wallet_transactions "
        "(wallet_id, passenger_id, booking_id, payment_id, tx_type, category, balance_bucket, payment_method, status, "
        "amount, amount_paise, balance_after, balance_after_paise, description, gateway_ref, idempotency_key, metadata_json) "
        "VALUES ($1, $2, $3, $4, 'debit', $5, 'cash', 'wallet', 'completed', $6, $7, $8, $9, $10, $11, NULLIF($12,''), $13::jsonb) "
        "RETURNING id",
        pqxx::params{
            lw.wallet_id, lw.passenger_id, booking_id, payment_id, category,
            paise_to_inr(amount_paise), amount_paise,
            next_inr, next_paise,
            description, gateway_ref, idempotency_key, metadata.dump()
        }
    );

    return {true, false, ins[0]["id"].as<int>(), next_paise, lw.promo_balance_paise, ""};
}

/**
 * Pays a ride fare from wallet using Promo (max 20%, unexpired) + Cash atomically under row lock.
 */
struct RideWalletDebitResult {
    bool ok = false;
    int64_t cash_applied_paise = 0;
    int64_t promo_applied_paise = 0;
    int64_t cash_balance_after_paise = 0;
    int64_t shortfall_paise = 0;
    std::string error;
};

inline RideWalletDebitResult debit_wallet_for_ride(
    pqxx::work& tx,
    int user_id,
    int booking_id,
    int payment_id,
    int64_t fare_paise,
    const std::string& description,
    const std::string& tx_ref,
    const std::string& idempotency_key = ""
) {
    auto lw = lock_and_sync_wallet(tx, user_id);
    auto split = compute_wallet_split(fare_paise, lw.balance_paise, lw.promo_balance_paise, lw.promo_active);
    if (!split.sufficient) {
        int64_t shortfall_p = std::max<int64_t>(0, split.cash_applied_paise - lw.balance_paise);
        std::string short_s = std::to_string(paise_to_inr(shortfall_p));
        short_s = short_s.substr(0, short_s.find('.') + 3);
        std::string bal_s = std::to_string(paise_to_inr(lw.balance_paise));
        bal_s = bal_s.substr(0, bal_s.find('.') + 3);
        return {
            false,
            split.cash_applied_paise,
            split.promo_applied_paise,
            lw.balance_paise,
            shortfall_p,
            "Insufficient wallet balance (Available INR " + bal_s + ", Shortfall INR " + short_s + "). Add money to wallet first."
        };
    }

    int64_t next_cash = lw.balance_paise - split.cash_applied_paise;
    int64_t next_promo = lw.promo_balance_paise - split.promo_applied_paise;

    tx.exec(
        "UPDATE wallets SET balance_paise = $2, balance = $3, promo_balance_paise = $4, updated_at = NOW() WHERE id = $1",
        pqxx::params{lw.wallet_id, next_cash, paise_to_inr(next_cash), next_promo}
    );

    if (split.cash_applied_paise > 0) {
        std::string cash_idem = idempotency_key.empty() ? "" : (idempotency_key + ":cash");
        nlohmann::json meta = {{"cash_paise", split.cash_applied_paise}, {"promo_paise", split.promo_applied_paise}};
        tx.exec(
            "INSERT INTO wallet_transactions "
            "(wallet_id, passenger_id, booking_id, payment_id, tx_type, category, balance_bucket, payment_method, status, "
            "amount, amount_paise, balance_after, balance_after_paise, description, gateway_ref, idempotency_key, metadata_json) "
            "VALUES ($1, $2, $3, $4, 'debit', 'ride_payment', 'cash', 'wallet', 'completed', $5, $6, $7, $8, $9, $10, NULLIF($11,''), $12::jsonb)",
            pqxx::params{
                lw.wallet_id, lw.passenger_id, booking_id, payment_id,
                paise_to_inr(split.cash_applied_paise), split.cash_applied_paise,
                paise_to_inr(next_cash), next_cash,
                description, tx_ref, cash_idem, meta.dump()
            }
        );
    }

    if (split.promo_applied_paise > 0) {
        std::string promo_idem = idempotency_key.empty() ? "" : (idempotency_key + ":promo");
        tx.exec(
            "INSERT INTO wallet_transactions "
            "(wallet_id, passenger_id, booking_id, payment_id, tx_type, category, balance_bucket, payment_method, status, "
            "amount, amount_paise, balance_after, balance_after_paise, description, gateway_ref, idempotency_key) "
            "VALUES ($1, $2, $3, $4, 'debit', 'ride_payment', 'promo', 'promo', 'completed', $5, $6, $7, $8, $9, $10, NULLIF($11,''))",
            pqxx::params{
                lw.wallet_id, lw.passenger_id, booking_id, payment_id,
                paise_to_inr(split.promo_applied_paise), split.promo_applied_paise,
                paise_to_inr(next_promo), next_promo,
                description + " (Promo Credit Applied)", tx_ref, promo_idem
            }
        );
    }

    return {true, split.cash_applied_paise, split.promo_applied_paise, next_cash, 0, ""};
}

/**
 * Credits promotional balance (separate from cash wallet) with explicit expiry window.
 */
inline LedgerWriteResult credit_promo_paise(
    pqxx::work& tx,
    int user_id,
    int64_t promo_paise,
    int valid_days,
    const std::string& description,
    const std::string& idempotency_key = ""
) {
    if (promo_paise <= 0) return {false, false, 0, 0, 0, "Promo amount must be positive."};
    auto lw = lock_and_sync_wallet(tx, user_id);
    int64_t next_promo = lw.promo_balance_paise + promo_paise;
    tx.exec(
        "UPDATE wallets SET promo_balance_paise = $2, "
        "promo_expires_at = NOW() + make_interval(days => $3), updated_at = NOW() WHERE id = $1",
        pqxx::params{lw.wallet_id, next_promo, std::max(1, valid_days)}
    );
    auto ins = tx.exec(
        "INSERT INTO wallet_transactions "
        "(wallet_id, passenger_id, tx_type, category, balance_bucket, payment_method, status, amount, amount_paise, balance_after, balance_after_paise, description, idempotency_key) "
        "VALUES ($1, $2, 'credit', 'promo_credit', 'promo', 'promo', 'completed', $3, $4, $5, $6, $7, NULLIF($8,'')) RETURNING id",
        pqxx::params{
            lw.wallet_id, lw.passenger_id,
            paise_to_inr(promo_paise), promo_paise,
            paise_to_inr(next_promo), next_promo,
            description, idempotency_key
        }
    );
    return {true, false, ins[0]["id"].as<int>(), lw.balance_paise, next_promo, ""};
}

/**
 * Settles a gateway recharge order (paid | failed | cancelled | expired) idempotently.
 */
struct RechargeSettleResult {
    bool ok = false;
    bool already_processed = false;
    int recharge_id = 0;
    int user_id = 0;
    std::string status;
    int64_t balance_paise = 0;
    std::string error;
};

inline RechargeSettleResult settle_recharge_order(
    pqxx::work& tx,
    const std::string& gateway_order_id,
    const std::string& gateway_payment_id,
    const std::string& gateway_signature,
    const std::string& target_status, // "paid" | "failed" | "cancelled" | "expired"
    const std::string& failure_reason = ""
) {
    auto r = tx.exec(
        "SELECT id, user_id, wallet_id, amount_paise, status, provider, payment_channel, upi_id "
        "FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE",
        pqxx::params{gateway_order_id}
    );
    if (r.empty()) {
        return {false, false, 0, 0, "", 0, "Recharge order not found."};
    }

    int rid = r[0]["id"].as<int>();
    int uid = r[0]["user_id"].as<int>();
    int wid = r[0]["wallet_id"].as<int>();
    int64_t amt_paise = r[0]["amount_paise"].as<int64_t>();
    std::string cur_status = r[0]["status"].as<std::string>();
    std::string pay_chan = r[0]["payment_channel"].as<std::string>();
    std::string upi_vpa = r[0]["upi_id"].as<std::string>();

    if (cur_status == "paid") {
        auto lw = lock_and_sync_wallet(tx, uid);
        return {true, true, rid, uid, "paid", lw.balance_paise, ""};
    }

    if (target_status == "paid") {
        tx.exec(
            "UPDATE wallet_recharges SET status = 'paid', gateway_payment_id = $2, gateway_signature = $3, "
            "verified_at = NOW(), updated_at = NOW() WHERE id = $1",
            pqxx::params{rid, gateway_payment_id, gateway_signature}
        );

        // Lock wallet and credit in integer paise
        auto lw = lock_and_sync_wallet(tx, uid);
        int64_t next_paise = lw.balance_paise + amt_paise;
        double next_inr = paise_to_inr(next_paise);
        tx.exec(
            "UPDATE wallets SET balance_paise = $2, balance = $3, updated_at = NOW() WHERE id = $1",
            pqxx::params{wid, next_paise, next_inr}
        );

        std::string gw_ref = gateway_payment_id.empty() ? gateway_order_id : gateway_payment_id;
        std::string settled_desc = !upi_vpa.empty()
            ? ("UPI Recharge Settled (" + upi_vpa + " • " + gw_ref + ")")
            : (pay_chan.rfind("upi", 0) == 0 ? ("UPI Recharge Settled (" + gw_ref + ")") : ("Wallet Recharge Settled (" + gw_ref + ")"));
        // Update matching pending transaction created during order initiation if present
        auto pending_tx = tx.exec(
            "SELECT id FROM wallet_transactions WHERE recharge_id = $1 AND status = 'pending' FOR UPDATE",
            pqxx::params{rid}
        );
        if (!pending_tx.empty()) {
            tx.exec(
                "UPDATE wallet_transactions SET status = 'completed', balance_after = $2, balance_after_paise = $3, "
                "gateway_ref = $4, description = $5 WHERE id = $1",
                pqxx::params{
                    pending_tx[0]["id"].as<int>(),
                    next_inr, next_paise, gw_ref,
                    settled_desc
                }
            );
        } else {
            tx.exec(
                "INSERT INTO wallet_transactions "
                "(wallet_id, recharge_id, tx_type, category, balance_bucket, status, amount, amount_paise, "
                "balance_after, balance_after_paise, description, gateway_ref, idempotency_key) "
                "VALUES ($1, $2, 'topup', 'recharge', 'cash', 'completed', $3, $4, $5, $6, $7, $8, $9)",
                pqxx::params{
                    wid, rid,
                    paise_to_inr(amt_paise), amt_paise,
                    next_inr, next_paise,
                    settled_desc,
                    gw_ref, "recharge:" + gateway_order_id
                }
            );
        }
        return {true, false, rid, uid, "paid", next_paise, ""};
    }

    // Terminal failure/cancel/expiry without crediting wallet
    std::string tx_status = (target_status == "cancelled" || target_status == "expired") ? "cancelled" : "failed";
    tx.exec(
        "UPDATE wallet_recharges SET status = $2, failure_reason = $3, updated_at = NOW() WHERE id = $1",
        pqxx::params{rid, target_status, failure_reason}
    );
    auto lw = lock_and_sync_wallet(tx, uid);
    auto pending_tx = tx.exec(
        "SELECT id FROM wallet_transactions WHERE recharge_id = $1 AND status = 'pending' FOR UPDATE",
        pqxx::params{rid}
    );
    if (!pending_tx.empty()) {
        std::string desc = "Wallet Recharge " + target_status + (failure_reason.empty() ? "" : (": " + failure_reason));
        tx.exec(
            "UPDATE wallet_transactions SET status = $2, balance_after = $3, balance_after_paise = $4, description = $5 WHERE id = $1",
            pqxx::params{
                pending_tx[0]["id"].as<int>(),
                tx_status, paise_to_inr(lw.balance_paise), lw.balance_paise,
                desc.substr(0, 195)
            }
        );
    }
    return {true, false, rid, uid, target_status, lw.balance_paise, ""};
}

} // namespace riderx::services
