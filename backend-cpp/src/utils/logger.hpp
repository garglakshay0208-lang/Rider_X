#pragma once

#include <chrono>
#include <iomanip>
#include <iostream>
#include <mutex>
#include <nlohmann/json.hpp>
#include <sstream>
#include <string>

namespace riderx::logger {

inline std::mutex& log_mutex() {
    static std::mutex m;
    return m;
}

inline std::string iso_now() {
    auto now = std::chrono::system_clock::now();
    auto t = std::chrono::system_clock::to_time_t(now);
    std::tm tm_buf{};
#ifdef _WIN32
    gmtime_s(&tm_buf, &t);
#else
    gmtime_r(&t, &tm_buf);
#endif
    std::ostringstream oss;
    oss << std::put_time(&tm_buf, "%Y-%m-%dT%H:%M:%SZ");
    return oss.str();
}

inline void log(const std::string& level, const std::string& event, const nlohmann::json& fields = nlohmann::json::object()) {
    nlohmann::json entry = {
        {"ts", iso_now()},
        {"level", level},
        {"event", event}
    };
    if (fields.is_object() && !fields.empty()) {
        entry["meta"] = fields;
    }
    std::lock_guard<std::mutex> lock(log_mutex());
    std::cout << entry.dump() << '\n' << std::flush;
}

inline void info(const std::string& event, const nlohmann::json& fields = nlohmann::json::object()) {
    log("INFO", event, fields);
}

inline void warn(const std::string& event, const nlohmann::json& fields = nlohmann::json::object()) {
    log("WARN", event, fields);
}

inline void error(const std::string& event, const nlohmann::json& fields = nlohmann::json::object()) {
    log("ERROR", event, fields);
}

inline void security(const std::string& event, const nlohmann::json& fields = nlohmann::json::object()) {
    log("SECURITY", event, fields);
}

} // namespace riderx::logger
