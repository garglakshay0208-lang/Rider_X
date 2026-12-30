#pragma once

#include <nlohmann/json.hpp>
#include <optional>
#include <pqxx/pqxx>
#include <string>

#include "../config/env.hpp"
#include "../http_client.hpp"
#include "../utils/logger.hpp"

namespace riderx::services {

struct EmailDispatchResult {
    bool configured = false;
    bool delivered = false;
    std::string provider = "unconfigured";
    std::string error;
};

inline void record_auth_audit(
    pqxx::work& tx,
    std::optional<int> user_id,
    const std::string& email,
    const std::string& role,
    const std::string& event_type,
    bool success,
    const nlohmann::json& details = nlohmann::json::object(),
    const std::string& ip_address = ""
) {
    if (user_id.has_value()) {
        tx.exec(
            "INSERT INTO auth_audit_logs "
            "(user_id, email, user_role, event_type, success, details_json, ip_address) "
            "VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
            pqxx::params{*user_id, email, role, event_type, success, details.dump(), ip_address}
        );
    } else {
        tx.exec(
            "INSERT INTO auth_audit_logs "
            "(user_id, email, user_role, event_type, success, details_json, ip_address) "
            "VALUES (NULL, $1, $2, $3, $4, $5::jsonb, $6)",
            pqxx::params{email, role, event_type, success, details.dump(), ip_address}
        );
    }
}

inline std::string sanitize_email_header_val(std::string s) {
    std::string out;
    out.reserve(s.size());
    for (char c : s) {
        if (c != '\r' && c != '\n') out.push_back(c);
    }
    return out;
}

inline std::string extract_bare_email(const std::string& from_str) {
    auto lt = from_str.find('<');
    auto gt = from_str.find('>');
    if (lt != std::string::npos && gt != std::string::npos && gt > lt + 1) {
        return from_str.substr(lt + 1, gt - lt - 1);
    }
    return from_str;
}

inline void log_email_delivery(
    pqxx::work& tx,
    std::optional<int> user_id,
    const std::string& recipient,
    const std::string& category,
    const std::string& provider,
    const std::string& status,
    const std::string& err_msg
) {
    if (user_id.has_value()) {
        tx.exec(
            "INSERT INTO email_delivery_logs (user_id, recipient_email, category, provider, status, error_message) "
            "VALUES ($1, $2, $3, $4, $5, $6)",
            pqxx::params{*user_id, recipient, category, provider, status, err_msg.substr(0, 400)}
        );
    } else {
        tx.exec(
            "INSERT INTO email_delivery_logs (user_id, recipient_email, category, provider, status, error_message) "
            "VALUES (NULL, $1, $2, $3, $4, $5)",
            pqxx::params{recipient, category, provider, status, err_msg.substr(0, 400)}
        );
    }
}

inline EmailDispatchResult send_transactional_email(
    const riderx::config::AppConfig& cfg,
    pqxx::work& tx,
    std::optional<int> user_id,
    const std::string& raw_to_email,
    const std::string& category,
    const std::string& raw_subject,
    const std::string& text_body,
    const std::string& html_body
) {
    std::string to_email = sanitize_email_header_val(raw_to_email);
    std::string subject = sanitize_email_header_val(raw_subject);
    std::string from_addr = sanitize_email_header_val(cfg.email_from);

    if (!cfg.email_is_configured()) {
        log_email_delivery(tx, user_id, to_email, category, "unconfigured", "unconfigured",
                           "Email provider credentials not configured");
        riderx::logger::warn("email_provider_unconfigured", {{"category", category}, {"to", to_email}});
        return {false, false, "unconfigured", "Email delivery provider is not configured on the backend."};
    }

    riderx::http::HttpResult res;
    if (cfg.email_provider == "resend") {
        nlohmann::json payload = {
            {"from", from_addr},
            {"to", nlohmann::json::array({to_email})},
            {"subject", subject},
            {"text", text_body},
            {"html", html_body}
        };
        res = riderx::http::post_json_bearer("https://api.resend.com/emails", cfg.email_api_key, payload, 8);
    } else if (cfg.email_provider == "sendgrid") {
        std::string bare_from = extract_bare_email(from_addr);
        nlohmann::json payload = {
            {"personalizations", nlohmann::json::array({
                {{"to", nlohmann::json::array({{{"email", to_email}}})}}
            })},
            {"from", {{"email", bare_from}, {"name", "Rider X Security"}}},
            {"subject", subject},
            {"content", nlohmann::json::array({
                {{"type", "text/plain"}, {"value", text_body}},
                {{"type", "text/html"}, {"value", html_body}}
            })}
        };
        res = riderx::http::post_json_bearer("https://api.sendgrid.com/v3/mail/send", cfg.email_api_key, payload, 8);
    } else if (cfg.email_provider == "smtp") {
        std::string bare_from = extract_bare_email(from_addr);
        std::string boundary = "----=_RiderX_Boundary_9A2C";
        std::string raw_msg =
            "To: <" + to_email + ">\r\n"
            "From: " + from_addr + "\r\n"
            "Subject: " + subject + "\r\n"
            "MIME-Version: 1.0\r\n"
            "Content-Type: multipart/alternative; boundary=\"" + boundary + "\"\r\n\r\n"
            "--" + boundary + "\r\n"
            "Content-Type: text/plain; charset=UTF-8\r\n\r\n" +
            text_body + "\r\n\r\n"
            "--" + boundary + "\r\n"
            "Content-Type: text/html; charset=UTF-8\r\n\r\n" +
            html_body + "\r\n\r\n"
            "--" + boundary + "--\r\n";
        res = riderx::http::send_smtp_message(
            cfg.smtp_url, cfg.smtp_user, cfg.smtp_pass, bare_from, to_email, raw_msg, 10
        );
    } else if (cfg.email_provider == "test_webhook" && cfg.env != "production") {
        nlohmann::json payload = {
            {"category", category},
            {"from", from_addr},
            {"to", to_email},
            {"subject", subject},
            {"text", text_body},
            {"html", html_body}
        };
        res = riderx::http::post_json_bearer(cfg.email_test_webhook, cfg.email_api_key, payload, 5);
    }

    log_email_delivery(
        tx, user_id, to_email, category, cfg.email_provider,
        res.ok ? "delivered" : "failed", res.error
    );
    if (!res.ok) {
        riderx::logger::warn("email_delivery_failed", {{"provider", cfg.email_provider}, {"category", category}, {"error", res.error}});
    }
    return {true, res.ok, cfg.email_provider, res.error};
}

inline EmailDispatchResult send_password_reset_email(
    const riderx::config::AppConfig& cfg,
    pqxx::work& tx,
    int user_id,
    const std::string& to_email,
    const std::string& full_name,
    const std::string& raw_token
) {
    std::string reset_url = cfg.app_base_url + "/reset-password?token=" + raw_token;
    std::string text =
        "Hi " + full_name + ",\n\n"
        "A password reset was requested for your Rider X account.\n"
        "Use this single-use link within 20 minutes to choose a new password:\n" +
        reset_url + "\n\n"
        "If you did not request this, you can safely ignore this email.\n";
    std::string html =
        "<p>Hi " + full_name + ",</p>"
        "<p>A password reset was requested for your <strong>Rider X</strong> account.</p>"
        "<p><a href=\"" + reset_url + "\">Reset Password (valid for 20 minutes)</a></p>"
        "<p>If the button does not open, copy this link:<br><code>" + reset_url + "</code></p>"
        "<p>If you did not request this change, ignore this message.</p>";
    return send_transactional_email(
        cfg, tx, user_id, to_email, "password_reset",
        "Rider X - Reset Your Password (Valid 20 Minutes)", text, html
    );
}

inline EmailDispatchResult send_email_verification_email(
    const riderx::config::AppConfig& cfg,
    pqxx::work& tx,
    int user_id,
    const std::string& to_email,
    const std::string& full_name,
    const std::string& raw_token
) {
    std::string verify_url = cfg.app_base_url + "/verify-email?token=" + raw_token;
    std::string text =
        "Hi " + full_name + ",\n\n"
        "Please verify your email address for your Rider X account (valid for 24 hours):\n" +
        verify_url + "\n\n"
        "If you did not create this account, please ignore this email.\n";
    std::string html =
        "<p>Hi " + full_name + ",</p>"
        "<p>Please verify your email address for your <strong>Rider X</strong> account.</p>"
        "<p><a href=\"" + verify_url + "\">Verify Email Address (valid 24 hours)</a></p>"
        "<p><code>" + verify_url + "</code></p>";
    return send_transactional_email(
        cfg, tx, user_id, to_email, "email_verification",
        "Rider X - Verify Your Email Address", text, html
    );
}

inline EmailDispatchResult send_mfa_recovery_email(
    const riderx::config::AppConfig& cfg,
    pqxx::work& tx,
    int user_id,
    const std::string& to_email,
    const std::string& full_name,
    const std::string& raw_token
) {
    std::string rec_url = cfg.app_base_url + "/auth/recovery?token=" + raw_token;
    std::string text =
        "Hi " + full_name + ",\n\n"
        "You requested Two-Step Verification device recovery after passing password and phone verification.\n"
        "Complete lost-device recovery within 15 minutes:\n" +
        rec_url + "\n\n"
        "If you did not request this, change your Rider X password immediately.\n";
    std::string html =
        "<p>Hi " + full_name + ",</p>"
        "<p>Two-Step Verification lost-device recovery was requested after password and phone verification.</p>"
        "<p><a href=\"" + rec_url + "\">Complete 2FA Device Recovery (valid 15 minutes)</a></p>"
        "<p><code>" + rec_url + "</code></p>";
    return send_transactional_email(
        cfg, tx, user_id, to_email, "mfa_recovery",
        "Rider X - Lost Authenticator Device Recovery Link", text, html
    );
}

} // namespace riderx::services
