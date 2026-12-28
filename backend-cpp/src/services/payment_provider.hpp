#pragma once

#include <cstdint>
#include <memory>
#include <optional>
#include <pqxx/pqxx>
#include <string>

#include "../security/crypto.hpp"
#include "wallet_ledger.hpp"

namespace riderx::services {

struct PaymentResult {
    bool ok = false;
    std::string provider;
    std::string status; // completed | initiated | failed
    std::string transaction_ref;
    bool webhook_verified = false;
    int64_t cash_applied_paise = 0;
    int64_t promo_applied_paise = 0;
    int64_t cash_balance_after_paise = 0;
    int64_t shortfall_paise = 0;
    std::string error;
};

class IPaymentProvider {
public:
    virtual ~IPaymentProvider() = default;
    virtual PaymentResult process(
        pqxx::work& tx,
        int passenger_user_id,
        int booking_id,
        int payment_id,
        const std::string& booking_code,
        double amount_inr,
        const std::string& upi_id,
        const std::string& webhook_secret,
        const std::string& idempotency_key
    ) = 0;
};

class CashPaymentProvider final : public IPaymentProvider {
public:
    PaymentResult process(
        pqxx::work&, int, int, int, const std::string& booking_code, double amount_inr,
        const std::string&, const std::string&, const std::string&
    ) override {
        return {
            true, "cash_ledger", "completed",
            "CASH-" + booking_code + "-" + riderx::security::random_hex(3),
            false, inr_to_paise(amount_inr), 0, 0, 0, ""
        };
    }
};

class WalletPaymentProvider final : public IPaymentProvider {
public:
    PaymentResult process(
        pqxx::work& tx,
        int passenger_user_id,
        int booking_id,
        int payment_id,
        const std::string& booking_code,
        double amount_inr,
        const std::string&,
        const std::string&,
        const std::string& idempotency_key
    ) override {
        int64_t fare_paise = inr_to_paise(amount_inr);
        std::string tx_ref = "WAL-" + booking_code + "-" + riderx::security::random_hex(4);
        auto debit = debit_wallet_for_ride(
            tx, passenger_user_id, booking_id, payment_id, fare_paise,
            "Ride fare settled via Rider X Wallet (" + booking_code + ")",
            tx_ref, idempotency_key
        );
        if (!debit.ok) {
            return {
                false, "riderx_wallet", "failed", "", false,
                debit.cash_applied_paise, debit.promo_applied_paise,
                debit.cash_balance_after_paise, debit.shortfall_paise, debit.error
            };
        }
        return {
            true, "riderx_wallet", "completed", tx_ref, true,
            debit.cash_applied_paise, debit.promo_applied_paise,
            debit.cash_balance_after_paise, 0, ""
        };
    }
};

/**
 * External UPI / Card Gateway adapter: initiates pending payment settled ONLY by HMAC-SHA256 webhook.
 */
class GatewayWebhookProvider final : public IPaymentProvider {
public:
    PaymentResult process(
        pqxx::work&, int, int, int, const std::string& booking_code, double amount_inr,
        const std::string& upi_id, const std::string&, const std::string&
    ) override {
        std::string ref = "GW-" + booking_code + "-" + riderx::security::random_hex(4);
        if (!upi_id.empty()) ref += "-UPI";
        return {
            true, "razorpay_upi", "initiated", ref, false,
            inr_to_paise(amount_inr), 0, 0, 0, ""
        };
    }
};

inline std::unique_ptr<IPaymentProvider> make_payment_provider(const std::string& method) {
    if (method == "wallet") return std::make_unique<WalletPaymentProvider>();
    if (method == "upi" || method == "card_gateway") return std::make_unique<GatewayWebhookProvider>();
    return std::make_unique<CashPaymentProvider>();
}

} // namespace riderx::services
