#pragma once

#include <chrono>
#include <cstdint>
#include <cstring>
#include <iomanip>
#include <nlohmann/json.hpp>
#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/kdf.h>
#include <openssl/params.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace riderx::security {

inline std::string to_hex(const unsigned char* data, size_t len) {
    std::ostringstream oss;
    oss << std::hex << std::setfill('0');
    for (size_t i = 0; i < len; ++i) {
        oss << std::setw(2) << static_cast<unsigned int>(data[i]);
    }
    return oss.str();
}

inline std::vector<unsigned char> random_bytes(size_t n) {
    std::vector<unsigned char> buf(n);
    if (RAND_bytes(buf.data(), static_cast<int>(n)) != 1) {
        throw std::runtime_error("CSPRNG failure");
    }
    return buf;
}

inline std::string random_hex(size_t num_bytes) {
    auto buf = random_bytes(num_bytes);
    return to_hex(buf.data(), buf.size());
}

inline std::string sha256_hex(const std::string& input) {
    unsigned char hash[SHA256_DIGEST_LENGTH];
    SHA256(reinterpret_cast<const unsigned char*>(input.data()), input.size(), hash);
    return to_hex(hash, SHA256_DIGEST_LENGTH);
}

inline bool constant_time_eq(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    return CRYPTO_memcmp(a.data(), b.data(), a.size()) == 0;
}

inline std::string b64_std_encode(const unsigned char* data, size_t len) {
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    int val = 0, valb = -6;
    for (size_t i = 0; i < len; ++i) {
        val = (val << 8) + data[i];
        valb += 8;
        while (valb >= 0) {
            out.push_back(tbl[(val >> valb) & 0x3F]);
            valb -= 6;
        }
    }
    if (valb > -6) out.push_back(tbl[((val << 8) >> (valb + 8)) & 0x3F]);
    return out; // unpadded PHC base64
}

inline std::vector<unsigned char> b64_std_decode(const std::string& in) {
    std::vector<int> T(256, -1);
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (int i = 0; i < 64; i++) T[static_cast<unsigned char>(tbl[i])] = i;
    std::vector<unsigned char> out;
    int val = 0, valb = -8;
    for (unsigned char c : in) {
        if (c == '=') break;
        if (T[c] == -1) return {};
        val = (val << 6) + T[c];
        valb += 6;
        if (valb >= 0) {
            out.push_back(static_cast<unsigned char>((val >> valb) & 0xFF));
            valb -= 8;
        }
    }
    return out;
}

inline std::string base64url_encode(const std::string& in) {
    std::string s = b64_std_encode(reinterpret_cast<const unsigned char*>(in.data()), in.size());
    for (char& ch : s) {
        if (ch == '+') ch = '-';
        else if (ch == '/') ch = '_';
    }
    return s;
}

inline std::string base64url_decode(std::string in) {
    for (char& ch : in) {
        if (ch == '-') ch = '+';
        else if (ch == '_') ch = '/';
    }
    auto bytes = b64_std_decode(in);
    return std::string(bytes.begin(), bytes.end());
}

// ---------- Password Hashing: Native OpenSSL Argon2id (with PBKDF2 fallback) ----------

inline bool derive_argon2id(
    const std::string& password,
    const std::vector<unsigned char>& salt,
    uint32_t memcost_kib,
    uint32_t iterations,
    uint32_t lanes,
    std::vector<unsigned char>& out_hash
) {
    EVP_KDF* kdf = EVP_KDF_fetch(nullptr, "ARGON2ID", nullptr);
    if (!kdf) return false;
    EVP_KDF_CTX* ctx = EVP_KDF_CTX_new(kdf);
    EVP_KDF_free(kdf);
    if (!ctx) return false;

    uint32_t threads = lanes;
    OSSL_PARAM params[7];
    int idx = 0;
    params[idx++] = OSSL_PARAM_construct_octet_string(
        OSSL_KDF_PARAM_PASSWORD, const_cast<char*>(password.data()), password.size());
    params[idx++] = OSSL_PARAM_construct_octet_string(
        OSSL_KDF_PARAM_SALT, const_cast<unsigned char*>(salt.data()), salt.size());
    params[idx++] = OSSL_PARAM_construct_uint32(OSSL_KDF_PARAM_ITER, &iterations);
    params[idx++] = OSSL_PARAM_construct_uint32(OSSL_KDF_PARAM_ARGON2_MEMCOST, &memcost_kib);
    params[idx++] = OSSL_PARAM_construct_uint32(OSSL_KDF_PARAM_ARGON2_LANES, &lanes);
    params[idx++] = OSSL_PARAM_construct_uint32(OSSL_KDF_PARAM_THREADS, &threads);
    params[idx] = OSSL_PARAM_construct_end();

    out_hash.resize(32);
    int ok = EVP_KDF_derive(ctx, out_hash.data(), out_hash.size(), params);
    EVP_KDF_CTX_free(ctx);
    return ok == 1;
}

inline std::string hash_password(const std::string& password) {
    auto salt = random_bytes(16);
    uint32_t memcost_kib = 32768; // 32 MiB responsive interactive Argon2id cost
    uint32_t iterations = 3;
    uint32_t lanes = 1;
    std::vector<unsigned char> derived;

    if (derive_argon2id(password, salt, memcost_kib, iterations, lanes, derived)) {
        return "$argon2id$v=19$m=" + std::to_string(memcost_kib) +
               ",t=" + std::to_string(iterations) +
               ",p=" + std::to_string(lanes) + "$" +
               b64_std_encode(salt.data(), salt.size()) + "$" +
               b64_std_encode(derived.data(), derived.size());
    }

    // Fallback: OpenSSL PBKDF2-HMAC-SHA256 (120,000 iterations)
    const int pbkdf_iters = 120000;
    derived.resize(32);
    PKCS5_PBKDF2_HMAC(
        password.data(), static_cast<int>(password.size()),
        salt.data(), static_cast<int>(salt.size()),
        pbkdf_iters, EVP_sha256(),
        static_cast<int>(derived.size()), derived.data());
    return "pbkdf2_sha256$" + std::to_string(pbkdf_iters) + "$" +
           to_hex(salt.data(), salt.size()) + "$" +
           to_hex(derived.data(), derived.size());
}

inline bool verify_password(const std::string& password, const std::string& stored) {
    if (stored.rfind("$argon2id$v=19$", 0) == 0) {
        // Format: $argon2id$v=19$m=...,t=...,p=...$<salt_b64>$<hash_b64>
        auto p_params = stored.find('$', 15);
        if (p_params == std::string::npos) return false;
        auto p_salt_end = stored.find('$', p_params + 1);
        if (p_salt_end == std::string::npos) return false;

        std::string param_str = stored.substr(15, p_params - 15);
        std::string salt_b64 = stored.substr(p_params + 1, p_salt_end - p_params - 1);
        std::string hash_b64 = stored.substr(p_salt_end + 1);

        uint32_t m = 32768, t = 3, p = 1;
        if (sscanf(param_str.c_str(), "m=%u,t=%u,p=%u", &m, &t, &p) != 3) return false;
        auto salt = b64_std_decode(salt_b64);
        auto expected = b64_std_decode(hash_b64);
        if (salt.empty() || expected.empty()) return false;

        std::vector<unsigned char> actual;
        if (!derive_argon2id(password, salt, m, t, p, actual)) return false;
        if (actual.size() != expected.size()) return false;
        return CRYPTO_memcmp(actual.data(), expected.data(), actual.size()) == 0;
    }

    if (stored.rfind("pbkdf2_sha256$", 0) == 0) {
        auto p1 = stored.find('$', 14);
        auto p2 = stored.find('$', p1 + 1);
        if (p1 == std::string::npos || p2 == std::string::npos) return false;
        int iters = std::atoi(stored.substr(14, p1 - 14).c_str());
        std::string salt_hex = stored.substr(p1 + 1, p2 - p1 - 1);
        std::string expected_hex = stored.substr(p2 + 1);
        std::vector<unsigned char> salt;
        for (size_t i = 0; i + 1 < salt_hex.size(); i += 2) {
            salt.push_back(static_cast<unsigned char>(std::stoul(salt_hex.substr(i, 2), nullptr, 16)));
        }
        std::vector<unsigned char> out(32);
        PKCS5_PBKDF2_HMAC(
            password.data(), static_cast<int>(password.size()),
            salt.data(), static_cast<int>(salt.size()),
            iters, EVP_sha256(), static_cast<int>(out.size()), out.data());
        return constant_time_eq(to_hex(out.data(), out.size()), expected_hex);
    }

    // Legacy salted SHA-256 verification (triggers automatic upgrade to Argon2id on login)
    if (stored.rfind("sha256:", 0) == 0) {
        auto second_colon = stored.find(':', 7);
        if (second_colon == std::string::npos) return false;
        std::string salt = stored.substr(7, second_colon - 7);
        std::string expected_hex = stored.substr(second_colon + 1);
        return constant_time_eq(sha256_hex(salt + ":" + password), expected_hex);
    }
    return false;
}

inline bool needs_rehash(const std::string& stored) {
    return stored.rfind("$argon2id$", 0) != 0;
}

// ---------- CSPRNG 4-Digit / 6-Digit Codes + Salted Hash Storage ----------

inline std::string generate_numeric_code(int digits) {
    int mod = 1;
    for (int i = 0; i < digits; ++i) mod *= 10;
    int low = mod / 10;
    uint32_t val = 0;
    auto buf = random_bytes(4);
    std::memcpy(&val, buf.data(), 4);
    int code = low + static_cast<int>(val % static_cast<uint32_t>(mod - low));
    return std::to_string(code);
}

inline std::string hash_secret_code(const std::string& code) {
    std::string salt = random_hex(8);
    return salt + ":" + sha256_hex(salt + ":" + code);
}

inline bool verify_secret_code(const std::string& code, const std::string& stored_hash) {
    auto colon = stored_hash.find(':');
    if (colon == std::string::npos) return false;
    std::string salt = stored_hash.substr(0, colon);
    std::string expected = stored_hash.substr(colon + 1);
    return constant_time_eq(sha256_hex(salt + ":" + code), expected);
}

// ---------- Constant-Time HS256 JWT ----------

struct TokenClaims {
    int user_id = 0;
    std::string email;
    std::string role;
    std::string name;
    std::string admin_role;
    std::string purpose = "access";
    bool mfa_verified = false;
    int token_version = 1;
    int64_t iat = 0;
};

inline std::string hmac_sha256_raw(const std::string& key, const std::string& msg) {
    unsigned char result[EVP_MAX_MD_SIZE];
    unsigned int len = 0;
    HMAC(EVP_sha256(), key.data(), static_cast<int>(key.size()),
         reinterpret_cast<const unsigned char*>(msg.data()), msg.size(), result, &len);
    return std::string(reinterpret_cast<char*>(result), len);
}

inline std::string create_jwt(
    const std::string& secret,
    int user_id,
    const std::string& email,
    const std::string& role,
    const std::string& name,
    int64_t ttl_seconds = 7200,
    const std::string& admin_role = "",
    bool mfa_verified = false,
    int token_version = 1,
    const std::string& purpose = "access"
) {
    nlohmann::json header = {{"alg", "HS256"}, {"typ", "JWT"}};
    auto now = std::chrono::duration_cast<std::chrono::seconds>(
                   std::chrono::system_clock::now().time_since_epoch()).count();
    nlohmann::json payload = {
        {"sub", user_id},
        {"email", email},
        {"role", role},
        {"name", name},
        {"admin_role", admin_role},
        {"mfa_verified", mfa_verified},
        {"token_version", token_version},
        {"purpose", purpose},
        {"jti", random_hex(8)},
        {"iat", now},
        {"exp", now + ttl_seconds}
    };
    std::string signing_input = base64url_encode(header.dump()) + "." + base64url_encode(payload.dump());
    std::string sig = base64url_encode(hmac_sha256_raw(secret, signing_input));
    return signing_input + "." + sig;
}

inline std::optional<TokenClaims> verify_jwt_with_purpose(
    const std::string& secret,
    const std::string& token,
    const std::string& expected_purpose
) {
    auto p1 = token.find('.');
    if (p1 == std::string::npos) return std::nullopt;
    auto p2 = token.find('.', p1 + 1);
    if (p2 == std::string::npos) return std::nullopt;

    std::string signing_input = token.substr(0, p2);
    std::string sig = token.substr(p2 + 1);
    std::string expected_sig = base64url_encode(hmac_sha256_raw(secret, signing_input));
    if (!constant_time_eq(sig, expected_sig)) return std::nullopt;

    try {
        auto payload = nlohmann::json::parse(base64url_decode(token.substr(p1 + 1, p2 - p1 - 1)));
        auto now = std::chrono::duration_cast<std::chrono::seconds>(
                       std::chrono::system_clock::now().time_since_epoch()).count();
        if (payload.value("exp", int64_t{0}) < now) return std::nullopt;

        std::string purpose = payload.value("purpose", "access");
        if (purpose != expected_purpose) return std::nullopt;

        TokenClaims c;
        c.user_id = payload.at("sub").get<int>();
        c.email = payload.at("email").get<std::string>();
        c.role = payload.at("role").get<std::string>();
        c.name = payload.value("name", "");
        c.admin_role = payload.value("admin_role", "");
        c.purpose = purpose;
        c.mfa_verified = payload.value("mfa_verified", false);
        c.token_version = payload.value("token_version", 1);
        c.iat = payload.value("iat", int64_t{0});
        return c;
    } catch (...) {
        return std::nullopt;
    }
}

inline std::optional<TokenClaims> verify_jwt(const std::string& secret, const std::string& token) {
    return verify_jwt_with_purpose(secret, token, "access");
}

inline std::optional<TokenClaims> verify_mfa_challenge_jwt(const std::string& secret, const std::string& token) {
    return verify_jwt_with_purpose(secret, token, "mfa_challenge");
}

} // namespace riderx::security
