#pragma once

#include <algorithm>
#include <cmath>
#include <nlohmann/json.hpp>

namespace riderx::services {

struct FareBreakdown {
    double base_fare = 0.0;
    double distance_cost = 0.0;
    double time_cost = 0.0;
    double congestion_surcharge = 0.0;
    double total_fare = 0.0;

    nlohmann::json to_json() const {
        return {
            {"base_fare", base_fare},
            {"distance_cost", distance_cost},
            {"time_cost", time_cost},
            {"congestion_surcharge", congestion_surcharge},
            {"total_fare", total_fare}
        };
    }
};

inline double round2(double val) {
    return std::round(val * 100.0) / 100.0;
}

inline double haversine_km(double lat1, double lng1, double lat2, double lng2) {
    constexpr double R = 6371.0;
    constexpr double PI = 3.14159265358979323846;
    double p1 = lat1 * PI / 180.0;
    double p2 = lat2 * PI / 180.0;
    double dp = (lat2 - lat1) * PI / 180.0;
    double dl = (lng2 - lng1) * PI / 180.0;
    double a = std::sin(dp / 2) * std::sin(dp / 2) +
               std::cos(p1) * std::cos(p2) * std::sin(dl / 2) * std::sin(dl / 2);
    return std::max(0.8, 2.0 * R * std::atan2(std::sqrt(a), std::sqrt(1.0 - a)));
}

inline FareBreakdown compute_authoritative_fare(
    double base_fare,
    double per_km_rate,
    double per_min_rate,
    double distance_km,
    int duration_min,
    double congestion_index
) {
    FareBreakdown fb;
    double safe_dist = std::max(0.5, distance_km);
    int safe_dur = std::max(2, duration_min);
    double safe_cong = std::clamp(congestion_index, 0.0, 1.0);

    fb.base_fare = round2(base_fare);
    fb.distance_cost = round2(safe_dist * per_km_rate);
    fb.time_cost = round2(static_cast<double>(safe_dur) * per_min_rate);
    fb.congestion_surcharge = round2(
        std::max(0.0, (safe_cong - 0.45) * 32.0) * (1.0 + std::min(safe_dist, 60.0) * 0.02)
    );
    fb.total_fare = round2(fb.base_fare + fb.distance_cost + fb.time_cost + fb.congestion_surcharge);
    return fb;
}

} // namespace riderx::services
