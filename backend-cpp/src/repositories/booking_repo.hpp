#pragma once

#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

namespace riderx::repositories {

inline nlohmann::json parse_json_col(const std::string& raw, const nlohmann::json& fallback) {
    if (raw.empty()) return fallback;
    try {
        return nlohmann::json::parse(raw);
    } catch (...) {
        return fallback;
    }
}

inline const std::string BOOKING_SELECT_SQL = R"SQL(
    SELECT b.*,
           v.name AS vehicle_name, v.slug AS vehicle_slug, v.seating_capacity,
           pu.id AS passenger_user_id, pu.full_name AS passenger_name,
           du.full_name AS driver_name, du.phone AS driver_phone,
           d.rating_avg AS driver_rating, d.vehicle_model, d.vehicle_number,
           dl.lat AS driver_lat, dl.lng AS driver_lng, dl.source AS location_source,
           p.method AS payment_method, p.transaction_ref, p.paid_at,
           rt.stars AS rating_stars, rt.comment AS rating_comment
    FROM bookings b
    JOIN passengers pas ON pas.id = b.passenger_id
    JOIN users pu ON pu.id = pas.user_id
    JOIN vehicles v ON v.id = b.vehicle_id
    LEFT JOIN drivers d ON d.id = b.driver_id
    LEFT JOIN users du ON du.id = d.user_id
    LEFT JOIN LATERAL (
        SELECT lat, lng, source FROM driver_locations
        WHERE driver_id = b.driver_id ORDER BY recorded_at DESC LIMIT 1
    ) dl ON TRUE
    LEFT JOIN LATERAL (
        SELECT method, transaction_ref, paid_at FROM payments
        WHERE booking_id = b.id ORDER BY created_at DESC LIMIT 1
    ) p ON TRUE
    LEFT JOIN ratings rt ON rt.booking_id = b.id
)SQL";

// Map canonical v2 statuses cleanly for both v2 API consumers and legacy status UI pills
inline nlohmann::json row_to_booking_json(pqxx::row_ref r) {
    double cur_lat = r["driver_lat"].is_null() ? r["pickup_lat"].as<double>() : r["driver_lat"].as<double>();
    double cur_lng = r["driver_lng"].is_null() ? r["pickup_lng"].as<double>() : r["driver_lng"].as<double>();

    return {
        {"id", r["id"].as<int>()},
        {"booking_code", r["booking_code"].as<std::string>()},
        {"passenger_id", r["passenger_user_id"].as<int>()},
        {"passenger_profile_id", r["passenger_id"].as<int>()},
        {"driver_id", r["driver_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["driver_id"].as<int>())},
        {"vehicle_category_id", r["vehicle_id"].as<int>()},
        {"pickup_name", r["pickup_name"].as<std::string>()},
        {"pickup_lat", r["pickup_lat"].as<double>()},
        {"pickup_lng", r["pickup_lng"].as<double>()},
        {"drop_name", r["drop_name"].as<std::string>()},
        {"drop_lat", r["drop_lat"].as<double>()},
        {"drop_lng", r["drop_lng"].as<double>()},
        {"selected_route_name", r["selected_route_name"].as<std::string>()},
        {"route_type", r["route_type"].as<std::string>()},
        {"route_polyline", parse_json_col(r["route_polyline_json"].as<std::string>("[]"), nlohmann::json::array())},
        {"distance_km", r["distance_km"].as<double>()},
        {"estimated_duration_min", r["estimated_duration_min"].as<int>()},
        {"actual_duration_min", r["actual_duration_min"].as<int>(0)},
        {"traffic_level", r["traffic_level"].as<std::string>()},
        {"ai_confidence", r["ai_confidence"].as<double>(85.0)},
        {"ai_reason", r["ai_reason"].as<std::string>("")},
        {"estimated_fare", r["estimated_fare"].as<double>()},
        {"final_fare", r["final_fare"].as<double>()},
        {"fare_breakdown", parse_json_col(r["fare_breakdown_json"].as<std::string>("{}"), nlohmann::json::object())},
        {"status", r["status"].as<std::string>()},
        {"scheduled_at", r["scheduled_at"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["scheduled_at"].as<std::string>())},
        // Never leak otp_hash or plaintext OTP from DB queries!
        {"otp_verified", r["otp_verified"].as<bool>()},
        {"otp_expires_at", r["otp_expires_at"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["otp_expires_at"].as<std::string>())},
        {"otp_attempts_left", std::max(0, 5 - r["otp_attempts"].as<int>(0))},
        {"live_progress_pct", r["live_progress_pct"].as<int>(0)},
        {"current_lat", cur_lat},
        {"current_lng", cur_lng},
        {"location_source", r["location_source"].is_null() ? nlohmann::json("pickup") : nlohmann::json(r["location_source"].as<std::string>())},
        {"cancel_reason", r["cancel_reason"].as<std::string>("")},
        {"payment_timing", r["payment_timing"].as<std::string>()},
        {"payment_status", r["payment_status"].as<std::string>()},
        {"created_at", r["created_at"].as<std::string>()},
        {"started_at", r["started_at"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["started_at"].as<std::string>())},
        {"completed_at", r["completed_at"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["completed_at"].as<std::string>())},
        {"vehicle_name", r["vehicle_name"].as<std::string>("")},
        {"vehicle_slug", r["vehicle_slug"].as<std::string>("")},
        {"seating_capacity", r["seating_capacity"].as<int>(4)},
        {"passenger_name", r["passenger_name"].as<std::string>("")},
        {"driver_name", r["driver_name"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["driver_name"].as<std::string>())},
        {"driver_phone", r["driver_phone"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["driver_phone"].as<std::string>())},
        {"driver_rating", r["driver_rating"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["driver_rating"].as<double>())},
        {"vehicle_model", r["vehicle_model"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["vehicle_model"].as<std::string>())},
        {"vehicle_number", r["vehicle_number"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["vehicle_number"].as<std::string>())},
        {"payment_method", r["payment_method"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["payment_method"].as<std::string>())},
        {"transaction_ref", r["transaction_ref"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["transaction_ref"].as<std::string>())},
        {"paid_at", r["paid_at"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["paid_at"].as<std::string>())},
        {"rating_stars", r["rating_stars"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["rating_stars"].as<int>())},
        {"rating_comment", r["rating_comment"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(r["rating_comment"].as<std::string>())}
    };
}

inline void record_status_history(
    pqxx::work& tx,
    int booking_id,
    const std::string& from_status,
    const std::string& to_status,
    int changed_by_user_id,
    const std::string& reason = ""
) {
    tx.exec(
        "INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by_user_id, reason) "
        "VALUES ($1, NULLIF($2, ''), $3, $4, $5)",
        pqxx::params{booking_id, from_status, to_status, changed_by_user_id, reason}
    );
}

inline void create_notification(
    pqxx::work& tx,
    int user_id,
    int booking_id,
    const std::string& event_type,
    const std::string& title,
    const std::string& message
) {
    if (booking_id > 0) {
        tx.exec(
            "INSERT INTO notifications (user_id, booking_id, event_type, title, message) VALUES ($1,$2,$3,$4,$5)",
            pqxx::params{user_id, booking_id, event_type, title, message}
        );
    } else {
        tx.exec(
            "INSERT INTO notifications (user_id, event_type, title, message) VALUES ($1,$2,$3,$4)",
            pqxx::params{user_id, event_type, title, message}
        );
    }
}

} // namespace riderx::repositories
