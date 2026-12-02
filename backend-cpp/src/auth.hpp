#pragma once

#include <chrono>
#include <cstdint>
#include <iomanip>
#include <nlohmann/json.hpp>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

namespace riderx::auth {

inline std::string to_hex(const unsigned char* data, size_t len) {
    std::ostringstream oss;
    oss << std::hex << std::setfill('0');
    for (size_t i = 0; i < len; ++i) {
        oss << std::setw(2) << static_cast<unsigned int>(data[i]);
    }
    return oss.str();
}

inline std::string sha256_hex(const std::string& input) {
    unsigned char hash[SHA256_DIGEST_LENGTH];
    SHA256(reinterpret_cast<const unsigned char*>(input.data()), input.size(), hash);
    return to_hex(hash, SHA256_DIGEST_LENGTH);
}

inline std::string random_hex(size_t num_bytes) {
    std::vector<unsigned char> buf(num_bytes);
    RAND_bytes(buf.data(), static_cast<int>(num_bytes));
    return to_hex(buf.data(), buf.size());
}

inline std::string hash_password(const std::string& password) {
    std::string salt = random_hex(8);
    std::string digest = sha256_hex(salt + ":" + password);
    return "sha256:" + salt + ":" + digest;
}

inline bool verify_password(const std::string& password, const std::string& stored) {
    // Expected format: sha256:<salt>:<hex>
    if (stored.rfind("sha256:", 0) != 0) {
        return false;
    }
    auto second_colon = stored.find(':', 7);
    if (second_colon == std::string::npos) {
        return false;
    }
    std::string salt = stored.substr(7, second_colon - 7);
    std::string expected_hex = stored.substr(second_colon + 1);
    std::string actual_hex = sha256_hex(salt + ":" + password);
    if (actual_hex.size() != expected_hex.size()) {
        return false;
    }
    unsigned char diff = 0;
    for (size_t i = 0; i < actual_hex.size(); ++i) {
        diff |= static_cast<unsigned char>(actual_hex[i] ^ expected_hex[i]);
    }
    return diff == 0;
}

inline std::string base64url_encode(const std::string& in) {
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    int val = 0, valb = -6;
    for (unsigned char c : in) {
        val = (val << 8) + c;
        valb += 8;
        while (valb >= 0) {
            out.push_back(tbl[(val >> valb) & 0x3F]);
            valb -= 6;
        }
    }
    if (valb > -6) out.push_back(tbl[((val << 8) >> (valb + 8)) & 0x3F]);
    for (char& ch : out) {
        if (ch == '+') ch = '-';
        else if (ch == '/') ch = '_';
    }
    return out;
}

inline std::string base64url_decode(std::string in) {
    for (char& ch : in) {
        if (ch == '-') ch = '+';
        else if (ch == '_') ch = '/';
    }
    while (in.size() % 4 != 0) in.push_back('=');
    std::vector<int> T(256, -1);
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (int i = 0; i < 64; i++) T[static_cast<unsigned char>(tbl[i])] = i;
    std::string out;
    int val = 0, valb = -8;
    for (unsigned char c : in) {
        if (c == '=') break;
        if (T[c] == -1) return "";
        val = (val << 6) + T[c];
        valb += 6;
        if (valb >= 0) {
            out.push_back(char((val >> valb) & 0xFF));
            valb -= 8;
        }
    }
    return out;
}

inline std::string hmac_sha256_raw(const std::string& key, const std::string& msg) {
    unsigned char result[EVP_MAX_MD_SIZE];
    unsigned int len = 0;
    HMAC(EVP_sha256(), key.data(), static_cast<int>(key.size()),
         reinterpret_cast<const unsigned char*>(msg.data()), msg.size(), result, &len);
    return std::string(reinterpret_cast<char*>(result), len);
}

struct TokenClaims {
    int user_id = 0;
    std::string email;
    std::string role;
    std::string name;
};

inline std::string jwt_secret() {
    const char* env = std::getenv("RIDERX_JWT_SECRET");
    return (env && *env) ? std::string(env) : std::string("riderx_hunt_super_secret_2026_key");
}

inline std::string create_jwt(int user_id, const std::string& email, const std::string& role, const std::string& name) {
    nlohmann::json header = {{"alg", "HS256"}, {"typ", "JWT"}};
    auto now = std::chrono::duration_cast<std::chrono::seconds>(
                   std::chrono::system_clock::now().time_since_epoch()).count();
    nlohmann::json payload = {
        {"sub", user_id},
        {"email", email},
        {"role", role},
        {"name", name},
        {"iat", now},
        {"exp", now + 86400 * 7}
    };
    std::string signing_input = base64url_encode(header.dump()) + "." + base64url_encode(payload.dump());
    std::string sig = base64url_encode(hmac_sha256_raw(jwt_secret(), signing_input));
    return signing_input + "." + sig;
}

inline std::optional<TokenClaims> verify_jwt(const std::string& token) {
    auto p1 = token.find('.');
    if (p1 == std::string::npos) return std::nullopt;
    auto p2 = token.find('.', p1 + 1);
    if (p2 == std::string::npos) return std::nullopt;

    std::string signing_input = token.substr(0, p2);
    std::string sig = token.substr(p2 + 1);
    std::string expected_sig = base64url_encode(hmac_sha256_raw(jwt_secret(), signing_input));
    if (sig != expected_sig) return std::nullopt;

    try {
        auto payload = nlohmann::json::parse(base64url_decode(token.substr(p1 + 1, p2 - p1 - 1)));
        auto now = std::chrono::duration_cast<std::chrono::seconds>(
                       std::chrono::system_clock::now().time_since_epoch()).count();
        if (payload.value("exp", int64_t{0}) < now) return std::nullopt;

        TokenClaims c;
        c.user_id = payload.at("sub").get<int>();
        c.email = payload.at("email").get<std::string>();
        c.role = payload.at("role").get<std::string>();
        c.name = payload.value("name", "");
        return c;
    } catch (...) {
        return std::nullopt;
    }
}

} // namespace riderx::auth
