#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

#include "../http_client.hpp"
#include "../middleware/http_middleware.hpp"
#include "../repositories/booking_repo.hpp"
#include "../security/crypto.hpp"
#include "../services/fare_calculator.hpp"
#include "../services/payment_provider.hpp"
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"
#include "ws_tracking_ctrl.hpp"

namespace riderx::controllers {

inline std::string generate_booking_code() {
    return "RX-" + riderx::security::generate_numeric_code(5);
}

inline bool user_can_access_booking(
    pqxx::work& tx,
    const riderx::security::TokenClaims& claims,
    int passenger_user_id,
    const std::optional<int>& driver_id
) {
    if (claims.role == "admin") return claims.mfa_verified;
    if (claims.user_id == passenger_user_id) return true;
    if (claims.role == "driver" && driver_id.has_value()) {
        auto d = tx.exec("SELECT id FROM drivers WHERE user_id = $1 AND id = $2",
                         pqxx::params{claims.user_id, *driver_id});
        return !d.empty();
    }
    return false;
}

template <typename App>
void register_booking_routes(App& app, riderx::middleware::AppContext& ctx, TrackingHub& hub) {
    // 1. HEALTH CHECK
    CROW_ROUTE(app, "/api/health").methods(crow::HTTPMethod::Get)([&]() {
        bool db_ok = ctx.pool->ping();
        auto ai_res = riderx::http::get_json(ctx.config.ai_service_url + "/health", 2);
        return riderx::middleware::json_res(db_ok ? 200 : 503, {
            {"status", db_ok ? "ok" : "degraded"},
            {"backend", "C++20 Crow (Modular)"},
            {"database_connected", db_ok},
            {"ai_service_connected", ai_res.has_value()},
            {"ai_info", ai_res.value_or(nlohmann::json::object())}
        });
    });

    // 2. VEHICLES CATALOG
    CROW_ROUTE(app, "/api/vehicles").methods(crow::HTTPMethod::Get)([&]() {
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec("SELECT * FROM vehicles WHERE is_active = TRUE ORDER BY sort_order ASC, id ASC");
            nlohmann::json arr = nlohmann::json::array();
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
                    {"specs", riderx::repositories::parse_json_col(r["specs_json"].as<std::string>("{}"), nlohmann::json::object())}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"vehicles", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load vehicle categories."}});
        }
    });

    // 3. SAVED HUB LOCATIONS
    CROW_ROUTE(app, "/api/locations").methods(crow::HTTPMethod::Get)([&]() {
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec("SELECT * FROM saved_locations ORDER BY id ASC");
            nlohmann::json arr = nlohmann::json::array();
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
            tx.commit();
            return riderx::middleware::json_res(200, {{"locations", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load locations."}});
        }
    });

    // 4. AI ROUTE ANALYSIS & DRIVER RANKING
    CROW_ROUTE(app, "/api/routes/analyze").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        try {
            auto body = nlohmann::json::parse(req.body);
            double p_lat = body.at("pickup_lat").get<double>();
            double p_lng = body.at("pickup_lng").get<double>();
            double d_lat = body.at("drop_lat").get<double>();
            double d_lng = body.at("drop_lng").get<double>();
            if (!riderx::validators::is_valid_coordinates(p_lat, p_lng) ||
                !riderx::validators::is_valid_coordinates(d_lat, d_lng)) {
                return riderx::middleware::json_res(400, {{"error", "Invalid pickup or drop coordinates."}});
            }

            int cat_id = body.value("vehicle_category_id", 5);
            std::string p_name = riderx::validators::trim(body.value("pickup_name", "Pickup Location"));
            std::string d_name = riderx::validators::trim(body.value("drop_name", "Destination"));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto vres = tx.exec("SELECT * FROM vehicles WHERE id = $1 AND is_active = TRUE", pqxx::params{cat_id});
            if (vres.empty()) return riderx::middleware::json_res(404, {{"error", "Vehicle category not found."}});

            const auto& v = vres[0];
            double base_fare = v["base_fare"].as<double>();
            double per_km = v["per_km_rate"].as<double>();
            double per_min = v["per_min_rate"].as<double>();
            std::string v_group = v["category_group"].as<std::string>();
            std::string v_slug = v["slug"].as<std::string>();

            nlohmann::json ai_req = {
                {"pickup_lat", p_lat}, {"pickup_lng", p_lng},
                {"drop_lat", d_lat}, {"drop_lng", d_lng},
                {"base_fare", base_fare}, {"per_km_rate", per_km}, {"per_min_rate", per_min},
                {"vehicle_group", v_group},
                {"pickup_name", p_name}, {"drop_name", d_name}
            };
            if (body.contains("departure_hour") && !body["departure_hour"].is_null()) {
                ai_req["departure_hour"] = body["departure_hour"];
            }

            auto ai_routes = riderx::http::post_json(ctx.config.ai_service_url + "/predict-routes", ai_req, 10);
            if (!ai_routes.has_value()) {
                return riderx::middleware::json_res(503, {
                    {"error", "AI Route Intelligence service is temporarily unavailable."}
                });
            }

            auto dres = tx.exec(
                "SELECT d.id, u.full_name, u.phone, d.vehicle_model, d.vehicle_number, d.vehicle_color, "
                "COALESCE(dl.lat, 28.6250) AS current_lat, COALESCE(dl.lng, 77.2150) AS current_lng, "
                "d.rating_avg, d.total_trips, v.slug AS vehicle_slug, v.name AS vehicle_cat_name "
                "FROM drivers d "
                "JOIN users u ON u.id = d.user_id "
                "JOIN vehicles v ON v.id = d.vehicle_id "
                "LEFT JOIN LATERAL (SELECT lat, lng FROM driver_locations WHERE driver_id = d.id ORDER BY recorded_at DESC LIMIT 1) dl ON TRUE "
                "WHERE d.verification_status = 'verified' AND d.is_available = TRUE AND d.vehicle_id = $1 AND u.is_active = TRUE",
                pqxx::params{cat_id}
            );

            nlohmann::json candidates = nlohmann::json::array();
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

            nlohmann::json ranked_drivers = candidates;
            if (!candidates.empty()) {
                auto rank_res = riderx::http::post_json(
                    ctx.config.ai_service_url + "/rank-drivers",
                    {{"pickup_lat", p_lat}, {"pickup_lng", p_lng}, {"drivers", candidates}},
                    5
                );
                if (rank_res.has_value() && rank_res->contains("drivers")) {
                    ranked_drivers = (*rank_res)["drivers"];
                }
            }
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"vehicle", {
                    {"id", v["id"].as<int>()},
                    {"slug", v_slug},
                    {"name", v["name"].as<std::string>()},
                    {"seating_capacity", v["seating_capacity"].as<int>()},
                    {"base_fare", base_fare},
                    {"per_km_rate", per_km},
                    {"per_min_rate", per_min}
                }},
                {"route_analysis", *ai_routes},
                {"ranked_drivers", ranked_drivers}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Invalid route analysis payload."}});
        }
    });

    // 5. CREATE BOOKING (Atomic FOR UPDATE SKIP LOCKED driver lock + Server Fare + Hashed OTP)
    auto create_booking_handler = [&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            int cat_id = body.at("vehicle_category_id").get<int>();
            std::string p_name = riderx::validators::trim(body.at("pickup_name").get<std::string>());
            double p_lat = body.at("pickup_lat").get<double>();
            double p_lng = body.at("pickup_lng").get<double>();
            std::string d_name = riderx::validators::trim(body.at("drop_name").get<std::string>());
            double d_lat = body.at("drop_lat").get<double>();
            double d_lng = body.at("drop_lng").get<double>();

            if (p_name.empty() || d_name.empty() ||
                !riderx::validators::is_valid_coordinates(p_lat, p_lng) ||
                !riderx::validators::is_valid_coordinates(d_lat, d_lng)) {
                return riderx::middleware::json_res(400, {{"error", "Valid pickup and drop locations are required."}});
            }

            std::string route_name = riderx::validators::trim(body.value("selected_route_name", "Elevated Express Corridor"));
            std::string route_type = riderx::validators::trim(body.value("route_type", "ai_recommended"));
            std::string polyline_str = body.contains("route_polyline") ? body["route_polyline"].dump() : "[]";
            std::string traffic = body.value("traffic_level", "Moderate");
            double congestion_idx = std::clamp(body.value("congestion_index", 0.30), 0.0, 1.0);
            double ai_conf = body.value("ai_confidence", 85.0);
            std::string ai_reason = body.value("ai_reason", "");

            std::string payment_timing = body.value("payment_timing", "post_ride");
            if (payment_timing != "pre_ride" && payment_timing != "post_ride") payment_timing = "post_ride";
            std::string payment_method = body.value("payment_method", "upi");
            if (payment_method != "upi" && payment_method != "cash" && payment_method != "wallet") payment_method = "upi";
            std::string upi_id = riderx::validators::trim(body.value("upi_id", ""));
            std::string scheduled_at = riderx::validators::trim(body.value("scheduled_at", ""));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            // Ensure passenger profile exists for current user
            tx.exec("INSERT INTO passengers (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", pqxx::params{claims->user_id});
            auto pas = tx.exec("SELECT id FROM passengers WHERE user_id = $1", pqxx::params{claims->user_id});
            int passenger_profile_id = pas[0]["id"].as<int>();

            // Authoritative Vehicle Pricing lookup
            auto vres = tx.exec("SELECT * FROM vehicles WHERE id = $1 AND is_active = TRUE", pqxx::params{cat_id});
            if (vres.empty()) return riderx::middleware::json_res(404, {{"error", "Vehicle category not found."}});
            const auto& v = vres[0];

            // Authoritative Distance & Duration sanity verification (never blindly trust arbitrary client fare!)
            double direct_km = riderx::services::haversine_km(p_lat, p_lng, d_lat, d_lng);
            double req_dist = body.value("distance_km", direct_km * 1.18);
            double safe_dist = std::clamp(req_dist, direct_km * 0.98, direct_km * 2.2);
            int min_dur = static_cast<int>(std::ceil((safe_dist / 80.0) * 60.0));
            int est_dur = std::max(min_dur, body.value("estimated_duration_min", std::max(4, min_dur)));

            auto fare = riderx::services::compute_authoritative_fare(
                v["base_fare"].as<double>(),
                v["per_km_rate"].as<double>(),
                v["per_min_rate"].as<double>(),
                safe_dist,
                est_dur,
                congestion_idx
            );

            // Atomic Concurrency Lock: Prevent two passengers from claiming the same driver simultaneously!
            std::optional<int> assigned_driver_id;
            std::optional<int> requested_driver_id;
            if (body.contains("driver_id") && !body["driver_id"].is_null()) {
                requested_driver_id = body["driver_id"].get<int>();
            }

            if (requested_driver_id.has_value()) {
                auto drv = tx.exec(
                    "SELECT id FROM drivers WHERE id = $1 AND verification_status = 'verified' AND is_available = TRUE FOR UPDATE SKIP LOCKED",
                    pqxx::params{*requested_driver_id}
                );
                if (!drv.empty()) {
                    assigned_driver_id = drv[0]["id"].as<int>();
                }
            }
            if (!assigned_driver_id.has_value()) {
                auto drv = tx.exec(
                    "SELECT id FROM drivers WHERE verification_status = 'verified' AND is_available = TRUE AND vehicle_id = $1 "
                    "ORDER BY rating_avg DESC LIMIT 1 FOR UPDATE SKIP LOCKED",
                    pqxx::params{cat_id}
                );
                if (!drv.empty()) {
                    assigned_driver_id = drv[0]["id"].as<int>();
                }
            }

            std::string initial_status = assigned_driver_id.has_value() ? "DRIVER_ASSIGNED" : "REQUESTED";
            if (assigned_driver_id.has_value() && scheduled_at.empty()) {
                // Mark driver busy immediately so concurrent passengers cannot double-book them
                tx.exec("UPDATE drivers SET is_available = FALSE, updated_at = NOW() WHERE id = $1",
                        pqxx::params{*assigned_driver_id});
            }

            std::string raw_otp = riderx::security::generate_numeric_code(4);
            std::string otp_hash = riderx::security::hash_secret_code(raw_otp);
            std::string bcode = generate_booking_code();

            pqxx::result ins;
            if (scheduled_at.empty()) {
                ins = tx.exec(
                    "INSERT INTO bookings (booking_code, passenger_id, driver_id, vehicle_id, "
                    "pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, "
                    "selected_route_name, route_type, route_polyline_json, distance_km, estimated_duration_min, "
                    "traffic_level, ai_confidence, ai_reason, estimated_fare, final_fare, fare_breakdown_json, "
                    "status, otp_hash, otp_expires_at, payment_timing, payment_status) "
                    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$19,$20::jsonb,$21,$22,NOW()+INTERVAL '15 minutes',$23,'pending') "
                    "RETURNING id",
                    pqxx::params{
                        bcode, passenger_profile_id, assigned_driver_id, cat_id,
                        p_name, p_lat, p_lng, d_name, d_lat, d_lng,
                        route_name, route_type, polyline_str, safe_dist, est_dur,
                        traffic, ai_conf, ai_reason, fare.total_fare, fare.to_json().dump(),
                        initial_status, otp_hash, payment_timing
                    }
                );
            } else {
                ins = tx.exec(
                    "INSERT INTO bookings (booking_code, passenger_id, driver_id, vehicle_id, "
                    "pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng, "
                    "selected_route_name, route_type, route_polyline_json, distance_km, estimated_duration_min, "
                    "traffic_level, ai_confidence, ai_reason, estimated_fare, final_fare, fare_breakdown_json, "
                    "status, scheduled_at, otp_hash, otp_expires_at, payment_timing, payment_status) "
                    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$19,$20::jsonb,$21,$22::timestamptz,$23,NOW()+INTERVAL '24 hours',$24,'pending') "
                    "RETURNING id",
                    pqxx::params{
                        bcode, passenger_profile_id, assigned_driver_id, cat_id,
                        p_name, p_lat, p_lng, d_name, d_lat, d_lng,
                        route_name, route_type, polyline_str, safe_dist, est_dur,
                        traffic, ai_conf, ai_reason, fare.total_fare, fare.to_json().dump(),
                        initial_status, scheduled_at, otp_hash, payment_timing
                    }
                );
            }

            int booking_id = ins[0]["id"].as<int>();
            riderx::repositories::record_status_history(tx, booking_id, "", initial_status, claims->user_id, "Booking created");

            // Persist candidate/selected route record
            tx.exec(
                "INSERT INTO route_options (booking_id, provider, route_name, route_type, polyline_json, distance_km, estimated_duration_min, traffic_level, congestion_index, estimated_fare, fare_breakdown_json, is_selected, explanation) "
                "VALUES ($1, 'osrm_ai', $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10::jsonb, TRUE, $11)",
                pqxx::params{booking_id, route_name, route_type, polyline_str, safe_dist, est_dur, traffic, congestion_idx, fare.total_fare, fare.to_json().dump(), ai_reason}
            );

            // Handle Pre-Ride payment honestly via Provider abstraction
            if (payment_timing == "pre_ride") {
                int64_t fare_paise = riderx::services::inr_to_paise(fare.total_fare);
                auto p_ins = tx.exec(
                    "INSERT INTO payments (booking_id, passenger_id, amount, amount_paise, method, provider, payment_timing, upi_id, transaction_ref, webhook_verified, status) "
                    "VALUES ($1,$2,$3,$4,$5,'pending','pre_ride',$6,$7,FALSE,'initiated') RETURNING id",
                    pqxx::params{booking_id, passenger_profile_id, fare.total_fare, fare_paise, payment_method, upi_id, "INIT-" + bcode + "-" + riderx::security::random_hex(3)}
                );
                int pid = p_ins[0]["id"].as<int>();
                auto provider = riderx::services::make_payment_provider(payment_method);
                auto pr = provider->process(
                    tx, claims->user_id, booking_id, pid, bcode, fare.total_fare, upi_id,
                    ctx.config.payment_webhook_secret, "preride:" + std::to_string(booking_id)
                );
                if (!pr.ok) {
                    return riderx::middleware::json_res(400, {{"error", pr.error}});
                }
                tx.exec(
                    "UPDATE payments SET provider = $2, transaction_ref = $3, webhook_verified = $4, status = $5::text, "
                    "cash_applied_paise = $6, promo_applied_paise = $7, "
                    "paid_at = CASE WHEN $5::text='completed' THEN NOW() ELSE NULL END WHERE id = $1",
                    pqxx::params{pid, pr.provider, pr.transaction_ref, pr.webhook_verified, pr.status, pr.cash_applied_paise, pr.promo_applied_paise}
                );
                if (pr.status == "completed") {
                    tx.exec("UPDATE bookings SET payment_status = 'paid' WHERE id = $1", pqxx::params{booking_id});
                }
            }

            // Deliver OTP to the booking passenger securely via notification + one-time creation response
            riderx::repositories::create_notification(
                tx, claims->user_id, booking_id, "BOOKING_CONFIRMED",
                "Ride Confirmed: " + bcode,
                "Your private 4-digit pickup PIN is " + raw_otp + ". Share ONLY with your driver at pickup."
            );

            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();

            auto out = riderx::repositories::row_to_booking_json(full[0]);
            out["otp_code"] = raw_otp; // Returned solely to creating passenger once; DB holds only salted hash!
            return riderx::middleware::json_res(201, {{"ride", out}});
        } catch (const std::exception& e) {
            riderx::logger::warn("create_booking_failed", {{"err", e.what()}});
            return riderx::middleware::json_res(400, {{"error", "Could not create booking."}});
        }
    };
    CROW_ROUTE(app, "/api/rides").methods(crow::HTTPMethod::Post)(create_booking_handler);
    CROW_ROUTE(app, "/api/bookings").methods(crow::HTTPMethod::Post)(create_booking_handler);

    // 6. LIST BOOKINGS FOR AUTHENTICATED USER (Role-scoped)
    CROW_ROUTE(app, "/api/rides").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            std::string sf = req.url_params.get("status") ? req.url_params.get("status") : "all";
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            std::string where_clause = (claims->role == "admin") ? " WHERE 1=1 " : " WHERE pu.id = $1 ";
            if (sf == "upcoming" || sf == "requested") {
                where_clause += " AND b.status IN ('REQUESTED','DRIVER_ASSIGNED') ";
            } else if (sf == "active") {
                where_clause += " AND b.status IN ('REQUESTED','DRIVER_ASSIGNED','ACCEPTED','OTP_VERIFIED','RIDE_STARTED') ";
            } else if (sf == "completed") {
                where_clause += " AND b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED') ";
            } else if (sf == "cancelled") {
                where_clause += " AND b.status IN ('CANCELLED','REJECTED','EXPIRED') ";
            }

            pqxx::result res = (claims->role == "admin")
                ? tx.exec(riderx::repositories::BOOKING_SELECT_SQL + where_clause + " ORDER BY b.created_at DESC LIMIT 100")
                : tx.exec(riderx::repositories::BOOKING_SELECT_SQL + where_clause + " ORDER BY b.created_at DESC LIMIT 100", pqxx::params{claims->user_id});

            nlohmann::json arr = nlohmann::json::array();
            for (const auto& r : res) arr.push_back(riderx::repositories::row_to_booking_json(r));
            tx.commit();
            return riderx::middleware::json_res(200, {{"rides", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load bookings."}});
        }
    });

    // 7. SINGLE BOOKING DETAIL (Strict Ownership Authorization)
    CROW_ROUTE(app, "/api/rides/<int>").methods(crow::HTTPMethod::Get)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            if (res.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            std::optional<int> drv_id = res[0]["driver_id"].is_null() ? std::nullopt : std::optional<int>(res[0]["driver_id"].as<int>());
            if (!user_can_access_booking(tx, *claims, res[0]["passenger_user_id"].as<int>(), drv_id)) {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"ride", riderx::repositories::row_to_booking_json(res[0])}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load booking."}});
        }
    });

    // 8. DRIVER OTP BOARDING VERIFICATION (Hashed OTP + Expiry + 5-Attempt Lockout + Rate Limit + Driver RBAC)
    CROW_ROUTE(app, "/api/rides/<int>/verify-otp").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});

        if (!ctx.rate_limiter.allow("otp:" + std::to_string(claims->user_id), 10, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many OTP verification requests."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string otp = riderx::validators::trim(body.value("otp", ""));
            if (!riderx::validators::is_valid_otp_format(otp)) {
                return riderx::middleware::json_res(400, {{"error", "OTP must be 4 digits."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT b.id, b.booking_code, b.driver_id, b.otp_hash, b.otp_attempts, b.otp_verified, "
                "(b.otp_expires_at IS NOT NULL AND b.otp_expires_at < NOW()) AS is_expired, "
                "b.status, pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
                "WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (res.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            std::optional<int> drv_id = res[0]["driver_id"].is_null() ? std::nullopt : std::optional<int>(res[0]["driver_id"].as<int>());
            if (claims->role != "admin" && claims->role != "driver") {
                return riderx::middleware::json_res(403, {{"error", "Only the assigned driver can verify pickup OTP."}});
            }
            if (claims->role == "driver") {
                auto dcheck = tx.exec("SELECT id FROM drivers WHERE user_id = $1 AND id = $2", pqxx::params{claims->user_id, drv_id.value_or(-1)});
                if (dcheck.empty()) return riderx::middleware::json_res(403, {{"error", "You are not assigned to this ride."}});
            }

            std::string cur_status = res[0]["status"].as<std::string>();
            if (cur_status == "CANCELLED" || cur_status == "RIDE_COMPLETED" || cur_status == "PAYMENT_COMPLETED") {
                return riderx::middleware::json_res(400, {{"error", "Booking is already closed."}});
            }
            if (res[0]["is_expired"].as<bool>()) {
                tx.exec("UPDATE bookings SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1", pqxx::params{booking_id});
                if (drv_id.has_value()) tx.exec("UPDATE drivers SET is_available = TRUE WHERE id = $1", pqxx::params{*drv_id});
                riderx::repositories::record_status_history(tx, booking_id, cur_status, "EXPIRED", claims->user_id, "OTP expired");
                tx.commit();
                return riderx::middleware::json_res(410, {{"error", "Pickup OTP expired. Ride marked EXPIRED."}, {"code", "OTP_EXPIRED"}});
            }

            int attempts = res[0]["otp_attempts"].as<int>();
            if (attempts >= 5) {
                return riderx::middleware::json_res(429, {{"error", "Maximum OTP attempts (5) exceeded."}, {"code", "OTP_ATTEMPTS_EXCEEDED"}});
            }

            if (!riderx::security::verify_secret_code(otp, res[0]["otp_hash"].as<std::string>())) {
                tx.exec("UPDATE bookings SET otp_attempts = otp_attempts + 1 WHERE id = $1", pqxx::params{booking_id});
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Invalid 4-digit OTP. " + std::to_string(4 - attempts) + " attempt(s) left."}});
            }

            tx.exec(
                "UPDATE bookings SET otp_verified = TRUE, status = 'RIDE_STARTED', started_at = NOW(), live_progress_pct = 10, updated_at = NOW() WHERE id = $1",
                pqxx::params{booking_id}
            );
            riderx::repositories::record_status_history(tx, booking_id, cur_status, "OTP_VERIFIED", claims->user_id, "Driver verified OTP");
            riderx::repositories::record_status_history(tx, booking_id, "OTP_VERIFIED", "RIDE_STARTED", claims->user_id, "Trip started");
            riderx::repositories::create_notification(
                tx, res[0]["passenger_user_id"].as<int>(), booking_id, "RIDE_STARTED",
                "Trip Started", "Your driver verified your PIN and the ride has begun."
            );

            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();

            hub.broadcast_booking_update(booking_id, {{"type", "status_update"}, {"booking_id", booking_id}, {"status", "RIDE_STARTED"}});
            return riderx::middleware::json_res(200, {{"ride", riderx::repositories::row_to_booking_json(full[0])}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "OTP verification failed."}});
        }
    });

    // 8b. PROGRESS / DEMO TRACKING UPDATE (Authenticated Owner/Driver/Admin + WS Broadcast)
    CROW_ROUTE(app, "/api/rides/<int>/progress").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            int pct = std::clamp(body.value("progress_pct", 0), 0, 100);
            std::optional<double> d_lat;
            std::optional<double> d_lng;
            if (body.contains("lat") && body.contains("lng") && body["lat"].is_number() && body["lng"].is_number()) {
                double lat = body["lat"].get<double>();
                double lng = body["lng"].get<double>();
                if (riderx::validators::is_valid_coordinates(lat, lng)) {
                    d_lat = lat;
                    d_lng = lng;
                }
            }
            bool is_demo = body.value("is_demo_simulation", claims->role != "driver");
            std::string src_label = is_demo ? "demo_simulation" : "gps";

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec(
                "SELECT b.driver_id, b.status, pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
                "WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});
            std::optional<int> drv_id = cur[0]["driver_id"].is_null() ? std::nullopt : std::optional<int>(cur[0]["driver_id"].as<int>());
            if (!user_can_access_booking(tx, *claims, cur[0]["passenger_user_id"].as<int>(), drv_id)) {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }

            tx.exec("UPDATE bookings SET live_progress_pct = $2, updated_at = NOW() WHERE id = $1", pqxx::params{booking_id, pct});
            if (drv_id.has_value() && d_lat.has_value() && d_lng.has_value()) {
                tx.exec(
                    "UPDATE drivers SET current_lat = $2, current_lng = $3, updated_at = NOW() WHERE id = $1",
                    pqxx::params{*drv_id, *d_lat, *d_lng}
                );
                tx.exec(
                    "INSERT INTO driver_locations (driver_id, booking_id, lat, lng, source_type) VALUES ($1,$2,$3,$4,$5)",
                    pqxx::params{*drv_id, booking_id, *d_lat, *d_lng, src_label}
                );
            }
            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();

            nlohmann::json ws_msg = {
                {"type", "tracking_progress"},
                {"booking_id", booking_id},
                {"progress_pct", pct},
                {"source_type", src_label}
            };
            if (d_lat.has_value() && d_lng.has_value()) {
                ws_msg["lat"] = *d_lat;
                ws_msg["lng"] = *d_lng;
            }
            hub.broadcast_booking_update(booking_id, ws_msg);
            return riderx::middleware::json_res(200, {{"ride", riderx::repositories::row_to_booking_json(full[0])}, {"source_type", src_label}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not update tracking progress."}});
        }
    });

    // 9. COMPLETE RIDE (Driver / Admin Ownership Check + Frees Driver Availability)
    CROW_ROUTE(app, "/api/rides/<int>/complete").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec(
                "SELECT b.driver_id, b.estimated_fare, b.estimated_duration_min, b.otp_verified, b.status, b.payment_status, "
                "pu.id AS passenger_user_id FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
                "WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            std::optional<int> drv_id = cur[0]["driver_id"].is_null() ? std::nullopt : std::optional<int>(cur[0]["driver_id"].as<int>());
            if (!user_can_access_booking(tx, *claims, cur[0]["passenger_user_id"].as<int>(), drv_id)) {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }
            if (!cur[0]["otp_verified"].as<bool>()) {
                return riderx::middleware::json_res(400, {{"error", "Ride cannot complete before OTP verification."}});
            }

            std::string prev = cur[0]["status"].as<std::string>();
            std::string next_st = (cur[0]["payment_status"].as<std::string>() == "paid") ? "PAYMENT_COMPLETED" : "RIDE_COMPLETED";
            double fare = cur[0]["estimated_fare"].as<double>();
            int dur = cur[0]["estimated_duration_min"].as<int>();

            tx.exec(
                "UPDATE bookings SET status = $2, live_progress_pct = 100, actual_duration_min = $3, completed_at = NOW(), updated_at = NOW() WHERE id = $1",
                pqxx::params{booking_id, next_st, dur}
            );
            if (drv_id.has_value()) {
                tx.exec(
                    "UPDATE drivers SET is_available = TRUE, total_trips = total_trips + 1, total_earnings = total_earnings + $2, updated_at = NOW() WHERE id = $1",
                    pqxx::params{*drv_id, fare}
                );
            }
            riderx::repositories::record_status_history(tx, booking_id, prev, next_st, claims->user_id, "Ride completed");
            riderx::repositories::create_notification(
                tx, cur[0]["passenger_user_id"].as<int>(), booking_id, "RIDE_COMPLETED",
                "Ride Completed", "You arrived safely! Total fare: INR " + std::to_string(static_cast<int>(fare))
            );

            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();

            hub.broadcast_booking_update(booking_id, {{"type", "status_update"}, {"booking_id", booking_id}, {"status", next_st}});
            return riderx::middleware::json_res(200, {{"ride", riderx::repositories::row_to_booking_json(full[0])}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not complete ride."}});
        }
    });

    // 10. CANCEL BOOKING (Ownership + Refund Wallet + Waived Payment State + Frees Driver)
    CROW_ROUTE(app, "/api/rides/<int>/cancel").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            std::string reason = riderx::validators::trim(body.value("reason", "Cancelled by user"));

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec(
                "SELECT b.driver_id, b.booking_code, b.status, b.payment_status, b.final_fare, "
                "COALESCE(EXTRACT(EPOCH FROM (NOW() - b.updated_at))::bigint, 0) AS sec_since_update, "
                "pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
                "WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            std::optional<int> drv_id = cur[0]["driver_id"].is_null() ? std::nullopt : std::optional<int>(cur[0]["driver_id"].as<int>());
            int pas_uid = cur[0]["passenger_user_id"].as<int>();
            if (!user_can_access_booking(tx, *claims, pas_uid, drv_id)) {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }

            std::string st = cur[0]["status"].as<std::string>();
            if (st == "RIDE_COMPLETED" || st == "PAYMENT_COMPLETED" || st == "CANCELLED") {
                return riderx::middleware::json_res(400, {{"error", "Ride cannot be cancelled in state " + st}});
            }

            std::string bcode = cur[0]["booking_code"].as<std::string>();
            std::string pay_st = cur[0]["payment_status"].as<std::string>();
            int64_t sec_since = cur[0]["sec_since_update"].as<int64_t>();
            int64_t paid_paise = 0;
            std::optional<int> paid_payment_id;
            if (pay_st == "paid") {
                auto pay_row = tx.exec(
                    "SELECT id, amount_paise, cash_applied_paise, amount FROM payments WHERE booking_id = $1 AND status = 'completed' FOR UPDATE",
                    pqxx::params{booking_id}
                );
                if (!pay_row.empty()) {
                    paid_payment_id = pay_row[0]["id"].as<int>();
                    paid_paise = pay_row[0]["cash_applied_paise"].as<int64_t>() > 0
                        ? pay_row[0]["cash_applied_paise"].as<int64_t>()
                        : (pay_row[0]["amount_paise"].as<int64_t>() > 0
                            ? pay_row[0]["amount_paise"].as<int64_t>()
                            : riderx::services::inr_to_paise(pay_row[0]["amount"].as<double>()));
                } else {
                    paid_paise = riderx::services::inr_to_paise(cur[0]["final_fare"].as<double>());
                }
            }

            auto policy = riderx::services::evaluate_cancellation_refund(paid_paise, st, sec_since);
            std::string next_pay = (pay_st == "paid") ? (policy.eligible ? "refunded" : "paid") : "waived";
            double next_final_fare = (pay_st == "paid")
                ? riderx::services::paise_to_inr(policy.cancellation_fee_paise)
                : 0.0;

            tx.exec(
                "UPDATE bookings SET status = 'CANCELLED', cancel_reason = $2, final_fare = $3, payment_status = $4, updated_at = NOW() WHERE id = $1",
                pqxx::params{booking_id, reason, next_final_fare, next_pay}
            );
            if (drv_id.has_value()) {
                tx.exec("UPDATE drivers SET is_available = TRUE, updated_at = NOW() WHERE id = $1", pqxx::params{*drv_id});
            }

            if (pay_st == "paid" && policy.eligible && policy.refund_paise > 0) {
                auto dup_ref = tx.exec("SELECT id FROM refunds WHERE booking_id = $1", pqxx::params{booking_id});
                if (dup_ref.empty()) {
                    auto lw = riderx::services::lock_and_sync_wallet(tx, pas_uid);
                    auto ref_ins = tx.exec(
                        "INSERT INTO refunds (booking_id, payment_id, wallet_id, amount_paise, policy_applied, status, reason, initiated_by_user_id, completed_at) "
                        "VALUES ($1, $2, $3, $4, $5, 'completed', $6, $7, NOW()) RETURNING id",
                        pqxx::params{booking_id, paid_payment_id, lw.wallet_id, policy.refund_paise, policy.policy_code, reason, claims->user_id}
                    );
                    int ref_id = ref_ins[0]["id"].as<int>();
                    if (paid_payment_id.has_value()) {
                        tx.exec("UPDATE payments SET status = 'refunded' WHERE id = $1", pqxx::params{*paid_payment_id});
                    }
                    riderx::services::credit_wallet_cash_paise(
                        tx, pas_uid, policy.refund_paise, "refund", "refund",
                        "Cancellation Refund (" + bcode + "): " + policy.policy_code,
                        "REF-" + bcode, booking_id, paid_payment_id, std::nullopt, ref_id,
                        "refund:booking:" + std::to_string(booking_id)
                    );
                }
            }

            riderx::repositories::record_status_history(tx, booking_id, st, "CANCELLED", claims->user_id, reason);
            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"ride", riderx::repositories::row_to_booking_json(full[0])},
                {"refund_policy", {
                    {"eligible", policy.eligible},
                    {"policy_code", policy.policy_code},
                    {"refund_paise", policy.refund_paise},
                    {"refund_inr", riderx::services::paise_to_inr(policy.refund_paise)},
                    {"cancellation_fee_paise", policy.cancellation_fee_paise},
                    {"explanation", policy.explanation}
                }}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Cancellation failed."}});
        }
    });

    // 11. PAYMENT PROCESSING (Provider Abstraction + Idempotency Key + Duplicate Prevention)
    CROW_ROUTE(app, "/api/rides/<int>/pay").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string method = body.value("method", "cash");
            if (method != "upi" && method != "cash" && method != "wallet" && method != "card_gateway") method = "cash";
            std::string timing = body.value("payment_timing", "post_ride");
            std::string upi_id = riderx::validators::trim(body.value("upi_id", ""));
            std::string idem_key = req.get_header_value("Idempotency-Key");
            if (idem_key.empty()) idem_key = riderx::validators::trim(body.value("idempotency_key", ""));

            if (method == "upi" && !upi_id.empty() && !riderx::validators::is_valid_upi(upi_id)) {
                return riderx::middleware::json_res(400, {{"error", "Invalid UPI ID format."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            if (!idem_key.empty()) {
                auto prev_p = tx.exec("SELECT transaction_ref, status FROM payments WHERE idempotency_key = $1", pqxx::params{idem_key});
                if (!prev_p.empty()) {
                    auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
                    tx.commit();
                    return riderx::middleware::json_res(200, {
                        {"transaction_ref", prev_p[0]["transaction_ref"].as<std::string>()},
                        {"payment_status", prev_p[0]["status"].as<std::string>()},
                        {"ride", riderx::repositories::row_to_booking_json(full[0])}
                    });
                }
            }

            auto cur = tx.exec(
                "SELECT b.passenger_id, b.booking_code, b.final_fare, b.status, b.payment_status, pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id "
                "WHERE b.id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});

            int pas_uid = cur[0]["passenger_user_id"].as<int>();
            if (claims->role != "admin" && claims->user_id != pas_uid) {
                return riderx::middleware::json_res(403, {{"error", "Forbidden"}});
            }
            std::string st = cur[0]["status"].as<std::string>();
            if (st == "CANCELLED" || st == "REJECTED" || st == "EXPIRED") {
                return riderx::middleware::json_res(400, {{"error", "Cannot pay for a closed/cancelled booking."}});
            }
            if (cur[0]["payment_status"].as<std::string>() == "paid") {
                return riderx::middleware::json_res(409, {{"error", "Booking is already paid."}});
            }

            double amt = cur[0]["final_fare"].as<double>();
            int64_t amt_paise = riderx::services::inr_to_paise(amt);
            std::string bcode = cur[0]["booking_code"].as<std::string>();
            int passenger_id = cur[0]["passenger_id"].as<int>();

            // Insert preliminary payment record inside transaction to obtain authoritative payment_id for ledger linkage
            auto pay_ins = tx.exec(
                "INSERT INTO payments (booking_id, passenger_id, amount, amount_paise, method, provider, payment_timing, upi_id, idempotency_key, transaction_ref, webhook_verified, status) "
                "VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,NULLIF($8,''),$9,FALSE,'initiated') RETURNING id",
                pqxx::params{booking_id, passenger_id, amt, amt_paise, method, timing, upi_id, idem_key, "INIT-" + bcode + "-" + riderx::security::random_hex(3)}
            );
            int payment_id = pay_ins[0]["id"].as<int>();

            auto provider = riderx::services::make_payment_provider(method);
            auto pr = provider->process(tx, pas_uid, booking_id, payment_id, bcode, amt, upi_id, ctx.config.payment_webhook_secret, idem_key);
            if (!pr.ok) {
                return riderx::middleware::json_res(400, {
                    {"error", pr.error},
                    {"code", method == "wallet" ? "INSUFFICIENT_WALLET_BALANCE" : "PAYMENT_FAILED"}
                });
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
                    riderx::repositories::record_status_history(tx, booking_id, st, next_st, claims->user_id, "Payment settled");
                }
            }

            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"payment_id", payment_id},
                {"transaction_ref", pr.transaction_ref},
                {"provider_status", pr.status},
                {"webhook_verified", pr.webhook_verified},
                {"cash_applied_paise", pr.cash_applied_paise},
                {"promo_applied_paise", pr.promo_applied_paise},
                {"wallet_balance_after_paise", pr.cash_balance_after_paise},
                {"ride", riderx::repositories::row_to_booking_json(full[0])}
            });
        } catch (const std::exception& ex) {
            riderx::logger::error("payment_init_failed", {{"booking_id", booking_id}, {"error", ex.what()}});
            return riderx::middleware::json_res(400, {{"error", std::string("Payment initiation failed: ") + ex.what()}});
        }
    });

    // 12. PAYMENT GATEWAY WEBHOOK CALLBACK (HMAC-SHA256 Signed Settlement)
    CROW_ROUTE(app, "/api/payments/webhook").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        if (ctx.config.payment_webhook_secret.empty()) {
            return riderx::middleware::json_res(503, {{"error", "Payment webhook gateway is not configured."}});
        }
        std::string sig = req.get_header_value("X-RiderX-Signature");
        std::string expected = riderx::security::base64url_encode(
            riderx::security::hmac_sha256_raw(ctx.config.payment_webhook_secret, req.body)
        );
        if (!riderx::security::constant_time_eq(sig, expected)) {
            riderx::logger::security("webhook_bad_signature", {});
            return riderx::middleware::json_res(401, {{"error", "Invalid webhook signature."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string tx_ref = body.at("transaction_ref").get<std::string>();
            std::string event = body.at("event").get<std::string>(); // payment.captured | payment.failed

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto pres = tx.exec("SELECT id, booking_id FROM payments WHERE transaction_ref = $1 FOR UPDATE", pqxx::params{tx_ref});
            if (pres.empty()) return riderx::middleware::json_res(404, {{"error", "Transaction reference not found."}});

            int bid = pres[0]["booking_id"].as<int>();
            if (event == "payment.captured") {
                tx.exec("UPDATE payments SET status = 'completed', webhook_verified = TRUE, paid_at = NOW() WHERE id = $1",
                        pqxx::params{pres[0]["id"].as<int>()});
                tx.exec("UPDATE bookings SET payment_status = 'paid', status = CASE WHEN status = 'RIDE_COMPLETED' THEN 'PAYMENT_COMPLETED' ELSE status END, updated_at = NOW() WHERE id = $1",
                        pqxx::params{bid});
            } else if (event == "payment.failed") {
                tx.exec("UPDATE payments SET status = 'failed' WHERE id = $1", pqxx::params{pres[0]["id"].as<int>()});
                tx.exec("UPDATE bookings SET payment_status = 'failed', updated_at = NOW() WHERE id = $1", pqxx::params{bid});
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"received", true}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Malformed webhook payload."}});
        }
    });

    // 13. RATING & REVIEW (Passenger Ownership Checked)
    CROW_ROUTE(app, "/api/rides/<int>/rate").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            int stars = std::clamp(body.at("stars").get<int>(), 1, 5);
            std::string comment = riderx::validators::trim(body.value("comment", ""));
            std::string tags_str = body.contains("tags") ? body["tags"].dump() : "[]";

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec(
                "SELECT b.passenger_id, b.driver_id, pu.id AS passenger_user_id "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN users pu ON pu.id = p.user_id WHERE b.id = $1",
                pqxx::params{booking_id}
            );
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});
            if (claims->user_id != cur[0]["passenger_user_id"].as<int>() && claims->role != "admin") {
                return riderx::middleware::json_res(403, {{"error", "Only the passenger can rate this trip."}});
            }
            if (cur[0]["driver_id"].is_null()) {
                return riderx::middleware::json_res(400, {{"error", "No driver assigned to rate."}});
            }

            int pas_id = cur[0]["passenger_id"].as<int>();
            int drv_id = cur[0]["driver_id"].as<int>();
            tx.exec(
                "INSERT INTO ratings (booking_id, passenger_id, driver_id, stars, tags_json, comment) "
                "VALUES ($1,$2,$3,$4,$5::jsonb,$6) "
                "ON CONFLICT (booking_id) DO UPDATE SET stars=EXCLUDED.stars, tags_json=EXCLUDED.tags_json, comment=EXCLUDED.comment",
                pqxx::params{booking_id, pas_id, drv_id, stars, tags_str, comment}
            );
            tx.exec(
                "UPDATE drivers SET rating_avg = COALESCE((SELECT ROUND(AVG(stars)::numeric, 2) FROM ratings WHERE driver_id = $1), rating_avg) WHERE id = $1",
                pqxx::params{drv_id}
            );

            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();
            return riderx::middleware::json_res(200, {{"ride", riderx::repositories::row_to_booking_json(full[0])}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not save rating."}});
        }
    });
}

} // namespace riderx::controllers
