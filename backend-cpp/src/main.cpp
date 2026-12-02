#include <crow.h>
#include <curl/curl.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "auth.hpp"
#include "db.hpp"
#include "http_client.hpp"

using json = nlohmann::json;

struct CORSMiddleware {
    struct context {};

    void before_handle(crow::request& req, crow::response& res, context&) {
        if (req.method == crow::HTTPMethod::Options) {
            res.code = 204;
            res.add_header("Access-Control-Allow-Origin", "*");
            res.add_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
            res.add_header("Access-Control-Allow-Headers", "Content-Type, Authorization");
            res.end();
        }
    }

    void after_handle(crow::request&, crow::response& res, context&) {
        res.add_header("Access-Control-Allow-Origin", "*");
        res.add_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        res.add_header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    }
};

static std::string ai_service_url() {
    const char* env = std::getenv("RIDERX_AI_URL");
    return (env && *env) ? std::string(env) : std::string("http://127.0.0.1:8011");
}

static std::string trim_ws(const std::string& s) {
    size_t start = s.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return "";
    size_t end = s.find_last_not_of(" \t\r\n");
    return s.substr(start, end - start + 1);
}

static std::string normalize_phone_10(const std::string& raw) {
    std::string digits;
    for (unsigned char ch : raw) {
        if (ch >= '0' && ch <= '9') digits.push_back(static_cast<char>(ch));
    }
    if (digits.size() > 10) {
        return digits.substr(digits.size() - 10);
    }
    return digits;
}

static crow::response json_res(int code, const json& body) {
    crow::response res(code, body.dump());
    res.add_header("Content-Type", "application/json");
    return res;
}

static std::optional<riderx::auth::TokenClaims> extract_auth(const crow::request& req) {
    std::string auth_hdr = req.get_header_value("Authorization");
    if (auth_hdr.rfind("Bearer ", 0) != 0) return std::nullopt;
    return riderx::auth::verify_jwt(auth_hdr.substr(7));
}

static std::string generate_otp() {
    static thread_local std::mt19937 rng(std::random_device{}());
    std::uniform_int_distribution<int> dist(1000, 9999);
    return std::to_string(dist(rng));
}

static std::string generate_reset_code_6() {
    static thread_local std::mt19937 rng(std::random_device{}());
    std::uniform_int_distribution<int> dist(100000, 999999);
    return std::to_string(dist(rng));
}

static std::string generate_booking_code() {
    static thread_local std::mt19937 rng(std::random_device{}());
    std::uniform_int_distribution<int> dist(10000, 99999);
    return "RX-" + std::to_string(dist(rng));
}

static double haversine_km(double lat1, double lng1, double lat2, double lng2) {
    constexpr double R = 6371.0;
    constexpr double PI = 3.14159265358979323846;
    double p1 = lat1 * PI / 180.0;
    double p2 = lat2 * PI / 180.0;
    double dp = (lat2 - lat1) * PI / 180.0;
    double dl = (lng2 - lng1) * PI / 180.0;
    double a = std::sin(dp / 2) * std::sin(dp / 2) +
               std::cos(p1) * std::cos(p2) * std::sin(dl / 2) * std::sin(dl / 2);
    return 2.0 * R * std::atan2(std::sqrt(a), std::sqrt(1.0 - a));
}

static json parse_json_col(const std::string& raw, const json& fallback) {
    if (raw.empty()) return fallback;
    try {
        return json::parse(raw);
    } catch (...) {
        return fallback;
    }
}

static json row_to_ride_json(pqxx::row_ref r) {
    json j = {
        {"id", r["id"].as<int>()},
        {"booking_code", r["booking_code"].as<std::string>()},
        {"passenger_id", r["passenger_id"].as<int>()},
        {"driver_id", r["driver_id"].is_null() ? json(nullptr) : json(r["driver_id"].as<int>())},
        {"vehicle_category_id", r["vehicle_category_id"].as<int>()},
        {"pickup_name", r["pickup_name"].as<std::string>()},
        {"pickup_lat", r["pickup_lat"].as<double>()},
        {"pickup_lng", r["pickup_lng"].as<double>()},
        {"drop_name", r["drop_name"].as<std::string>()},
        {"drop_lat", r["drop_lat"].as<double>()},
        {"drop_lng", r["drop_lng"].as<double>()},
        {"selected_route_name", r["selected_route_name"].as<std::string>()},
        {"route_type", r["route_type"].as<std::string>()},
        {"route_polyline", parse_json_col(r["route_polyline_json"].as<std::string>("[]"), json::array())},
        {"distance_km", r["distance_km"].as<double>()},
        {"estimated_duration_min", r["estimated_duration_min"].as<int>()},
        {"actual_duration_min", r["actual_duration_min"].as<int>(0)},
        {"traffic_level", r["traffic_level"].as<std::string>()},
        {"ai_confidence", r["ai_confidence"].as<double>(92.0)},
        {"ai_reason", r["ai_reason"].as<std::string>("")},
        {"estimated_fare", r["estimated_fare"].as<double>()},
        {"final_fare", r["final_fare"].as<double>()},
        {"status", r["status"].as<std::string>()},
        {"scheduled_at", r["scheduled_at"].is_null() ? json(nullptr) : json(r["scheduled_at"].as<std::string>())},
        {"otp_code", r["otp_code"].as<std::string>()},
        {"otp_verified", r["otp_verified"].as<bool>()},
        {"live_progress_pct", r["live_progress_pct"].as<int>(0)},
        {"current_lat", r["current_lat"].is_null() ? json(r["pickup_lat"].as<double>()) : json(r["current_lat"].as<double>())},
        {"current_lng", r["current_lng"].is_null() ? json(r["pickup_lng"].as<double>()) : json(r["current_lng"].as<double>())},
        {"cancel_reason", r["cancel_reason"].as<std::string>("")},
        {"payment_timing", r["payment_timing"].as<std::string>()},
        {"payment_status", r["payment_status"].as<std::string>()},
        {"created_at", r["created_at"].as<std::string>()},
        {"started_at", r["started_at"].is_null() ? json(nullptr) : json(r["started_at"].as<std::string>())},
        {"completed_at", r["completed_at"].is_null() ? json(nullptr) : json(r["completed_at"].as<std::string>())},
        {"vehicle_name", r["vehicle_name"].as<std::string>("")},
        {"vehicle_slug", r["vehicle_slug"].as<std::string>("")},
        {"seating_capacity", r["seating_capacity"].as<int>(4)},
        {"passenger_name", r["passenger_name"].as<std::string>("")},
        {"driver_name", r["driver_name"].is_null() ? json(nullptr) : json(r["driver_name"].as<std::string>())},
        {"driver_phone", r["driver_phone"].is_null() ? json(nullptr) : json(r["driver_phone"].as<std::string>())},
        {"driver_rating", r["driver_rating"].is_null() ? json(nullptr) : json(r["driver_rating"].as<double>())},
        {"vehicle_model", r["vehicle_model"].is_null() ? json(nullptr) : json(r["vehicle_model"].as<std::string>())},
        {"vehicle_number", r["vehicle_number"].is_null() ? json(nullptr) : json(r["vehicle_number"].as<std::string>())},
        {"payment_method", r["payment_method"].is_null() ? json(nullptr) : json(r["payment_method"].as<std::string>())},
        {"transaction_ref", r["transaction_ref"].is_null() ? json(nullptr) : json(r["transaction_ref"].as<std::string>())},
        {"paid_at", r["paid_at"].is_null() ? json(nullptr) : json(r["paid_at"].as<std::string>())},
        {"rating_stars", r["rating_stars"].is_null() ? json(nullptr) : json(r["rating_stars"].as<int>())},
        {"rating_comment", r["rating_comment"].is_null() ? json(nullptr) : json(r["rating_comment"].as<std::string>())}
    };
    return j;
}

static const std::string RIDE_SELECT_SQL = R"SQL(
    SELECT r.*,
           vc.name AS vehicle_name, vc.slug AS vehicle_slug, vc.seating_capacity,
           pu.full_name AS passenger_name,
           du.full_name AS driver_name, du.phone AS driver_phone,
           d.rating_avg AS driver_rating, d.vehicle_model, d.vehicle_number,
           p.method AS payment_method, p.transaction_ref, p.paid_at,
           rt.stars AS rating_stars, rt.comment AS rating_comment
    FROM rides r
    JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
    JOIN users pu ON pu.id = r.passenger_id
    LEFT JOIN drivers d ON d.id = r.driver_id
    LEFT JOIN users du ON du.id = d.user_id
    LEFT JOIN LATERAL (
        SELECT method, transaction_ref, paid_at
        FROM payments WHERE ride_id = r.id
        ORDER BY paid_at DESC LIMIT 1
    ) p ON TRUE
    LEFT JOIN ratings rt ON rt.ride_id = r.id
)SQL";

int main() {
    curl_global_init(CURL_GLOBAL_ALL);

    crow::App<CORSMiddleware> app;

    // 1. HEALTH CHECK
    CROW_ROUTE(app, "/api/health").methods(crow::HTTPMethod::Get)([]() {
        bool db_ok = false;
        std::string db_err;
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            tx.exec("SELECT 1");
            tx.commit();
            db_ok = true;
        } catch (const std::exception& e) {
            db_err = e.what();
        }
        auto ai_res = riderx::http::get_json(ai_service_url() + "/health", 2);
        return json_res(200, {
            {"status", db_ok ? "ok" : "degraded"},
            {"backend", "C++20 Crow"},
            {"database_connected", db_ok},
            {"database_error", db_err},
            {"ai_service_connected", ai_res.has_value()},
            {"ai_info", ai_res.value_or(json::object())}
        });
    });

    // 2. AUTH: REGISTER (Composite PK (phone, email): same phone can register new email profiles)
    CROW_ROUTE(app, "/api/auth/register").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        try {
            auto body = json::parse(req.body);
            std::string full_name = trim_ws(body.at("full_name").get<std::string>());
            std::string email = trim_ws(body.at("email").get<std::string>());
            std::string phone = trim_ws(body.at("phone").get<std::string>());
            std::string password = body.at("password").get<std::string>();
            std::string role = body.value("role", "passenger");
            if (role != "passenger" && role != "driver") role = "passenger";

            if (full_name.empty() || email.empty() || password.empty()) {
                return json_res(400, {{"error", "Full name, email, and password are required."}});
            }
            std::string phone10 = normalize_phone_10(phone);
            if (phone10.size() < 10) {
                return json_res(400, {{"error", "Please enter a valid 10-digit phone number."}});
            }
            std::string canonical_phone = phone10;

            std::string pw_hash = riderx::auth::hash_password(password);
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);

            auto existing = tx.exec("SELECT id FROM users WHERE LOWER(TRIM(email)) = LOWER($1)", pqxx::params{email});
            if (!existing.empty()) {
                return json_res(409, {
                    {"error", "This email is already registered. Please sign in or use a new email address."},
                    {"code", "EMAIL_EXISTS"}
                });
            }

            auto ures = tx.exec(
                "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color, wallet_balance) "
                "VALUES ($1, LOWER($2), $3, $4, $5, $6, 2000.00) RETURNING id, full_name, email, phone, role, avatar_color, wallet_balance",
                pqxx::params{full_name, email, canonical_phone, pw_hash, role, role == "driver" ? "#10B981" : "#06B6D4"}
            );
            int user_id = ures[0]["id"].as<int>();

            if (role == "driver") {
                int cat_id = body.value("vehicle_category_id", 5);
                std::string v_model = trim_ws(body.value("vehicle_model", "Swift Dzire VXi"));
                std::string v_num = trim_ws(body.value("vehicle_number", "DL-01-RX-9099"));
                std::string lic = trim_ws(body.value("license_number", "DL01-2026-NEW99"));
                auto dres = tx.exec(
                    "INSERT INTO drivers (user_id, vehicle_category_id, vehicle_model, vehicle_number, license_number, verification_status, is_available, current_lat, current_lng) "
                    "VALUES ($1, $2, $3, $4, $5, 'pending', FALSE, 28.6250, 77.2150) RETURNING id",
                    pqxx::params{user_id, cat_id, v_model, v_num, lic}
                );
                int drv_id = dres[0]["id"].as<int>();
                tx.exec(
                    "INSERT INTO driver_documents (driver_id, doc_type, doc_number, status) VALUES ($1, 'driving_license', $2, 'pending'), ($1, 'rc_book', $3, 'pending')",
                    pqxx::params{drv_id, lic, v_num}
                );
            }

            tx.commit();

            std::string canonical_email = ures[0]["email"].as<std::string>();
            std::string token = riderx::auth::create_jwt(user_id, canonical_email, role, full_name);
            return json_res(201, {
                {"token", token},
                {"user", {
                    {"id", user_id},
                    {"full_name", ures[0]["full_name"].as<std::string>()},
                    {"email", canonical_email},
                    {"phone", ures[0]["phone"].as<std::string>()},
                    {"role", ures[0]["role"].as<std::string>()},
                    {"avatar_color", ures[0]["avatar_color"].as<std::string>()},
                    {"wallet_balance", ures[0]["wallet_balance"].as<double>()}
                }}
            });
        } catch (const pqxx::unique_violation&) {
            return json_res(409, {{"error", "This email is already registered. Please sign in or use a different email."}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 3. AUTH: LOGIN (Supports Email, Phone Number across multi-email profiles, or Full Name)
    CROW_ROUTE(app, "/api/auth/login").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        try {
            auto body = json::parse(req.body);
            std::string identifier;
            if (body.contains("identifier") && body["identifier"].is_string()) {
                identifier = body["identifier"].get<std::string>();
            } else if (body.contains("email") && body["email"].is_string()) {
                identifier = body["email"].get<std::string>();
            } else if (body.contains("phone") && body["phone"].is_string()) {
                identifier = body["phone"].get<std::string>();
            } else if (body.contains("username") && body["username"].is_string()) {
                identifier = body["username"].get<std::string>();
            }
            identifier = trim_ws(identifier);
            std::string password = body.at("password").get<std::string>();
            if (identifier.empty() || password.empty()) {
                return json_res(400, {{"error", "Email/phone/username and password are required."}});
            }

            std::string phone10 = normalize_phone_10(identifier);
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec(
                "SELECT id, full_name, email, phone, password_hash, role, avatar_color, wallet_balance, is_active "
                "FROM users "
                "WHERE LOWER(TRIM(email)) = LOWER($1) "
                "   OR TRIM(phone) = $1 "
                "   OR (LENGTH($2) >= 10 AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $2) "
                "   OR LOWER(TRIM(full_name)) = LOWER($1)",
                pqxx::params{identifier, phone10}
            );
            if (res.empty()) {
                return json_res(404, {
                    {"error", "No account found for this email, phone, or name. Switch to Create Account to register."},
                    {"code", "ACCOUNT_NOT_FOUND"}
                });
            }

            int matched_idx = -1;
            bool matched_suspended = false;
            for (pqxx::result::size_type i = 0; i < res.size(); ++i) {
                std::string stored_hash = res[i]["password_hash"].as<std::string>();
                if (riderx::auth::verify_password(password, stored_hash)) {
                    if (!res[i]["is_active"].as<bool>()) {
                        matched_suspended = true;
                        continue;
                    }
                    matched_idx = static_cast<int>(i);
                    break;
                }
            }

            if (matched_idx < 0) {
                if (matched_suspended) {
                    return json_res(403, {{"error", "Account has been suspended by Admin."}});
                }
                return json_res(401, {
                    {"error", "Incorrect password for this account."},
                    {"code", "WRONG_PASSWORD"}
                });
            }

            const auto& row = res[matched_idx];
            int uid = row["id"].as<int>();
            std::string role = row["role"].as<std::string>();
            std::string name = row["full_name"].as<std::string>();
            std::string em = row["email"].as<std::string>();

            json user_obj = {
                {"id", uid},
                {"full_name", name},
                {"email", em},
                {"phone", row["phone"].as<std::string>()},
                {"role", role},
                {"avatar_color", row["avatar_color"].as<std::string>()},
                {"wallet_balance", row["wallet_balance"].as<double>()}
            };

            if (role == "driver") {
                auto drv = tx.exec(
                    "SELECT d.*, vc.name AS vehicle_category_name, vc.slug AS vehicle_slug "
                    "FROM drivers d JOIN vehicle_categories vc ON vc.id = d.vehicle_category_id "
                    "WHERE d.user_id = $1",
                    pqxx::params{uid}
                );
                if (!drv.empty()) {
                    user_obj["driver"] = {
                        {"id", drv[0]["id"].as<int>()},
                        {"vehicle_model", drv[0]["vehicle_model"].as<std::string>()},
                        {"vehicle_number", drv[0]["vehicle_number"].as<std::string>()},
                        {"vehicle_category_name", drv[0]["vehicle_category_name"].as<std::string>()},
                        {"vehicle_slug", drv[0]["vehicle_slug"].as<std::string>()},
                        {"verification_status", drv[0]["verification_status"].as<std::string>()},
                        {"is_available", drv[0]["is_available"].as<bool>()},
                        {"rating_avg", drv[0]["rating_avg"].as<double>()},
                        {"total_trips", drv[0]["total_trips"].as<int>()},
                        {"total_earnings", drv[0]["total_earnings"].as<double>()}
                    };
                }
            }
            tx.commit();

            std::string token = riderx::auth::create_jwt(uid, em, role, name);
            return json_res(200, {{"token", token}, {"user", user_obj}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 3B. AUTH: FORGOT PASSWORD (SEND 6-DIGIT EMAIL VERIFICATION CODE)
    CROW_ROUTE(app, "/api/auth/forgot-password").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        try {
            auto body = json::parse(req.body);
            std::string email = trim_ws(body.at("email").get<std::string>());
            if (email.empty()) {
                return json_res(400, {{"error", "Please enter your registered email address."}});
            }

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec(
                "SELECT id, full_name, email FROM users WHERE LOWER(TRIM(email)) = LOWER($1)",
                pqxx::params{email}
            );
            if (res.empty()) {
                return json_res(404, {
                    {"error", "No account found for this email address."},
                    {"code", "ACCOUNT_NOT_FOUND"}
                });
            }

            int uid = res[0]["id"].as<int>();
            std::string canonical_email = res[0]["email"].as<std::string>();
            std::string full_name = res[0]["full_name"].as<std::string>();
            std::string code = generate_reset_code_6();

            tx.exec("UPDATE password_resets SET used = TRUE WHERE user_id = $1 AND used = FALSE", pqxx::params{uid});
            tx.exec(
                "INSERT INTO password_resets (user_id, email, code, expires_at) "
                "VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')",
                pqxx::params{uid, canonical_email, code}
            );
            tx.commit();

            return json_res(200, {
                {"message", "6-digit verification code sent to " + canonical_email + " (valid for 10 minutes)."},
                {"email", canonical_email},
                {"full_name", full_name},
                {"verification_code_preview", code}
            });
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 3C. AUTH: VERIFY EMAIL CODE & RESET PASSWORD
    CROW_ROUTE(app, "/api/auth/reset-password").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        try {
            auto body = json::parse(req.body);
            std::string email = trim_ws(body.at("email").get<std::string>());
            std::string code = trim_ws(body.at("code").get<std::string>());
            std::string new_password = body.at("new_password").get<std::string>();

            if (email.empty() || code.empty() || new_password.empty()) {
                return json_res(400, {{"error", "Email, verification code, and new password are required."}});
            }

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto rres = tx.exec(
                "SELECT pr.id AS reset_id, u.id AS user_id, u.full_name, u.email, u.phone, u.role, u.avatar_color, u.wallet_balance, u.is_active "
                "FROM password_resets pr "
                "JOIN users u ON u.id = pr.user_id "
                "WHERE LOWER(TRIM(pr.email)) = LOWER($1) "
                "  AND pr.code = $2 "
                "  AND pr.used = FALSE "
                "  AND pr.expires_at > NOW() "
                "ORDER BY pr.created_at DESC LIMIT 1",
                pqxx::params{email, code}
            );
            if (rres.empty()) {
                return json_res(400, {{"error", "Invalid or expired verification code. Please request a new code."}});
            }
            if (!rres[0]["is_active"].as<bool>()) {
                return json_res(403, {{"error", "Account has been suspended by Admin."}});
            }

            int reset_id = rres[0]["reset_id"].as<int>();
            int uid = rres[0]["user_id"].as<int>();
            std::string new_hash = riderx::auth::hash_password(new_password);

            tx.exec("UPDATE users SET password_hash = $2 WHERE id = $1", pqxx::params{uid, new_hash});
            tx.exec("UPDATE password_resets SET used = TRUE WHERE id = $1", pqxx::params{reset_id});

            std::string role = rres[0]["role"].as<std::string>();
            std::string name = rres[0]["full_name"].as<std::string>();
            std::string em = rres[0]["email"].as<std::string>();
            json user_obj = {
                {"id", uid},
                {"full_name", name},
                {"email", em},
                {"phone", rres[0]["phone"].as<std::string>()},
                {"role", role},
                {"avatar_color", rres[0]["avatar_color"].as<std::string>()},
                {"wallet_balance", rres[0]["wallet_balance"].as<double>()}
            };
            if (role == "driver") {
                auto drv = tx.exec(
                    "SELECT d.*, vc.name AS vehicle_category_name, vc.slug AS vehicle_slug "
                    "FROM drivers d JOIN vehicle_categories vc ON vc.id = d.vehicle_category_id "
                    "WHERE d.user_id = $1",
                    pqxx::params{uid}
                );
                if (!drv.empty()) {
                    user_obj["driver"] = {
                        {"id", drv[0]["id"].as<int>()},
                        {"vehicle_model", drv[0]["vehicle_model"].as<std::string>()},
                        {"vehicle_number", drv[0]["vehicle_number"].as<std::string>()},
                        {"vehicle_category_name", drv[0]["vehicle_category_name"].as<std::string>()},
                        {"vehicle_slug", drv[0]["vehicle_slug"].as<std::string>()},
                        {"verification_status", drv[0]["verification_status"].as<std::string>()},
                        {"is_available", drv[0]["is_available"].as<bool>()},
                        {"rating_avg", drv[0]["rating_avg"].as<double>()},
                        {"total_trips", drv[0]["total_trips"].as<int>()},
                        {"total_earnings", drv[0]["total_earnings"].as<double>()}
                    };
                }
            }
            tx.commit();

            std::string token = riderx::auth::create_jwt(uid, em, role, name);
            return json_res(200, {
                {"message", "Email verified and password updated!"},
                {"token", token},
                {"user", user_obj}
            });
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 4. AUTH: CURRENT USER ME
    CROW_ROUTE(app, "/api/auth/me").methods(crow::HTTPMethod::Get)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec(
                "SELECT id, full_name, email, phone, role, avatar_color, wallet_balance FROM users WHERE id = $1",
                pqxx::params{claims->user_id}
            );
            if (res.empty()) return json_res(404, {{"error", "User not found"}});
            json u = {
                {"id", res[0]["id"].as<int>()},
                {"full_name", res[0]["full_name"].as<std::string>()},
                {"email", res[0]["email"].as<std::string>()},
                {"phone", res[0]["phone"].as<std::string>()},
                {"role", res[0]["role"].as<std::string>()},
                {"avatar_color", res[0]["avatar_color"].as<std::string>()},
                {"wallet_balance", res[0]["wallet_balance"].as<double>()}
            };
            return json_res(200, {{"user", u}});
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    // 5. VEHICLE CATEGORIES
    CROW_ROUTE(app, "/api/vehicles").methods(crow::HTTPMethod::Get)([]() {
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec("SELECT * FROM vehicle_categories ORDER BY sort_order ASC");
            json arr = json::array();
            for (const auto& r : res) {
                arr.push_back({
                    {"id", r["id"].as<int>()},
                    {"slug", r["slug"].as<std::string>()},
                    {"name", r["name"].as<std::string>()},
                    {"category_group", r["category_group"].as<std::string>()},
                    {"seating_capacity", r["seating_capacity"].as<int>()},
                    {"base_fare", r["base_fare"].as<double>()},
                    {"per_km_rate", r["per_km_rate"].as<double>()},
                    {"per_min_rate", r["per_min_rate"].as<double>()},
                    {"ac_available", r["ac_available"].as<bool>()},
                    {"luggage_capacity", r["luggage_capacity"].as<std::string>()},
                    {"fuel_type", r["fuel_type"].as<std::string>()},
                    {"description", r["description"].as<std::string>()},
                    {"specs", parse_json_col(r["specs_json"].as<std::string>("{}"), json::object())}
                });
            }
            return json_res(200, {{"vehicles", arr}});
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    // 6. SAVED LOCATIONS
    CROW_ROUTE(app, "/api/locations").methods(crow::HTTPMethod::Get)([]() {
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec("SELECT * FROM saved_locations ORDER BY id ASC");
            json arr = json::array();
            for (const auto& r : res) {
                arr.push_back({
                    {"id", r["id"].as<int>()},
                    {"name", r["name"].as<std::string>()},
                    {"area", r["area"].as<std::string>()},
                    {"city", r["city"].as<std::string>()},
                    {"lat", r["lat"].as<double>()},
                    {"lng", r["lng"].as<double>()},
                    {"category", r["category"].as<std::string>()}
                });
            }
            return json_res(200, {{"locations", arr}});
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    // 7. ROUTE ANALYSIS & AI DRIVER MATCHING
    CROW_ROUTE(app, "/api/routes/analyze").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        try {
            auto body = json::parse(req.body);
            double p_lat = body.at("pickup_lat").get<double>();
            double p_lng = body.at("pickup_lng").get<double>();
            double d_lat = body.at("drop_lat").get<double>();
            double d_lng = body.at("drop_lng").get<double>();
            int cat_id = body.value("vehicle_category_id", 5);
            std::string p_name = body.value("pickup_name", "Pickup Location");
            std::string d_name = body.value("drop_name", "Destination");

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto vres = tx.exec("SELECT * FROM vehicle_categories WHERE id = $1", pqxx::params{cat_id});
            if (vres.empty()) return json_res(404, {{"error", "Vehicle category not found"}});

            const auto& v = vres[0];
            double base_fare = v["base_fare"].as<double>();
            double per_km = v["per_km_rate"].as<double>();
            double per_min = v["per_min_rate"].as<double>();
            std::string v_group = v["category_group"].as<std::string>();
            std::string v_slug = v["slug"].as<std::string>();

            json ai_req = {
                {"pickup_lat", p_lat},
                {"pickup_lng", p_lng},
                {"drop_lat", d_lat},
                {"drop_lng", d_lng},
                {"base_fare", base_fare},
                {"per_km_rate", per_km},
                {"per_min_rate", per_min},
                {"vehicle_group", v_group},
                {"pickup_name", p_name},
                {"drop_name", d_name}
            };
            if (body.contains("departure_hour") && !body["departure_hour"].is_null()) {
                ai_req["departure_hour"] = body["departure_hour"];
            }

            auto ai_routes = riderx::http::post_json(ai_service_url() + "/predict-routes", ai_req, 8);
            json route_analysis;
            if (ai_routes.has_value()) {
                route_analysis = *ai_routes;
            } else {
                // Graceful deterministic fallback if AI microservice is restarting
                double direct = std::max(1.0, haversine_km(p_lat, p_lng, d_lat, d_lng));
                double d_short = std::round(direct * 112.0) / 100.0;
                double d_exp = std::round(direct * 124.0) / 100.0;
                route_analysis = {
                    {"corridor", p_name + " -> " + d_name},
                    {"is_peak_hour", true},
                    {"direct_distance_km", direct},
                    {"ai_summary", "Fallback engine: Elevated Express recommended over shorter congested path."},
                    {"routes", json::array({
                        {
                            {"id", "route_express"}, {"name", "Elevated Express Corridor"},
                            {"route_type", "ai_recommended"}, {"distance_km", d_exp},
                            {"estimated_duration_min", static_cast<int>(d_exp * 1.9 + 5)},
                            {"estimated_fare", std::round(base_fare + d_exp * per_km + (d_exp * 1.9 + 5) * per_min)},
                            {"traffic_level", "Smooth"}, {"ai_score", 93.0}, {"ai_confidence", 94.0},
                            {"delay_risk_pct", 12}, {"is_ai_recommended", true}, {"is_shortest_distance", false},
                            {"color", "#06B6D4"},
                            {"ai_explanation", "AI Recommended: Express corridor avoids inner signal congestion."},
                            {"polyline", json::array({{p_lat, p_lng}, {(p_lat+d_lat)/2.0 + 0.012, (p_lng+d_lng)/2.0 - 0.012}, {d_lat, d_lng}})}
                        },
                        {
                            {"id", "route_shortest"}, {"name", "Inner Arterial (Shortest Path)"},
                            {"route_type", "shortest_distance"}, {"distance_km", d_short},
                            {"estimated_duration_min", static_cast<int>(d_short * 3.2 + 8)},
                            {"estimated_fare", std::round(base_fare + d_short * per_km + (d_short * 3.2 + 8) * per_min + 35)},
                            {"traffic_level", "Heavy"}, {"ai_score", 62.0}, {"ai_confidence", 89.0},
                            {"delay_risk_pct", 68}, {"is_ai_recommended", false}, {"is_shortest_distance", true},
                            {"color", "#F59E0B"},
                            {"ai_explanation", "Shortest physical path, but higher junction delay risk."},
                            {"polyline", json::array({{p_lat, p_lng}, {d_lat, d_lng}})}
                        }
                    })}
                };
            }

            // Fetch verified available drivers matching category (or fallback to any verified available drivers)
            auto dres = tx.exec(
                "SELECT d.id, u.full_name, u.phone, d.vehicle_model, d.vehicle_number, d.vehicle_color, "
                "d.current_lat, d.current_lng, d.rating_avg, d.total_trips, vc.slug AS vehicle_slug, vc.name AS vehicle_cat_name "
                "FROM drivers d "
                "JOIN users u ON u.id = d.user_id "
                "JOIN vehicle_categories vc ON vc.id = d.vehicle_category_id "
                "WHERE d.verification_status = 'verified' AND d.is_available = TRUE AND d.vehicle_category_id = $1",
                pqxx::params{cat_id}
            );

            json candidates = json::array();
            for (const auto& dr : dres) {
                candidates.push_back({
                    {"id", dr["id"].as<int>()},
                    {"name", dr["full_name"].as<std::string>()},
                    {"phone", dr["phone"].as<std::string>()},
                    {"vehicle_model", dr["vehicle_model"].as<std::string>()},
                    {"vehicle_number", dr["vehicle_number"].as<std::string>()},
                    {"vehicle_color", dr["vehicle_color"].as<std::string>()},
                    {"current_lat", dr["current_lat"].as<double>()},
                    {"current_lng", dr["current_lng"].as<double>()},
                    {"rating_avg", dr["rating_avg"].as<double>()},
                    {"total_trips", dr["total_trips"].as<int>()},
                    {"vehicle_slug", dr["vehicle_slug"].as<std::string>()},
                    {"vehicle_category_name", dr["vehicle_cat_name"].as<std::string>()}
                });
            }

            json ranked_drivers = candidates;
            if (!candidates.empty()) {
                auto rank_res = riderx::http::post_json(
                    ai_service_url() + "/rank-drivers",
                    {{"pickup_lat", p_lat}, {"pickup_lng", p_lng}, {"drivers", candidates}},
                    5
                );
                if (rank_res.has_value() && rank_res->contains("drivers")) {
                    ranked_drivers = (*rank_res)["drivers"];
                }
            }
            tx.commit();

            return json_res(200, {
                {"vehicle", {
                    {"id", v["id"].as<int>()},
                    {"slug", v_slug},
                    {"name", v["name"].as<std::string>()},
                    {"seating_capacity", v["seating_capacity"].as<int>()},
                    {"base_fare", base_fare},
                    {"per_km_rate", per_km},
                    {"per_min_rate", per_min}
                }},
                {"route_analysis", route_analysis},
                {"ranked_drivers", ranked_drivers}
            });
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 8. BOOK A RIDE (NOW OR SCHEDULED)
    CROW_ROUTE(app, "/api/rides").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = json::parse(req.body);
            int cat_id = body.at("vehicle_category_id").get<int>();
            std::string p_name = body.at("pickup_name").get<std::string>();
            double p_lat = body.at("pickup_lat").get<double>();
            double p_lng = body.at("pickup_lng").get<double>();
            std::string d_name = body.at("drop_name").get<std::string>();
            double d_lat = body.at("drop_lat").get<double>();
            double d_lng = body.at("drop_lng").get<double>();

            std::string route_name = body.value("selected_route_name", "Elevated Express Corridor");
            std::string route_type = body.value("route_type", "ai_recommended");
            std::string polyline_str = body.contains("route_polyline") ? body["route_polyline"].dump() : "[]";
            double dist_km = body.at("distance_km").get<double>();
            int est_dur = body.at("estimated_duration_min").get<int>();
            std::string traffic = body.value("traffic_level", "Smooth");
            double ai_conf = body.value("ai_confidence", 93.5);
            std::string ai_reason = body.value("ai_reason", "");
            double est_fare = body.at("estimated_fare").get<double>();

            std::string payment_timing = body.value("payment_timing", "post_ride");
            std::string payment_method = body.value("payment_method", "upi");
            std::string upi_id = body.value("upi_id", "");
            std::string scheduled_at = body.value("scheduled_at", "");

            std::optional<int> driver_id;
            if (body.contains("driver_id") && !body["driver_id"].is_null()) {
                driver_id = body["driver_id"].get<int>();
            }

            std::string otp = generate_otp();
            std::string bcode = generate_booking_code();
            std::string initial_status = !scheduled_at.empty() ? "upcoming" : (driver_id.has_value() ? "arriving" : "requested");
            std::string pay_status = (payment_timing == "pre_ride") ? "paid" : "pending";

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);

            // Auto-assign top available verified driver for category if none explicitly specified
            if (!driver_id.has_value()) {
                auto drv = tx.exec(
                    "SELECT id FROM drivers WHERE verification_status = 'verified' AND is_available = TRUE AND vehicle_category_id = $1 LIMIT 1",
                    pqxx::params{cat_id}
                );
                if (!drv.empty()) {
                    driver_id = drv[0]["id"].as<int>();
                    if (scheduled_at.empty()) initial_status = "arriving";
                }
            }

            pqxx::result ins;
            if (scheduled_at.empty()) {
                ins = tx.exec(
                    "INSERT INTO rides (booking_code, passenger_id, driver_id, vehicle_category_id, "
                    "pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, "
                    "selected_route_name, route_type, route_polyline_json, distance_km, estimated_duration_min, "
                    "traffic_level, ai_confidence, ai_reason, estimated_fare, final_fare, status, otp_code, "
                    "current_lat, current_lng, payment_timing, payment_status) "
                    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$19,$20,$21,$6,$7,$22,$23) "
                    "RETURNING id",
                    pqxx::params{
                        bcode, claims->user_id, driver_id, cat_id,
                        p_name, p_lat, p_lng, d_name, d_lat, d_lng,
                        route_name, route_type, polyline_str, dist_km, est_dur,
                        traffic, ai_conf, ai_reason, est_fare, initial_status, otp,
                        payment_timing, pay_status
                    }
                );
            } else {
                ins = tx.exec(
                    "INSERT INTO rides (booking_code, passenger_id, driver_id, vehicle_category_id, "
                    "pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, "
                    "selected_route_name, route_type, route_polyline_json, distance_km, estimated_duration_min, "
                    "traffic_level, ai_confidence, ai_reason, estimated_fare, final_fare, status, scheduled_at, otp_code, "
                    "current_lat, current_lng, payment_timing, payment_status) "
                    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$19,$20,$21::timestamptz,$22,$6,$7,$23,$24) "
                    "RETURNING id",
                    pqxx::params{
                        bcode, claims->user_id, driver_id, cat_id,
                        p_name, p_lat, p_lng, d_name, d_lat, d_lng,
                        route_name, route_type, polyline_str, dist_km, est_dur,
                        traffic, ai_conf, ai_reason, est_fare, initial_status, scheduled_at, otp,
                        payment_timing, pay_status
                    }
                );
            }

            int ride_id = ins[0]["id"].as<int>();
            if (payment_timing == "pre_ride") {
                std::string tx_ref = (payment_method == "upi" ? "UPI-" : "CASH-") + bcode;
                tx.exec(
                    "INSERT INTO payments (ride_id, passenger_id, amount, method, payment_timing, upi_id, transaction_ref, status) "
                    "VALUES ($1, $2, $3, $4, 'pre_ride', $5, $6, 'completed')",
                    pqxx::params{ride_id, claims->user_id, est_fare, payment_method, upi_id, tx_ref}
                );
            }

            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(201, {{"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 9. LIST RIDES FOR PASSENGER (WITH STATUS FILTER)
    CROW_ROUTE(app, "/api/rides").methods(crow::HTTPMethod::Get)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            std::string status_filter = req.url_params.get("status") ? req.url_params.get("status") : "all";
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);

            std::string where_clause = (claims->role == "admin") ? " WHERE 1=1 " : " WHERE r.passenger_id = $1 ";
            if (status_filter == "upcoming") {
                where_clause += " AND r.status = 'upcoming' ";
            } else if (status_filter == "active") {
                where_clause += " AND r.status IN ('requested','accepted','arriving','in_progress') ";
            } else if (status_filter == "completed") {
                where_clause += " AND r.status = 'completed' ";
            } else if (status_filter == "cancelled") {
                where_clause += " AND r.status = 'cancelled' ";
            }

            pqxx::result res;
            if (claims->role == "admin") {
                res = tx.exec(RIDE_SELECT_SQL + where_clause + " ORDER BY r.created_at DESC LIMIT 100");
            } else {
                res = tx.exec(RIDE_SELECT_SQL + where_clause + " ORDER BY r.created_at DESC LIMIT 100", pqxx::params{claims->user_id});
            }

            json arr = json::array();
            for (const auto& r : res) arr.push_back(row_to_ride_json(r));
            tx.commit();
            return json_res(200, {{"rides", arr}});
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    // 10. SINGLE RIDE DETAILS
    CROW_ROUTE(app, "/api/rides/<int>").methods(crow::HTTPMethod::Get)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            if (res.empty()) return json_res(404, {{"error", "Ride not found"}});
            return json_res(200, {{"ride", row_to_ride_json(res[0])}});
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    // 11. OTP VERIFICATION (REQUIRED BEFORE STARTING RIDE)
    CROW_ROUTE(app, "/api/rides/<int>/verify-otp").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = json::parse(req.body);
            std::string otp = body.at("otp").get<std::string>();

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec("SELECT otp_code, status FROM rides WHERE id = $1", pqxx::params{ride_id});
            if (res.empty()) return json_res(404, {{"error", "Ride not found"}});

            std::string expected = res[0]["otp_code"].as<std::string>();
            if (otp != expected) {
                return json_res(400, {{"error", "Invalid 4-digit OTP. Ride cannot start until OTP is verified."}});
            }

            tx.exec(
                "UPDATE rides SET otp_verified = TRUE, status = 'in_progress', started_at = COALESCE(started_at, NOW()), "
                "live_progress_pct = GREATEST(live_progress_pct, 10) WHERE id = $1",
                pqxx::params{ride_id}
            );
            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"message", "OTP verified. Ride is now in progress!"}, {"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 12. LIVE TRACKING PROGRESS UPDATE ALONG POLYLINE
    CROW_ROUTE(app, "/api/rides/<int>/progress").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            json body = req.body.empty() ? json::object() : json::parse(req.body);
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto cur = tx.exec(
                "SELECT status, otp_verified, live_progress_pct, route_polyline_json, pickup_lat, pickup_lng, drop_lat, drop_lng "
                "FROM rides WHERE id = $1",
                pqxx::params{ride_id}
            );
            if (cur.empty()) return json_res(404, {{"error", "Ride not found"}});
            if (!cur[0]["otp_verified"].as<bool>() || cur[0]["status"].as<std::string>() != "in_progress") {
                return json_res(400, {{"error", "Ride must be OTP-verified and in_progress to update live tracking."}});
            }

            int next_pct = body.contains("progress_pct")
                               ? std::clamp(body["progress_pct"].get<int>(), 0, 100)
                               : std::min(100, cur[0]["live_progress_pct"].as<int>(0) + 18);

            json poly = parse_json_col(cur[0]["route_polyline_json"].as<std::string>("[]"), json::array());
            double lat = cur[0]["pickup_lat"].as<double>();
            double lng = cur[0]["pickup_lng"].as<double>();
            if (poly.is_array() && poly.size() >= 2) {
                size_t idx = static_cast<size_t>(std::round((next_pct / 100.0) * (poly.size() - 1)));
                idx = std::min(idx, poly.size() - 1);
                lat = poly[idx][0].get<double>();
                lng = poly[idx][1].get<double>();
            } else {
                double t = next_pct / 100.0;
                lat = cur[0]["pickup_lat"].as<double>() + t * (cur[0]["drop_lat"].as<double>() - cur[0]["pickup_lat"].as<double>());
                lng = cur[0]["pickup_lng"].as<double>() + t * (cur[0]["drop_lng"].as<double>() - cur[0]["pickup_lng"].as<double>());
            }

            tx.exec(
                "UPDATE rides SET live_progress_pct = $2, current_lat = $3, current_lng = $4 WHERE id = $1",
                pqxx::params{ride_id, next_pct, lat, lng}
            );
            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 13. COMPLETE RIDE
    CROW_ROUTE(app, "/api/rides/<int>/complete").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto cur = tx.exec("SELECT driver_id, estimated_fare, estimated_duration_min, otp_verified FROM rides WHERE id = $1", pqxx::params{ride_id});
            if (cur.empty()) return json_res(404, {{"error", "Ride not found"}});
            if (!cur[0]["otp_verified"].as<bool>()) {
                return json_res(400, {{"error", "Cannot complete ride before OTP verification."}});
            }

            double fare = cur[0]["estimated_fare"].as<double>();
            int dur = cur[0]["estimated_duration_min"].as<int>();

            tx.exec(
                "UPDATE rides SET status = 'completed', live_progress_pct = 100, current_lat = drop_lat, current_lng = drop_lng, "
                "actual_duration_min = $2, completed_at = NOW() WHERE id = $1",
                pqxx::params{ride_id, dur}
            );

            if (!cur[0]["driver_id"].is_null()) {
                int drv_id = cur[0]["driver_id"].as<int>();
                tx.exec(
                    "UPDATE drivers SET total_trips = total_trips + 1, total_earnings = total_earnings + $2 WHERE id = $1",
                    pqxx::params{drv_id, fare}
                );
            }

            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 14. CANCEL RIDE
    CROW_ROUTE(app, "/api/rides/<int>/cancel").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            json body = req.body.empty() ? json::object() : json::parse(req.body);
            std::string reason = body.value("reason", "Cancelled by passenger");

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto cur = tx.exec("SELECT status, payment_status FROM rides WHERE id = $1", pqxx::params{ride_id});
            if (cur.empty()) return json_res(404, {{"error", "Ride not found"}});
            std::string st = cur[0]["status"].as<std::string>();
            if (st == "completed") return json_res(400, {{"error", "Completed rides cannot be cancelled."}});

            std::string new_pay_status = (cur[0]["payment_status"].as<std::string>() == "paid") ? "refunded" : "pending";
            tx.exec(
                "UPDATE rides SET status = 'cancelled', cancel_reason = $2, final_fare = 0.00, payment_status = $3 WHERE id = $1",
                pqxx::params{ride_id, reason, new_pay_status}
            );
            if (new_pay_status == "refunded") {
                tx.exec("UPDATE payments SET status = 'refunded' WHERE ride_id = $1", pqxx::params{ride_id});
            }

            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 15. PAYMENT (UPI OR CASH, PRE OR POST)
    CROW_ROUTE(app, "/api/rides/<int>/pay").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = json::parse(req.body);
            std::string method = body.value("method", "upi");
            if (method != "upi" && method != "cash") method = "upi";
            std::string timing = body.value("payment_timing", "post_ride");
            if (timing != "pre_ride" && timing != "post_ride") timing = "post_ride";
            std::string upi_id = body.value("upi_id", method == "upi" ? "passenger@okaxis" : "");

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto cur = tx.exec("SELECT passenger_id, booking_code, final_fare, payment_status FROM rides WHERE id = $1", pqxx::params{ride_id});
            if (cur.empty()) return json_res(404, {{"error", "Ride not found"}});

            double amt = cur[0]["final_fare"].as<double>();
            std::string bcode = cur[0]["booking_code"].as<std::string>();
            std::string tx_ref = (method == "upi" ? "UPI-" : "CASH-") + bcode + "-" + riderx::auth::random_hex(2);

            tx.exec(
                "INSERT INTO payments (ride_id, passenger_id, amount, method, payment_timing, upi_id, transaction_ref, status) "
                "VALUES ($1, $2, $3, $4, $5, $6, $7, 'completed')",
                pqxx::params{ride_id, cur[0]["passenger_id"].as<int>(), amt, method, timing, upi_id, tx_ref}
            );
            tx.exec(
                "UPDATE rides SET payment_status = 'paid', payment_timing = $2 WHERE id = $1",
                pqxx::params{ride_id, timing}
            );

            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {
                {"message", "Payment recorded successfully."},
                {"transaction_ref", tx_ref},
                {"ride", row_to_ride_json(full[0])}
            });
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 16. RATING & FEEDBACK
    CROW_ROUTE(app, "/api/rides/<int>/rate").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = json::parse(req.body);
            int stars = std::clamp(body.at("stars").get<int>(), 1, 5);
            std::string comment = body.value("comment", "");
            std::string tags_str = body.contains("tags") ? body["tags"].dump() : "[]";

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto cur = tx.exec("SELECT passenger_id, driver_id FROM rides WHERE id = $1", pqxx::params{ride_id});
            if (cur.empty()) return json_res(404, {{"error", "Ride not found"}});
            if (cur[0]["driver_id"].is_null()) return json_res(400, {{"error", "No driver assigned to rate."}});

            int drv_id = cur[0]["driver_id"].as<int>();
            tx.exec(
                "INSERT INTO ratings (ride_id, passenger_id, driver_id, stars, tags_json, comment) "
                "VALUES ($1, $2, $3, $4, $5::jsonb, $6) "
                "ON CONFLICT (ride_id) DO UPDATE SET stars = EXCLUDED.stars, tags_json = EXCLUDED.tags_json, comment = EXCLUDED.comment",
                pqxx::params{ride_id, claims->user_id, drv_id, stars, tags_str, comment}
            );

            tx.exec(
                "UPDATE drivers SET rating_avg = COALESCE((SELECT ROUND(AVG(stars)::numeric, 2) FROM ratings WHERE driver_id = $1), rating_avg) WHERE id = $1",
                pqxx::params{drv_id}
            );

            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 17. EXPENSE ANALYTICS (TOTAL, MONTHLY, ROUTE-WISE, VEHICLE-WISE, AI INSIGHTS)
    CROW_ROUTE(app, "/api/analytics/expenses").methods(crow::HTTPMethod::Get)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);

            auto summary = tx.exec(
                "SELECT COUNT(*) FILTER (WHERE status = 'completed') AS completed_rides, "
                "COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_rides, "
                "COUNT(*) FILTER (WHERE status = 'upcoming') AS upcoming_rides, "
                "COALESCE(SUM(final_fare) FILTER (WHERE status = 'completed' OR payment_status = 'paid'), 0) AS total_spent, "
                "COALESCE(SUM(distance_km) FILTER (WHERE status = 'completed'), 0) AS total_km, "
                "COALESCE(AVG(final_fare) FILTER (WHERE status = 'completed'), 0) AS avg_fare "
                "FROM rides WHERE passenger_id = $1",
                pqxx::params{claims->user_id}
            );

            auto monthly = tx.exec(
                "SELECT TO_CHAR(created_at, 'YYYY-MM') AS month_key, "
                "TO_CHAR(created_at, 'Mon YY') AS month_label, "
                "COUNT(*) AS trips, COALESCE(SUM(final_fare), 0) AS spent, COALESCE(SUM(distance_km), 0) AS km "
                "FROM rides WHERE passenger_id = $1 AND status != 'cancelled' "
                "GROUP BY month_key, month_label ORDER BY month_key ASC",
                pqxx::params{claims->user_id}
            );
            json monthly_arr = json::array();
            for (const auto& m : monthly) {
                monthly_arr.push_back({
                    {"month_key", m["month_key"].as<std::string>()},
                    {"month_label", m["month_label"].as<std::string>()},
                    {"trips", m["trips"].as<int>()},
                    {"spent", m["spent"].as<double>()},
                    {"km", m["km"].as<double>()}
                });
            }

            auto by_route = tx.exec(
                "SELECT pickup_name || ' -> ' || drop_name AS corridor, selected_route_name, "
                "COUNT(*) AS trips, COALESCE(SUM(final_fare), 0) AS spent, "
                "COALESCE(AVG(distance_km), 0) AS avg_km, COALESCE(AVG(estimated_duration_min), 0) AS avg_min "
                "FROM rides WHERE passenger_id = $1 AND status != 'cancelled' "
                "GROUP BY corridor, selected_route_name ORDER BY spent DESC",
                pqxx::params{claims->user_id}
            );
            json route_arr = json::array();
            for (const auto& r : by_route) {
                route_arr.push_back({
                    {"corridor", r["corridor"].as<std::string>()},
                    {"route_name", r["selected_route_name"].as<std::string>()},
                    {"trips", r["trips"].as<int>()},
                    {"spent", r["spent"].as<double>()},
                    {"avg_km", r["avg_km"].as<double>()},
                    {"avg_min", r["avg_min"].as<double>()}
                });
            }

            auto by_vehicle = tx.exec(
                "SELECT vc.name AS vehicle_name, COUNT(*) AS trips, COALESCE(SUM(r.final_fare), 0) AS spent "
                "FROM rides r JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id "
                "WHERE r.passenger_id = $1 AND r.status != 'cancelled' "
                "GROUP BY vc.name ORDER BY spent DESC",
                pqxx::params{claims->user_id}
            );
            json vehicle_arr = json::array();
            for (const auto& v : by_vehicle) {
                vehicle_arr.push_back({
                    {"vehicle_name", v["vehicle_name"].as<std::string>()},
                    {"trips", v["trips"].as<int>()},
                    {"spent", v["spent"].as<double>()}
                });
            }

            auto rides_for_ai = tx.exec(
                "SELECT distance_km, final_fare, estimated_duration_min, route_type, traffic_level "
                "FROM rides WHERE passenger_id = $1 AND status = 'completed'",
                pqxx::params{claims->user_id}
            );
            json ai_rides_payload = json::array();
            for (const auto& r : rides_for_ai) {
                ai_rides_payload.push_back({
                    {"distance_km", r["distance_km"].as<double>()},
                    {"final_fare", r["final_fare"].as<double>()},
                    {"estimated_duration_min", r["estimated_duration_min"].as<int>()},
                    {"route_type", r["route_type"].as<std::string>()},
                    {"traffic_level", r["traffic_level"].as<std::string>()}
                });
            }
            tx.commit();

            auto ai_insights = riderx::http::post_json(
                ai_service_url() + "/analytics/insights",
                {{"rides", ai_rides_payload}},
                4
            );

            return json_res(200, {
                {"summary", {
                    {"completed_rides", summary[0]["completed_rides"].as<int>()},
                    {"cancelled_rides", summary[0]["cancelled_rides"].as<int>()},
                    {"upcoming_rides", summary[0]["upcoming_rides"].as<int>()},
                    {"total_spent", summary[0]["total_spent"].as<double>()},
                    {"total_km", summary[0]["total_km"].as<double>()},
                    {"avg_fare", summary[0]["avg_fare"].as<double>()}
                }},
                {"monthly", monthly_arr},
                {"by_route", route_arr},
                {"by_vehicle", vehicle_arr},
                {"ai_insights", ai_insights.value_or(json::object())}
            });
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    // 18. DRIVER DASHBOARD & WORKFLOW
    CROW_ROUTE(app, "/api/driver/dashboard").methods(crow::HTTPMethod::Get)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto dres = tx.exec(
                "SELECT d.*, vc.name AS vehicle_category_name, vc.slug AS vehicle_slug, vc.seating_capacity "
                "FROM drivers d JOIN vehicle_categories vc ON vc.id = d.vehicle_category_id "
                "WHERE d.user_id = $1",
                pqxx::params{claims->user_id}
            );
            if (dres.empty()) {
                return json_res(404, {{"error", "Driver profile not found for this user."}});
            }
            const auto& d = dres[0];
            int drv_id = d["id"].as<int>();
            int cat_id = d["vehicle_category_id"].as<int>();

            auto docs = tx.exec("SELECT * FROM driver_documents WHERE driver_id = $1 ORDER BY id ASC", pqxx::params{drv_id});
            json docs_arr = json::array();
            for (const auto& doc : docs) {
                docs_arr.push_back({
                    {"id", doc["id"].as<int>()},
                    {"doc_type", doc["doc_type"].as<std::string>()},
                    {"doc_number", doc["doc_number"].as<std::string>()},
                    {"status", doc["status"].as<std::string>()},
                    {"submitted_at", doc["submitted_at"].as<std::string>()}
                });
            }

            // Rides assigned to this driver OR unassigned requests matching this vehicle category
            auto rres = tx.exec(
                RIDE_SELECT_SQL +
                " WHERE r.driver_id = $1 OR (r.driver_id IS NULL AND r.status = 'requested' AND r.vehicle_category_id = $2) "
                " ORDER BY r.created_at DESC LIMIT 50",
                pqxx::params{drv_id, cat_id}
            );
            json rides_arr = json::array();
            for (const auto& r : rres) rides_arr.push_back(row_to_ride_json(r));
            tx.commit();

            return json_res(200, {
                {"driver", {
                    {"id", drv_id},
                    {"vehicle_category_id", cat_id},
                    {"vehicle_category_name", d["vehicle_category_name"].as<std::string>()},
                    {"vehicle_slug", d["vehicle_slug"].as<std::string>()},
                    {"seating_capacity", d["seating_capacity"].as<int>()},
                    {"vehicle_model", d["vehicle_model"].as<std::string>()},
                    {"vehicle_number", d["vehicle_number"].as<std::string>()},
                    {"vehicle_color", d["vehicle_color"].as<std::string>()},
                    {"license_number", d["license_number"].as<std::string>()},
                    {"verification_status", d["verification_status"].as<std::string>()},
                    {"is_available", d["is_available"].as<bool>()},
                    {"rating_avg", d["rating_avg"].as<double>()},
                    {"total_trips", d["total_trips"].as<int>()},
                    {"total_earnings", d["total_earnings"].as<double>()}
                }},
                {"documents", docs_arr},
                {"rides", rides_arr}
            });
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    CROW_ROUTE(app, "/api/driver/availability").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = json::parse(req.body);
            bool avail = body.at("is_available").get<bool>();
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            tx.exec("UPDATE drivers SET is_available = $2 WHERE user_id = $1", pqxx::params{claims->user_id, avail});
            tx.commit();
            return json_res(200, {{"is_available", avail}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    CROW_ROUTE(app, "/api/driver/rides/<int>/accept").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto dres = tx.exec("SELECT id, verification_status FROM drivers WHERE user_id = $1", pqxx::params{claims->user_id});
            if (dres.empty()) return json_res(404, {{"error", "Driver not found"}});
            if (dres[0]["verification_status"].as<std::string>() != "verified") {
                return json_res(403, {{"error", "Your driver account must be verified by Admin before accepting rides."}});
            }
            int drv_id = dres[0]["id"].as<int>();
            tx.exec("UPDATE rides SET driver_id = $2, status = 'arriving' WHERE id = $1", pqxx::params{ride_id, drv_id});
            auto full = tx.exec(RIDE_SELECT_SQL + " WHERE r.id = $1", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"ride", row_to_ride_json(full[0])}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    CROW_ROUTE(app, "/api/driver/rides/<int>/decline").methods(crow::HTTPMethod::Post)([](const crow::request& req, int ride_id) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            tx.exec("UPDATE rides SET driver_id = NULL, status = 'requested' WHERE id = $1 AND status IN ('accepted','arriving')", pqxx::params{ride_id});
            tx.commit();
            return json_res(200, {{"message", "Ride released back to dispatch queue."}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 19. ADMIN PORTAL
    CROW_ROUTE(app, "/api/admin/overview").methods(crow::HTTPMethod::Get)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims || claims->role != "admin") return json_res(403, {{"error", "Admin access required"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);

            auto kpis = tx.exec(
                "SELECT "
                "(SELECT COUNT(*) FROM users) AS total_users, "
                "(SELECT COUNT(*) FROM users WHERE role='passenger') AS total_passengers, "
                "(SELECT COUNT(*) FROM drivers) AS total_drivers, "
                "(SELECT COUNT(*) FROM drivers WHERE verification_status='pending') AS pending_drivers, "
                "(SELECT COUNT(*) FROM drivers WHERE verification_status='verified') AS verified_drivers, "
                "(SELECT COUNT(*) FROM rides) AS total_rides, "
                "(SELECT COUNT(*) FROM rides WHERE status IN ('arriving','in_progress','requested','accepted')) AS active_rides, "
                "(SELECT COUNT(*) FROM rides WHERE status='completed') AS completed_rides, "
                "(SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status='completed') AS total_revenue"
            );

            auto users = tx.exec("SELECT id, full_name, email, phone, role, wallet_balance, is_active, created_at FROM users ORDER BY id ASC");
            json users_arr = json::array();
            for (const auto& u : users) {
                users_arr.push_back({
                    {"id", u["id"].as<int>()},
                    {"full_name", u["full_name"].as<std::string>()},
                    {"email", u["email"].as<std::string>()},
                    {"phone", u["phone"].as<std::string>()},
                    {"role", u["role"].as<std::string>()},
                    {"wallet_balance", u["wallet_balance"].as<double>()},
                    {"is_active", u["is_active"].as<bool>()},
                    {"created_at", u["created_at"].as<std::string>()}
                });
            }

            auto drivers = tx.exec(
                "SELECT d.*, u.full_name, u.email, u.phone, vc.name AS vehicle_category_name "
                "FROM drivers d JOIN users u ON u.id = d.user_id JOIN vehicle_categories vc ON vc.id = d.vehicle_category_id "
                "ORDER BY CASE WHEN d.verification_status='pending' THEN 0 ELSE 1 END, d.id ASC"
            );
            json drivers_arr = json::array();
            for (const auto& d : drivers) {
                drivers_arr.push_back({
                    {"id", d["id"].as<int>()},
                    {"user_id", d["user_id"].as<int>()},
                    {"full_name", d["full_name"].as<std::string>()},
                    {"email", d["email"].as<std::string>()},
                    {"phone", d["phone"].as<std::string>()},
                    {"vehicle_category_name", d["vehicle_category_name"].as<std::string>()},
                    {"vehicle_model", d["vehicle_model"].as<std::string>()},
                    {"vehicle_number", d["vehicle_number"].as<std::string>()},
                    {"license_number", d["license_number"].as<std::string>()},
                    {"verification_status", d["verification_status"].as<std::string>()},
                    {"is_available", d["is_available"].as<bool>()},
                    {"rating_avg", d["rating_avg"].as<double>()},
                    {"total_trips", d["total_trips"].as<int>()},
                    {"total_earnings", d["total_earnings"].as<double>()}
                });
            }

            auto rides = tx.exec(RIDE_SELECT_SQL + " ORDER BY r.created_at DESC LIMIT 60");
            json rides_arr = json::array();
            for (const auto& r : rides) rides_arr.push_back(row_to_ride_json(r));

            auto pays = tx.exec(
                "SELECT p.*, r.booking_code, u.full_name AS passenger_name "
                "FROM payments p JOIN rides r ON r.id = p.ride_id JOIN users u ON u.id = p.passenger_id "
                "ORDER BY p.paid_at DESC LIMIT 50"
            );
            json pays_arr = json::array();
            for (const auto& p : pays) {
                pays_arr.push_back({
                    {"id", p["id"].as<int>()},
                    {"booking_code", p["booking_code"].as<std::string>()},
                    {"passenger_name", p["passenger_name"].as<std::string>()},
                    {"amount", p["amount"].as<double>()},
                    {"method", p["method"].as<std::string>()},
                    {"payment_timing", p["payment_timing"].as<std::string>()},
                    {"transaction_ref", p["transaction_ref"].as<std::string>()},
                    {"status", p["status"].as<std::string>()},
                    {"paid_at", p["paid_at"].as<std::string>()}
                });
            }
            tx.commit();

            const auto& k = kpis[0];
            return json_res(200, {
                {"kpis", {
                    {"total_users", k["total_users"].as<int>()},
                    {"total_passengers", k["total_passengers"].as<int>()},
                    {"total_drivers", k["total_drivers"].as<int>()},
                    {"pending_drivers", k["pending_drivers"].as<int>()},
                    {"verified_drivers", k["verified_drivers"].as<int>()},
                    {"total_rides", k["total_rides"].as<int>()},
                    {"active_rides", k["active_rides"].as<int>()},
                    {"completed_rides", k["completed_rides"].as<int>()},
                    {"total_revenue", k["total_revenue"].as<double>()}
                }},
                {"users", users_arr},
                {"drivers", drivers_arr},
                {"rides", rides_arr},
                {"payments", pays_arr}
            });
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    CROW_ROUTE(app, "/api/admin/drivers/<int>/verify").methods(crow::HTTPMethod::Post)([](const crow::request& req, int driver_id) {
        auto claims = extract_auth(req);
        if (!claims || claims->role != "admin") return json_res(403, {{"error", "Admin access required"}});
        try {
            auto body = json::parse(req.body);
            std::string status = body.at("status").get<std::string>();
            if (status != "verified" && status != "rejected" && status != "pending") {
                return json_res(400, {{"error", "Invalid verification status"}});
            }
            std::string doc_status = (status == "verified") ? "approved" : (status == "rejected" ? "rejected" : "pending");
            bool avail = (status == "verified");

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            tx.exec("UPDATE drivers SET verification_status = $2, is_available = $3 WHERE id = $1", pqxx::params{driver_id, status, avail});
            tx.exec("UPDATE driver_documents SET status = $2 WHERE driver_id = $1", pqxx::params{driver_id, doc_status});
            tx.commit();
            return json_res(200, {{"driver_id", driver_id}, {"verification_status", status}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    CROW_ROUTE(app, "/api/admin/users/<int>/toggle").methods(crow::HTTPMethod::Post)([](const crow::request& req, int user_id) {
        auto claims = extract_auth(req);
        if (!claims || claims->role != "admin") return json_res(403, {{"error", "Admin access required"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec("UPDATE users SET is_active = NOT is_active WHERE id = $1 RETURNING is_active", pqxx::params{user_id});
            tx.commit();
            if (res.empty()) return json_res(404, {{"error", "User not found"}});
            return json_res(200, {{"user_id", user_id}, {"is_active", res[0]["is_active"].as<bool>()}});
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    // 20. CONTACT / SUPPORT TICKETS (STRICTLY AUTH-GATED SO ONLY LOGGED-IN USERS PERSIST TO DB)
    CROW_ROUTE(app, "/api/contact").methods(crow::HTTPMethod::Post)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) {
            return json_res(401, {{"error", "Please sign in with your customer details to submit and save a support ticket."}});
        }
        try {
            auto body = json::parse(req.body);
            std::string name = body.value("name", claims->name);
            std::string email = body.value("email", claims->email);
            std::string category = body.value("category", "general");
            std::string subject = body.at("subject").get<std::string>();
            std::string message = body.at("message").get<std::string>();

            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            auto res = tx.exec(
                "INSERT INTO support_tickets (user_id, name, email, category, subject, message) "
                "VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, status, created_at",
                pqxx::params{claims->user_id, name, email, category, subject, message}
            );
            tx.commit();
            return json_res(201, {
                {"ticket", {
                    {"id", res[0]["id"].as<int>()},
                    {"name", name},
                    {"email", email},
                    {"category", category},
                    {"subject", subject},
                    {"message", message},
                    {"status", res[0]["status"].as<std::string>()},
                    {"created_at", res[0]["created_at"].as<std::string>()}
                }}
            });
        } catch (const std::exception& e) {
            return json_res(400, {{"error", e.what()}});
        }
    });

    CROW_ROUTE(app, "/api/contact").methods(crow::HTTPMethod::Get)([](const crow::request& req) {
        auto claims = extract_auth(req);
        if (!claims) return json_res(401, {{"error", "Unauthorized"}});
        try {
            auto conn = riderx::db::connect();
            pqxx::work tx(conn);
            pqxx::result res = (claims->role == "admin")
                ? tx.exec("SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 50")
                : tx.exec("SELECT * FROM support_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50", pqxx::params{claims->user_id});
            json arr = json::array();
            for (const auto& t : res) {
                arr.push_back({
                    {"id", t["id"].as<int>()},
                    {"name", t["name"].as<std::string>()},
                    {"email", t["email"].as<std::string>()},
                    {"category", t["category"].as<std::string>()},
                    {"subject", t["subject"].as<std::string>()},
                    {"message", t["message"].as<std::string>()},
                    {"status", t["status"].as<std::string>()},
                    {"created_at", t["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return json_res(200, {{"tickets", arr}});
        } catch (const std::exception& e) {
            return json_res(500, {{"error", e.what()}});
        }
    });

    int port = 8085;
    if (const char* env_port = std::getenv("RIDERX_PORT")) {
        port = std::atoi(env_port);
    }

    std::cout << "Rider X C++20 Crow Server listening on port " << port << std::endl;
    app.port(port).multithreaded().run();

    curl_global_cleanup();
    return 0;
}
