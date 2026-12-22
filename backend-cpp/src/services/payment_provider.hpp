#pragma once

#include <memory>
#include <pqxx/pqxx>
#include <string>
#include "../security/crypto.hpp"

namespace riderx::services {

struct PaymentResult {
    bool ok = false;
    bool webhook_verified = false;
    std::string status = "initiated"; // initiated | completed | failed
    std::string provider = "cash_ledger";
    std::string transaction_ref;
    std::string error;
};

class IPaymentProvider {
public:
    virtual ~IPaymentProvider() = default;
    virtual PaymentResult process(
        pqxx::work& tx,
        int user_id,
        int booking_id,
        const std::string& booking_code,
        double amount,
        const std::string& upi_id,
        const std::string& webhook_secret
    ) = 0;
};

class CashPaymentProvider : public IPaymentProvider {
public:
    PaymentResult process(
        pqxx::work&,
        int,
        int,
        const std::string& booking_code,
        double,
        const std::string&,
        const std::string&
    ) override {
        PaymentResult res;
        res.ok = true;
        res.webhook_verified = false;
        res.status = "completed";
        res.provider = "cash_handover";
        res.transaction_ref = "CASH-" + booking_code + "-" + riderx::security::random_hex(2);
        return res;
    }
};

class WalletPaymentProvider : public IPaymentProvider {
public:
    PaymentResult process(
        pqxx::work& tx,
        int user_id,
        int booking_id,
        const std::string& booking_code,
        double amount,
        const std::string&,
        const std::string&
    ) override {
        PaymentResult res;
        res.provider = "riderx_wallet";

        auto w = tx.exec(
            "SELECT id, balance FROM wallets WHERE user_id = $1 FOR UPDATE",
            pqxx::params{user_id}
        );
        if (w.empty()) {
            res.error = "Wallet account not initialized.";
            return res;
        }
        int wallet_id = w[0]["id"].as<int>();
        double balance = w[0]["balance"].as<double>();
        if (balance < amount) {
            res.error = "Insufficient wallet balance for this ride.";
            return res;
        }

        double next_bal = balance - amount;
        tx.exec(
            "UPDATE wallets SET balance = $2, updated_at = NOW() WHERE id = $1",
            pqxx::params{wallet_id, next_bal}
        );
        tx.exec(
            "INSERT INTO wallet_transactions (wallet_id, booking_id, tx_type, amount, balance_after, description) "
            "VALUES ($1, $2, 'debit', $3, $4, $5)",
            pqxx::params{wallet_id, booking_id, amount, next_bal, "Ride payment for " + booking_code}
        );

        res.ok = true;
        res.webhook_verified = true;
        res.status = "completed";
        res.transaction_ref = "WLT-" + booking_code + "-" + riderx::security::random_hex(2);
        return res;
    }
};

class GatewayWebhookProvider : public IPaymentProvider {
public:
    PaymentResult process(
        pqxx::work&,
        int,
        int,
        const std::string& booking_code,
        double,
        const std::string&,
        const std::string& webhook_secret
    ) override {
        PaymentResult res;
        res.provider = "upi_gateway";
        if (webhook_secret.empty()) {
            // Never claim live UPI payment settled without configured gateway credentials + webhook callback
            res.ok = true;
            res.webhook_verified = false;
            res.status = "initiated";
            res.transaction_ref = "UPI-PENDING-" + booking_code + "-" + riderx::security::random_hex(2);
            return res;
        }
        res.ok = true;
        res.webhook_verified = false;
        res.status = "initiated";
        res.transaction_ref = "UPI-ORD-" + booking_code + "-" + riderx::security::random_hex(3);
        return res;
    }
};

inline std::unique_ptr<IPaymentProvider> make_payment_provider(const std::string& method) {
    if (method == "wallet") return std::make_unique<WalletPaymentProvider>();
    if (method == "upi" || method == "card_gateway") return std::make_unique<GatewayWebhookProvider>();
    return std::make_unique<CashPaymentProvider>();
}

} // namespace riderx::services
