#pragma once

#include <cmath>
#include <regex>
#include <string>

namespace riderx::validators {

inline std::string trim(const std::string& s) {
    size_t a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    size_t b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

inline std::string to_lower(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

inline std::string normalize_phone_10(const std::string& raw) {
    std::string digits;
    for (unsigned char ch : raw) {
        if (ch >= '0' && ch <= '9') digits.push_back(static_cast<char>(ch));
    }
    if (digits.size() > 10) return digits.substr(digits.size() - 10);
    return digits;
}

inline bool is_valid_email(const std::string& email) {
    if (email.size() < 5 || email.size() > 160) return false;
    static const std::regex re(R"(^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$)");
    return std::regex_match(email, re);
}

inline bool is_valid_phone(const std::string& raw) {
    return normalize_phone_10(raw).size() == 10;
}

inline bool is_valid_password(const std::string& password, bool strict_prod = false) {
    if (password.size() > 128) return false;
    return strict_prod ? password.size() >= 8 : password.size() >= 6;
}

inline bool is_valid_lat(double lat) {
    return std::isfinite(lat) && lat >= -90.0 && lat <= 90.0;
}

inline bool is_valid_lng(double lng) {
    return std::isfinite(lng) && lng >= -180.0 && lng <= 180.0;
}

inline bool is_valid_coordinates(double lat, double lng) {
    return is_valid_lat(lat) && is_valid_lng(lng);
}

inline bool is_valid_upi(const std::string& upi) {
    if (upi.empty() || upi.size() > 120) return false;
    static const std::regex re(R"(^[A-Za-z0-9._\-]{2,}@[A-Za-z0-9.\-]{2,}$)");
    return std::regex_match(upi, re);
}

inline bool is_valid_otp_format(const std::string& otp) {
    if (otp.size() != 4) return false;
    for (unsigned char c : otp) {
        if (c < '0' || c > '9') return false;
    }
    return true;
}

} // namespace riderx::validators
