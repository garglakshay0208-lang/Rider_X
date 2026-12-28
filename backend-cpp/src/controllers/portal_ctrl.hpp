#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

#include "../http_client.hpp"
#include "../middleware/admin_auth.hpp"
#include "../middleware/http_middleware.hpp"
#include "../repositories/booking_repo.hpp"
#include "../validators/validators.hpp"
#include "ws_tracking_ctrl.hpp"

namespace riderx::controllers {

template <typename App>
void register_portal_routes(App& app, riderx::middleware::AppContext& ctx, TrackingHub& hub) {
    // ======================== PASSENGER PORTAL ========================

    CROW_ROUTE(app, "/api/passenger/profile").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT u.full_name, u.email, u.phone, u.role, COALESCE(p.default_payment_method, 'upi') AS default_payment_method, "
                "COALESCE(p.home_address, '') AS home_address, COALESCE(p.emergency_contact, '') AS emergency_contact "
                "FROM users u LEFT JOIN passengers p ON p.user_id = u.id WHERE u.id = $1",
                pqxx::params{claims->user_id}
            );
            tx.commit();
            if (res.empty()) return riderx::middleware::json_res(404, {{"error", "User not found."}});
            const auto& r = res[0];
            return riderx::middleware::json_res(200, {
                {"profile", {
                    {"full_name", r["full_name"].as<std::string>()},
                    {"email", r["email"].as<std::string>()},
                    {"phone", r["phone"].as<std::string>()},
                    {"role", r["role"].as<std::string>()},
                    {"default_payment_method", r["default_payment_method"].as<std::string>()},
                    {"home_address", r["home_address"].as<std::string>()},
                    {"emergency_contact", r["emergency_contact"].as<std::string>()}
                }}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load profile."}});
        }
    });

    CROW_ROUTE(app, "/api/passenger/profile").methods(crow::HTTPMethod::Put)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string full_name = riderx::validators::trim(body.value("full_name", ""));
            std::string home_addr = riderx::validators::trim(body.value("home_address", ""));
            std::string emergency = riderx::validators::trim(body.value("emergency_contact", ""));
            std::string def_pay = body.value("default_payment_method", "upi");
            if (def_pay != "upi" && def_pay != "cash" && def_pay != "wallet") def_pay = "upi";

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            if (!full_name.empty()) {
                tx.exec("UPDATE users SET full_name = $2, updated_at = NOW() WHERE id = $1",
                        pqxx::params{claims->user_id, full_name});
            }
            tx.exec(
                "INSERT INTO passengers (user_id, default_payment_method, home_address, emergency_contact) "
                "VALUES ($1,$2,$3,$4) "
                "ON CONFLICT (user_id) DO UPDATE SET default_payment_method=EXCLUDED.default_payment_method, home_address=EXCLUDED.home_address, emergency_contact=EXCLUDED.emergency_contact",
                pqxx::params{claims->user_id, def_pay, home_addr, emergency}
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"message", "Profile updated."}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Invalid profile payload."}});
        }
    });

    CROW_ROUTE(app, "/api/passenger/wallet").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, 0.00) ON CONFLICT (user_id) DO NOTHING", pqxx::params{claims->user_id});
            auto w = tx.exec("SELECT id, balance, currency, updated_at FROM wallets WHERE user_id = $1", pqxx::params{claims->user_id});
            int wid = w[0]["id"].as<int>();
            auto txs = tx.exec(
                "SELECT id, booking_id, tx_type, amount, balance_after, description, created_at "
                "FROM wallet_transactions WHERE wallet_id = $1 ORDER BY created_at DESC LIMIT 50",
                pqxx::params{wid}
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& t : txs) {
                arr.push_back({
                    {"id", t["id"].as<int>()},
                    {"booking_id", t["booking_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(t["booking_id"].as<int>())},
                    {"tx_type", t["tx_type"].as<std::string>()},
                    {"amount", t["amount"].as<double>()},
                    {"balance_after", t["balance_after"].as<double>()},
                    {"description", t["description"].as<std::string>()},
                    {"created_at", t["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"balance", w[0]["balance"].as<double>()},
                {"currency", w[0]["currency"].as<std::string>()},
                {"transactions", arr}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Could not load wallet."}});
        }
    });

    CROW_ROUTE(app, "/api/passenger/wallet/topup").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            double amt = body.at("amount").get<double>();
            if (amt <= 0 || amt > 50000) {
                return riderx::middleware::json_res(400, {{"error", "Top-up amount must be between INR 1 and INR 50,000."}});
            }
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, 0.00) ON CONFLICT (user_id) DO NOTHING", pqxx::params{claims->user_id});
            auto w = tx.exec("SELECT id, balance FROM wallets WHERE user_id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            int wid = w[0]["id"].as<int>();
            double next_bal = w[0]["balance"].as<double>() + amt;
            tx.exec("UPDATE wallets SET balance = $2, updated_at = NOW() WHERE id = $1", pqxx::params{wid, next_bal});
            tx.exec(
                "INSERT INTO wallet_transactions (wallet_id, tx_type, amount, balance_after, description) VALUES ($1,'topup',$2,$3,'Demo Wallet Top-up')",
                pqxx::params{wid, amt, next_bal}
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"balance", next_bal}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Invalid top-up amount."}});
        }
    });

    CROW_ROUTE(app, "/api/passenger/notifications").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT id, booking_id, event_type, title, message, is_read, created_at "
                "FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 40",
                pqxx::params{claims->user_id}
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& n : res) {
                arr.push_back({
                    {"id", n["id"].as<int>()},
                    {"booking_id", n["booking_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(n["booking_id"].as<int>())},
                    {"event_type", n["event_type"].as<std::string>()},
                    {"title", n["title"].as<std::string>()},
                    {"message", n["message"].as<std::string>()},
                    {"is_read", n["is_read"].as<bool>()},
                    {"created_at", n["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"notifications", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Could not load notifications."}});
        }
    });

    CROW_ROUTE(app, "/api/passenger/notifications/read").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        tx.exec("UPDATE notifications SET is_read = TRUE WHERE user_id = $1", pqxx::params{claims->user_id});
        tx.commit();
        return riderx::middleware::json_res(200, {{"ok", true}});
    });

    // Expense Analytics
    CROW_ROUTE(app, "/api/analytics/expenses").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto summary = tx.exec(
                "SELECT COUNT(*) FILTER (WHERE b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED')) AS completed_rides, "
                "COUNT(*) FILTER (WHERE b.status IN ('CANCELLED','REJECTED','EXPIRED')) AS cancelled_rides, "
                "COUNT(*) FILTER (WHERE b.status IN ('REQUESTED','DRIVER_ASSIGNED','ACCEPTED','OTP_VERIFIED','RIDE_STARTED')) AS upcoming_rides, "
                "COALESCE(SUM(b.final_fare) FILTER (WHERE b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED') OR b.payment_status = 'paid'), 0) AS total_spent, "
                "COALESCE(SUM(b.distance_km) FILTER (WHERE b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED')), 0) AS total_km, "
                "COALESCE(AVG(b.final_fare) FILTER (WHERE b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED')), 0) AS avg_fare "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id WHERE p.user_id = $1",
                pqxx::params{claims->user_id}
            );

            auto monthly = tx.exec(
                "SELECT TO_CHAR(b.created_at, 'YYYY-MM') AS month_key, TO_CHAR(b.created_at, 'Mon YY') AS month_label, "
                "COUNT(*) AS trips, COALESCE(SUM(b.final_fare), 0) AS spent, COALESCE(SUM(b.distance_km), 0) AS km "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id "
                "WHERE p.user_id = $1 AND b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED') "
                "GROUP BY month_key, month_label ORDER BY month_key ASC",
                pqxx::params{claims->user_id}
            );
            nlohmann::json monthly_arr = nlohmann::json::array();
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
                "SELECT b.pickup_name || ' -> ' || b.drop_name AS corridor, b.selected_route_name, "
                "COUNT(*) AS trips, COALESCE(SUM(b.final_fare), 0) AS spent, "
                "COALESCE(AVG(b.distance_km), 0) AS avg_km, COALESCE(AVG(b.estimated_duration_min), 0) AS avg_min "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id "
                "WHERE p.user_id = $1 AND b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED') "
                "GROUP BY corridor, b.selected_route_name ORDER BY spent DESC",
                pqxx::params{claims->user_id}
            );
            nlohmann::json route_arr = nlohmann::json::array();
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

            auto by_veh = tx.exec(
                "SELECT v.name AS vehicle_name, COUNT(*) AS trips, COALESCE(SUM(b.final_fare), 0) AS spent "
                "FROM bookings b JOIN passengers p ON p.id = b.passenger_id JOIN vehicles v ON v.id = b.vehicle_id "
                "WHERE p.user_id = $1 AND b.status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED') "
                "GROUP BY v.name ORDER BY spent DESC",
                pqxx::params{claims->user_id}
            );
            nlohmann::json veh_arr = nlohmann::json::array();
            for (const auto& v : by_veh) {
                veh_arr.push_back({
                    {"vehicle_name", v["vehicle_name"].as<std::string>()},
                    {"trips", v["trips"].as<int>()},
                    {"spent", v["spent"].as<double>()}
                });
            }
            tx.commit();

            return riderx::middleware::json_res(200, {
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
                {"by_vehicle", veh_arr},
                {"ai_insights", {
                    {"optimal_departure_tip", "Compare elevated express corridors during peak morning/evening rush windows."},
                    {"peak_congestion_window", "08:30-11:00 & 17:30-20:30"}
                }}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Analytics failed."}});
        }
    });

    // Complaints & Contact Tickets
    auto list_complaints_handler = [&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto res = (claims->role == "admin")
            ? tx.exec("SELECT c.*, u.full_name, u.email FROM complaints c JOIN users u ON u.id = c.user_id ORDER BY c.created_at DESC LIMIT 50")
            : tx.exec("SELECT c.*, u.full_name, u.email FROM complaints c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1 ORDER BY c.created_at DESC LIMIT 50", pqxx::params{claims->user_id});
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& t : res) {
            arr.push_back({
                {"id", t["id"].as<int>()},
                {"name", t["full_name"].as<std::string>()},
                {"email", t["email"].as<std::string>()},
                {"category", t["category"].as<std::string>()},
                {"subject", t["subject"].as<std::string>()},
                {"message", t["description"].as<std::string>()},
                {"status", t["status"].as<std::string>()},
                {"admin_notes", t["admin_notes"].as<std::string>()},
                {"created_at", t["created_at"].as<std::string>()}
            });
        }
        tx.commit();
        return riderx::middleware::json_res(200, {{"tickets", arr}});
    };

    auto create_complaint_handler = [&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Please sign in to file a complaint or support ticket."}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string category = riderx::validators::trim(body.value("category", "general"));
            std::string subject = riderx::validators::trim(body.at("subject").get<std::string>());
            std::string msg = riderx::validators::trim(body.value("description", body.value("message", "")));
            std::optional<int> bid;
            if (body.contains("booking_id") && !body["booking_id"].is_null()) bid = body["booking_id"].get<int>();
            if (subject.empty() || msg.empty()) {
                return riderx::middleware::json_res(400, {{"error", "Subject and description are required."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "INSERT INTO complaints (user_id, booking_id, category, subject, description) "
                "VALUES ($1,$2,$3,$4,$5) RETURNING id, status, created_at",
                pqxx::params{claims->user_id, bid, category, subject, msg}
            );
            tx.commit();
            return riderx::middleware::json_res(201, {
                {"ticket", {
                    {"id", res[0]["id"].as<int>()},
                    {"name", claims->name},
                    {"email", claims->email},
                    {"category", category},
                    {"subject", subject},
                    {"message", msg},
                    {"status", res[0]["status"].as<std::string>()},
                    {"created_at", res[0]["created_at"].as<std::string>()}
                }}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Invalid complaint submission."}});
        }
    };
    CROW_ROUTE(app, "/api/contact").methods(crow::HTTPMethod::Get)(list_complaints_handler);
    CROW_ROUTE(app, "/api/contact").methods(crow::HTTPMethod::Post)(create_complaint_handler);
    CROW_ROUTE(app, "/api/passenger/complaints").methods(crow::HTTPMethod::Get)(list_complaints_handler);
    CROW_ROUTE(app, "/api/passenger/complaints").methods(crow::HTTPMethod::Post)(create_complaint_handler);

    // ======================== DRIVER PORTAL ========================

    CROW_ROUTE(app, "/api/driver/dashboard").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims || (claims->role != "driver" && claims->role != "admin")) {
            return riderx::middleware::json_res(403, {{"error", "Driver authorization required."}});
        }
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto dres = tx.exec(
                "SELECT d.*, v.name AS vehicle_category_name, v.slug AS vehicle_slug, v.seating_capacity "
                "FROM drivers d JOIN vehicles v ON v.id = d.vehicle_id WHERE d.user_id = $1",
                pqxx::params{claims->user_id}
            );
            if (dres.empty()) return riderx::middleware::json_res(404, {{"error", "Driver profile not found."}});

            const auto& d = dres[0];
            int drv_id = d["id"].as<int>();
            int vid = d["vehicle_id"].as<int>();

            auto docs = tx.exec("SELECT * FROM driver_documents WHERE driver_id = $1 ORDER BY id ASC", pqxx::params{drv_id});
            nlohmann::json docs_arr = nlohmann::json::array();
            for (const auto& doc : docs) {
                docs_arr.push_back({
                    {"id", doc["id"].as<int>()},
                    {"doc_type", doc["doc_type"].as<std::string>()},
                    {"doc_number", doc["doc_number"].as<std::string>()},
                    {"status", doc["status"].as<std::string>()},
                    {"submitted_at", doc["submitted_at"].as<std::string>()}
                });
            }

            auto rres = tx.exec(
                riderx::repositories::BOOKING_SELECT_SQL +
                " WHERE b.driver_id = $1 OR (b.driver_id IS NULL AND b.status = 'REQUESTED' AND b.vehicle_id = $2) "
                " ORDER BY b.created_at DESC LIMIT 50",
                pqxx::params{drv_id, vid}
            );
            nlohmann::json rides_arr = nlohmann::json::array();
            for (const auto& r : rres) rides_arr.push_back(riderx::repositories::row_to_booking_json(r));
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"driver", {
                    {"id", drv_id},
                    {"vehicle_category_id", vid},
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
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Driver console failed."}});
        }
    });

    CROW_ROUTE(app, "/api/driver/availability").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims || claims->role != "driver") return riderx::middleware::json_res(403, {{"error", "Driver role required."}});
        try {
            auto body = nlohmann::json::parse(req.body);
            bool avail = body.at("is_available").get<bool>();
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec("UPDATE drivers SET is_available = $2, updated_at = NOW() WHERE user_id = $1", pqxx::params{claims->user_id, avail});
            tx.commit();
            return riderx::middleware::json_res(200, {{"is_available", avail}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Invalid availability request."}});
        }
    });

    CROW_ROUTE(app, "/api/driver/location").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims || claims->role != "driver") return riderx::middleware::json_res(403, {{"error", "Driver role required."}});
        try {
            auto body = nlohmann::json::parse(req.body);
            double lat = body.at("lat").get<double>();
            double lng = body.at("lng").get<double>();
            double speed = std::max(0.0, body.value("speed_kmph", 0.0));
            int bid = body.value("booking_id", 0);
            std::string source = body.value("source", "gps");
            if (source != "gps" && source != "websocket" && source != "seed_demo") source = "gps";
            if (!riderx::validators::is_valid_coordinates(lat, lng)) {
                return riderx::middleware::json_res(400, {{"error", "Invalid coordinates."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto d = tx.exec("SELECT id FROM drivers WHERE user_id = $1", pqxx::params{claims->user_id});
            if (d.empty()) return riderx::middleware::json_res(404, {{"error", "Driver profile missing."}});
            tx.exec(
                "INSERT INTO driver_locations (driver_id, lat, lng, speed_kmph, source) VALUES ($1,$2,$3,$4,$5)",
                pqxx::params{d[0]["id"].as<int>(), lat, lng, speed, source}
            );
            tx.commit();

            if (bid > 0) {
                hub.broadcast_booking_update(bid, {
                    {"type", "location_update"}, {"booking_id", bid}, {"lat", lat}, {"lng", lng}, {"speed_kmph", speed}, {"source", source}
                });
            }
            return riderx::middleware::json_res(200, {{"ok", true}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Location update failed."}});
        }
    });

    CROW_ROUTE(app, "/api/driver/kyc").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims || claims->role != "driver") return riderx::middleware::json_res(403, {{"error", "Driver role required."}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string doc_type = riderx::validators::trim(body.at("doc_type").get<std::string>());
            std::string doc_num = riderx::validators::trim(body.at("doc_number").get<std::string>());
            std::string file_url = riderx::validators::trim(body.value("file_url", ""));
            if (doc_type.empty() || doc_num.empty()) return riderx::middleware::json_res(400, {{"error", "Document type and number required."}});

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto d = tx.exec("SELECT id FROM drivers WHERE user_id = $1", pqxx::params{claims->user_id});
            if (d.empty()) return riderx::middleware::json_res(404, {{"error", "Driver not found."}});
            int did = d[0]["id"].as<int>();
            tx.exec(
                "INSERT INTO driver_documents (driver_id, doc_type, doc_number, file_url, status) VALUES ($1,$2,$3,$4,'pending')",
                pqxx::params{did, doc_type, doc_num, file_url}
            );
            tx.commit();
            return riderx::middleware::json_res(201, {{"message", "KYC document submitted for Admin review."}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "KYC submission failed."}});
        }
    });

    CROW_ROUTE(app, "/api/driver/rides/<int>/accept").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims || claims->role != "driver") return riderx::middleware::json_res(403, {{"error", "Driver role required."}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto dres = tx.exec("SELECT id, verification_status FROM drivers WHERE user_id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            if (dres.empty()) return riderx::middleware::json_res(404, {{"error", "Driver profile missing."}});
            if (dres[0]["verification_status"].as<std::string>() != "verified") {
                return riderx::middleware::json_res(403, {{"error", "Admin verification required before accepting rides."}});
            }
            int drv_id = dres[0]["id"].as<int>();

            auto b = tx.exec(
                "SELECT id, driver_id, status FROM bookings WHERE id = $1 FOR UPDATE",
                pqxx::params{booking_id}
            );
            if (b.empty()) return riderx::middleware::json_res(404, {{"error", "Booking not found."}});
            std::string cur_st = b[0]["status"].as<std::string>();
            if (cur_st != "REQUESTED" && !(cur_st == "DRIVER_ASSIGNED" && b[0]["driver_id"].as<int>(-1) == drv_id)) {
                return riderx::middleware::json_res(409, {{"error", "Ride is already accepted or no longer available."}});
            }

            tx.exec("UPDATE bookings SET driver_id = $2, status = 'ACCEPTED', updated_at = NOW() WHERE id = $1", pqxx::params{booking_id, drv_id});
            tx.exec("UPDATE drivers SET is_available = FALSE, updated_at = NOW() WHERE id = $1", pqxx::params{drv_id});
            riderx::repositories::record_status_history(tx, booking_id, cur_st, "ACCEPTED", claims->user_id, "Driver accepted ride");
            auto full = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " WHERE b.id = $1", pqxx::params{booking_id});
            tx.commit();
            return riderx::middleware::json_res(200, {{"ride", riderx::repositories::row_to_booking_json(full[0])}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Accept failed."}});
        }
    });

    CROW_ROUTE(app, "/api/driver/rides/<int>/decline").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int booking_id) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims || claims->role != "driver") return riderx::middleware::json_res(403, {{"error", "Driver role required."}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto dres = tx.exec("SELECT id FROM drivers WHERE user_id = $1", pqxx::params{claims->user_id});
            if (dres.empty()) return riderx::middleware::json_res(404, {{"error", "Driver not found."}});
            int drv_id = dres[0]["id"].as<int>();

            auto u = tx.exec(
                "UPDATE bookings SET driver_id = NULL, status = 'REQUESTED', updated_at = NOW() "
                "WHERE id = $1 AND driver_id = $2 AND status IN ('DRIVER_ASSIGNED','ACCEPTED') RETURNING status",
                pqxx::params{booking_id, drv_id}
            );
            if (!u.empty()) {
                tx.exec("UPDATE drivers SET is_available = TRUE, updated_at = NOW() WHERE id = $1", pqxx::params{drv_id});
                riderx::repositories::record_status_history(tx, booking_id, "ACCEPTED", "REQUESTED", claims->user_id, "Driver declined; returned to queue");
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"message", "Ride returned to dispatch queue."}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Decline failed."}});
        }
    });

    // ======================== ADMIN PORTAL ========================

    CROW_ROUTE(app, "/api/admin/overview").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "overview:read");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto kpis = tx.exec(
                "SELECT "
                "(SELECT COUNT(*) FROM users) AS total_users, "
                "(SELECT COUNT(*) FROM users WHERE role='passenger') AS total_passengers, "
                "(SELECT COUNT(*) FROM drivers) AS total_drivers, "
                "(SELECT COUNT(*) FROM drivers WHERE verification_status='pending') AS pending_drivers, "
                "(SELECT COUNT(*) FROM drivers WHERE verification_status='verified') AS verified_drivers, "
                "(SELECT COUNT(*) FROM bookings) AS total_rides, "
                "(SELECT COUNT(*) FROM bookings WHERE status IN ('REQUESTED','DRIVER_ASSIGNED','ACCEPTED','OTP_VERIFIED','RIDE_STARTED')) AS active_rides, "
                "(SELECT COUNT(*) FROM bookings WHERE status IN ('RIDE_COMPLETED','PAYMENT_COMPLETED')) AS completed_rides, "
                "(SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status='completed') AS total_revenue"
            );

            auto users = tx.exec(
                "SELECT u.id, u.full_name, u.email, u.phone, u.role, COALESCE(w.balance, 0) AS wallet_balance, u.is_active, u.created_at "
                "FROM users u LEFT JOIN wallets w ON w.user_id = u.id ORDER BY u.id ASC"
            );
            nlohmann::json users_arr = nlohmann::json::array();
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
                "SELECT d.*, u.full_name, u.email, u.phone, v.name AS vehicle_category_name "
                "FROM drivers d JOIN users u ON u.id = d.user_id JOIN vehicles v ON v.id = d.vehicle_id "
                "ORDER BY CASE WHEN d.verification_status='pending' THEN 0 ELSE 1 END, d.id ASC"
            );
            nlohmann::json drivers_arr = nlohmann::json::array();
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

            auto rides = tx.exec(riderx::repositories::BOOKING_SELECT_SQL + " ORDER BY b.created_at DESC LIMIT 60");
            nlohmann::json rides_arr = nlohmann::json::array();
            for (const auto& r : rides) rides_arr.push_back(riderx::repositories::row_to_booking_json(r));

            auto pays = tx.exec(
                "SELECT p.*, b.booking_code, u.full_name AS passenger_name "
                "FROM payments p JOIN bookings b ON b.id = p.booking_id "
                "JOIN passengers pas ON pas.id = p.passenger_id JOIN users u ON u.id = pas.user_id "
                "ORDER BY p.created_at DESC LIMIT 50"
            );
            nlohmann::json pays_arr = nlohmann::json::array();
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
                    {"paid_at", p["paid_at"].is_null() ? "" : p["paid_at"].as<std::string>()}
                });
            }

            auto cmps = tx.exec(
                "SELECT c.*, u.full_name, u.email FROM complaints c JOIN users u ON u.id = c.user_id ORDER BY c.created_at DESC LIMIT 50"
            );
            nlohmann::json cmps_arr = nlohmann::json::array();
            for (const auto& c : cmps) {
                cmps_arr.push_back({
                    {"id", c["id"].as<int>()},
                    {"name", c["full_name"].as<std::string>()},
                    {"email", c["email"].as<std::string>()},
                    {"category", c["category"].as<std::string>()},
                    {"subject", c["subject"].as<std::string>()},
                    {"description", c["description"].as<std::string>()},
                    {"status", c["status"].as<std::string>()},
                    {"admin_notes", c["admin_notes"].as<std::string>()},
                    {"created_at", c["created_at"].as<std::string>()}
                });
            }
            tx.commit();

            const auto& k = kpis[0];
            return riderx::middleware::json_res(200, {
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
                {"payments", pays_arr},
                {"complaints", cmps_arr}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load admin overview."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/drivers/<int>/verify").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int drv_id) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "drivers:verify");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string status = body.at("status").get<std::string>();
            if (status != "verified" && status != "rejected" && status != "pending") {
                return riderx::middleware::json_res(400, {{"error", "Invalid verification status."}});
            }
            std::string doc_status = (status == "verified") ? "approved" : (status == "rejected" ? "rejected" : "pending");
            bool avail = (status == "verified");

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec("UPDATE drivers SET verification_status = $2, is_available = $3, updated_at = NOW() WHERE id = $1",
                    pqxx::params{drv_id, status, avail});
            tx.exec("UPDATE driver_documents SET status = $2, reviewed_at = NOW() WHERE driver_id = $1",
                    pqxx::params{drv_id, doc_status});
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "DRIVER_VERIFICATION_UPDATED", "driver", std::to_string(drv_id),
                {{"status", status}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"driver_id", drv_id}, {"verification_status", status}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Driver verification failed."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/users/<int>/toggle").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int user_id) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "passengers:manage");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto ucheck = tx.exec("SELECT role, email FROM users WHERE id = $1 FOR UPDATE", pqxx::params{user_id});
            if (ucheck.empty()) return riderx::middleware::json_res(404, {{"error", "User not found."}});
            if (ucheck[0]["role"].as<std::string>() == "admin") {
                return riderx::middleware::json_res(403, {{"error", "Use Super Admin security console (/api/admin/admins/<id>/suspend) to suspend admins."}});
            }
            auto res = tx.exec("UPDATE users SET is_active = NOT is_active, updated_at = NOW() WHERE id = $1 RETURNING is_active", pqxx::params{user_id});
            bool active = res[0]["is_active"].as<bool>();
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                active ? "USER_REACTIVATED" : "USER_SUSPENDED", "user", std::to_string(user_id),
                {{"email", ucheck[0]["email"].as<std::string>()}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"user_id", user_id}, {"is_active", active}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not toggle user status."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/vehicles/<int>").methods(crow::HTTPMethod::Put)([&](const crow::request& req, int vid) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "vehicles:manage", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto body = nlohmann::json::parse(req.body);
            double base = std::max(0.0, body.at("base_fare").get<double>());
            double per_km = std::max(0.0, body.at("per_km_rate").get<double>());
            double per_min = body.contains("per_min_rate") ? std::max(0.0, body["per_min_rate"].get<double>()) : -1.0;
            bool has_active = body.contains("is_active") && body["is_active"].is_boolean();
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            if (per_min >= 0.0) {
                tx.exec("UPDATE vehicles SET base_fare=$2, per_km_rate=$3, per_min_rate=$4 WHERE id=$1", pqxx::params{vid, base, per_km, per_min});
            } else {
                tx.exec("UPDATE vehicles SET base_fare=$2, per_km_rate=$3 WHERE id=$1", pqxx::params{vid, base, per_km});
            }
            if (has_active) {
                tx.exec("UPDATE vehicles SET is_active=$2 WHERE id=$1", pqxx::params{vid, body["is_active"].get<bool>()});
            }
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_SENSITIVE_FINANCIAL", "vehicle", std::to_string(vid),
                {{"base_fare", base}, {"per_km_rate", per_km}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"vehicle_id", vid}, {"updated", true}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Vehicle update failed."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/complaints").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "complaints:manage");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cmps = tx.exec(
                "SELECT c.id, c.booking_id, c.category, c.description, c.status, c.admin_notes, c.created_at, u.full_name "
                "FROM complaints c JOIN users u ON u.id = c.user_id ORDER BY c.created_at DESC LIMIT 100"
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& c : cmps) {
                arr.push_back({
                    {"id", c["id"].as<int>()},
                    {"booking_id", c["booking_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(c["booking_id"].as<int>())},
                    {"passenger_name", c["full_name"].as<std::string>()},
                    {"category", c["category"].as<std::string>()},
                    {"description", c["description"].as<std::string>()},
                    {"status", c["status"].as<std::string>()},
                    {"resolution_notes", c["admin_notes"].as<std::string>()},
                    {"created_at", c["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"complaints", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load complaints."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/complaints/<int>/resolve").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int cid) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "complaints:manage");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string status = body.value("status", "resolved");
            std::string notes = riderx::validators::trim(body.value("resolution_notes", body.value("admin_notes", "")));
            if (status != "open" && status != "in_review" && status != "resolved" && status != "closed") status = "resolved";
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec("UPDATE complaints SET status=$2, admin_notes=$3, resolved_at=NOW() WHERE id=$1", pqxx::params{cid, status, notes});
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "COMPLAINT_RESOLVED", "complaint", std::to_string(cid),
                {{"status", status}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"complaint_id", cid}, {"status", status}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not update complaint."}});
        }
    });
}

} // namespace riderx::controllers
