#pragma once

#include <cctype>
#include <chrono>
#include <cstdint>
#include <iomanip>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/sha.h>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

#include "crypto.hpp"

namespace riderx::security {

inline std::string base32_encode(const std::vector<unsigned char>& data) {
    static const char* alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    std::string out;
    int buffer = 0;
    int bits_left = 0;
    for (unsigned char b : data) {
        buffer = (buffer << 8) | b;
        bits_left += 8;
        while (bits_left >= 5) {
            out.push_back(alpha[(buffer >> (bits_left - 5)) & 0x1F]);
            bits_left -= 5;
        }
    }
    if (bits_left > 0) {
        out.push_back(alpha[(buffer << (5 - bits_left)) & 0x1F]);
    }
    return out;
}

inline std::vector<unsigned char> base32_decode(const std::string& input) {
    std::vector<unsigned char> out;
    int buffer = 0;
    int bits_left = 0;
    for (char raw : input) {
        if (raw == '=' || raw == ' ' || raw == '-') continue;
        unsigned char c = static_cast<unsigned char>(std::toupper(static_cast<unsigned char>(raw)));
        int val = -1;
        if (c >= 'A' && c <= 'Z') val = c - 'A';
        else if (c >= '2' && c <= '7') val = 26 + (c - '2');
        else return {};

        buffer = (buffer << 5) | val;
        bits_left += 5;
        if (bits_left >= 8) {
            out.push_back(static_cast<unsigned char>((buffer >> (bits_left - 8)) & 0xFF));
            bits_left -= 8;
        }
    }
    return out;
}

inline std::string generate_totp_secret(size_t num_bytes = 20) {
    return base32_encode(random_bytes(num_bytes));
}

inline std::string url_encode_simple(const std::string& s) {
    std::ostringstream oss;
    oss << std::hex << std::uppercase;
    for (unsigned char c : s) {
        if (std::isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
            oss << c;
        } else {
            oss << '%' << std::setw(2) << std::setfill('0') << static_cast<unsigned int>(c);
        }
    }
    return oss.str();
}

inline std::string build_otpauth_uri(
    const std::string& issuer,
    const std::string& email,
    const std::string& secret_base32
) {
    return "otpauth://totp/" + url_encode_simple(issuer) + ":" + url_encode_simple(email) +
           "?secret=" + secret_base32 + "&issuer=" + url_encode_simple(issuer) +
           "&algorithm=SHA1&digits=6&period=30";
}

inline std::string compute_totp_at_step(const std::string& secret_base32, int64_t time_step) {
    auto key = base32_decode(secret_base32);
    if (key.empty()) return "";

    unsigned char msg[8];
    uint64_t step = static_cast<uint64_t>(time_step);
    for (int i = 7; i >= 0; --i) {
        msg[i] = static_cast<unsigned char>(step & 0xFF);
        step >>= 8;
    }

    unsigned char mac[EVP_MAX_MD_SIZE];
    unsigned int mac_len = 0;
    HMAC(EVP_sha1(), key.data(), static_cast<int>(key.size()), msg, 8, mac, &mac_len);
    if (mac_len < 20) return "";

    int offset = mac[mac_len - 1] & 0x0F;
    uint32_t bin_code =
        ((static_cast<uint32_t>(mac[offset]) & 0x7F) << 24) |
        ((static_cast<uint32_t>(mac[offset + 1]) & 0xFF) << 16) |
        ((static_cast<uint32_t>(mac[offset + 2]) & 0xFF) << 8) |
        (static_cast<uint32_t>(mac[offset + 3]) & 0xFF);

    uint32_t otp = bin_code % 1000000U;
    std::ostringstream oss;
    oss << std::setw(6) << std::setfill('0') << otp;
    return oss.str();
}

inline int64_t current_unix_seconds() {
    return std::chrono::duration_cast<std::chrono::seconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}

// Replay-safe RFC 6238 verification: rejects reusing or stepping backwards past last_used_step
inline std::optional<int64_t> verify_totp_code(
    const std::string& secret_base32,
    const std::string& code,
    int64_t last_used_step = 0,
    int64_t unix_now = -1,
    int skew_steps = 1
) {
    if (code.size() != 6) return std::nullopt;
    for (char c : code) {
        if (!std::isdigit(static_cast<unsigned char>(c))) return std::nullopt;
    }
    if (unix_now < 0) unix_now = current_unix_seconds();
    int64_t current_step = unix_now / 30;

    for (int offset = -skew_steps; offset <= skew_steps; ++offset) {
        int64_t candidate_step = current_step + offset;
        if (candidate_step <= 0 || candidate_step <= last_used_step) continue;
        std::string expected = compute_totp_at_step(secret_base32, candidate_step);
        if (!expected.empty() && constant_time_eq(code, expected)) {
            return candidate_step;
        }
    }
    return std::nullopt;
}

// ---------- AES-256-GCM Secret Encryption At Rest ----------

inline void derive_aes256_key(const std::string& key_seed, unsigned char out_key[32]) {
    std::string material = "riderx-mfa-v1:" + key_seed;
    SHA256(reinterpret_cast<const unsigned char*>(material.data()), material.size(), out_key);
}

inline std::string encrypt_mfa_secret(const std::string& key_seed, const std::string& plaintext) {
    unsigned char key[32];
    derive_aes256_key(key_seed, key);
    auto iv = random_bytes(12);

    EVP_CIPHER_CTX* ctx = EVP_CIPHER_CTX_new();
    if (!ctx) throw std::runtime_error("AES-GCM init failed");

    std::vector<unsigned char> ciphertext(plaintext.size() + 16);
    int len = 0;
    int ct_len = 0;
    unsigned char tag[16];

    bool ok = EVP_EncryptInit_ex(ctx, EVP_aes_256_gcm(), nullptr, key, iv.data()) == 1 &&
              EVP_EncryptUpdate(ctx, ciphertext.data(), &len,
                                reinterpret_cast<const unsigned char*>(plaintext.data()),
                                static_cast<int>(plaintext.size())) == 1;
    ct_len = len;
    ok = ok && EVP_EncryptFinal_ex(ctx, ciphertext.data() + len, &len) == 1;
    ct_len += len;
    ok = ok && EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_GET_TAG, 16, tag) == 1;
    EVP_CIPHER_CTX_free(ctx);

    if (!ok) throw std::runtime_error("AES-GCM encryption failed");
    ciphertext.resize(static_cast<size_t>(ct_len));

    return "gcm1$" + to_hex(iv.data(), iv.size()) + "$" +
           to_hex(ciphertext.data(), ciphertext.size()) + "$" +
           to_hex(tag, 16);
}

inline std::vector<unsigned char> hex_to_bytes(const std::string& hex) {
    if (hex.size() % 2 != 0) return {};
    std::vector<unsigned char> out;
    out.reserve(hex.size() / 2);
    for (size_t i = 0; i < hex.size(); i += 2) {
        try {
            out.push_back(static_cast<unsigned char>(std::stoul(hex.substr(i, 2), nullptr, 16)));
        } catch (...) {
            return {};
        }
    }
    return out;
}

inline std::optional<std::string> decrypt_mfa_secret(const std::string& key_seed, const std::string& encoded) {
    if (encoded.rfind("gcm1$", 0) != 0) return std::nullopt;
    auto p1 = encoded.find('$', 5);
    if (p1 == std::string::npos) return std::nullopt;
    auto p2 = encoded.find('$', p1 + 1);
    if (p2 == std::string::npos) return std::nullopt;

    auto iv = hex_to_bytes(encoded.substr(5, p1 - 5));
    auto ct = hex_to_bytes(encoded.substr(p1 + 1, p2 - p1 - 1));
    auto tag = hex_to_bytes(encoded.substr(p2 + 1));
    if (iv.size() != 12 || tag.size() != 16 || ct.empty()) return std::nullopt;

    unsigned char key[32];
    derive_aes256_key(key_seed, key);

    EVP_CIPHER_CTX* ctx = EVP_CIPHER_CTX_new();
    if (!ctx) return std::nullopt;

    std::vector<unsigned char> pt(ct.size());
    int len = 0;
    int pt_len = 0;

    bool ok = EVP_DecryptInit_ex(ctx, EVP_aes_256_gcm(), nullptr, key, iv.data()) == 1 &&
              EVP_DecryptUpdate(ctx, pt.data(), &len, ct.data(), static_cast<int>(ct.size())) == 1;
    pt_len = len;
    ok = ok && EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_TAG, 16, tag.data()) == 1;
    ok = ok && EVP_DecryptFinal_ex(ctx, pt.data() + len, &len) == 1;
    pt_len += len;
    EVP_CIPHER_CTX_free(ctx);

    if (!ok) return std::nullopt;
    return std::string(reinterpret_cast<char*>(pt.data()), static_cast<size_t>(pt_len));
}

inline std::vector<std::string> generate_recovery_codes(size_t count = 8) {
    std::vector<std::string> codes;
    codes.reserve(count);
    for (size_t i = 0; i < count; ++i) {
        std::string raw = random_hex(5);
        for (char& ch : raw) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
        codes.push_back(raw.substr(0, 5) + "-" + raw.substr(5, 5));
    }
    return codes;
}

} // namespace riderx::security
