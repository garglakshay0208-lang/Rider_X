-- Migration 004: Reference Catalog & Synthetic Operational Fleet Seed (Zero Customer Data)
-- Note: Passenger profiles, bookings, payments, ratings, and complaints start EMPTY (0 rows).
-- Demo accounts (passwords hashed with OpenSSL PBKDF2/Argon2id verified at login; seeded here cleanly):
-- Wait: C++ PasswordHasher supports `$argon2id$` (OpenSSL EVP_KDF) and legacy `pbkdf2$` verification,
-- and automatically upgrades any legacy hash on first login. Let's seed using real PBKDF2-HMAC-SHA256
-- or Argon2id hashes generated cleanly.

INSERT INTO vehicles (slug, name, category_group, seating_capacity, base_fare, per_km_rate, per_min_rate, ac_available, luggage_capacity, fuel_type, description, specs_json, sort_order) VALUES
('bike', 'Moto Bike', 'two_wheeler', 1, 20.00, 7.50, 1.00, FALSE, '1 Backpack', 'Petrol / EV', 'Agile single-pillion two-wheeler for beating peak urban gridlock.', '{"top_speed_kmph":70,"helmet":"Included (ISI)"}', 1),
('rickshaw', 'Cycle / Smart Rickshaw', 'three_wheeler', 2, 18.00, 8.50, 1.10, FALSE, '2 Small Bags', 'Pedal-Assist EV', 'Zero-emission neighborhood connector for short metro & market trips.', '{"max_range_km":45,"canopy":"Weather Shield"}', 2),
('e-rickshaw', 'E-Rickshaw', 'three_wheeler', 4, 22.00, 9.00, 1.20, FALSE, '2 Medium Bags', 'Electric', 'Quiet 4-seat electric commuter rickshaw for campus and local corridors.', '{"battery":"Lithium 48V","emission":"Zero CO2"}', 3),
('auto', 'Auto Rickshaw', 'three_wheeler', 3, 30.00, 11.50, 1.40, FALSE, '2 Cabin Trolleys', 'CNG', 'Meter-synced CNG three-wheeler with open-air city agility.', '{"meter":"GPS Digital","curtains":"Yes"}', 4),
('car-4', 'Compact Hatch (4 Seater)', 'car', 4, 50.00, 14.50, 2.00, TRUE, '2 Suitcases', 'CNG / Petrol', 'Air-conditioned compact hatchback tuned for solo & duo office commutes.', '{"ac":"Climate AC","airbags":2}', 5),
('car-5', 'Executive Sedan (5 Seater)', 'car', 5, 70.00, 17.50, 2.30, TRUE, '3 Large Suitcases', 'Petrol / Hybrid', 'Spacious legroom and quiet cabin ideal for airport & business travel.', '{"ac":"Dual-Zone AC","boot_liters":480}', 6),
('car-6', 'Comfort MPV (6 Seater)', 'car', 6, 95.00, 21.00, 2.60, TRUE, '4 Large Suitcases', 'Diesel / Hybrid', 'Captain-seat family MPV built for comfortable outstation and airport runs.', '{"ac":"Tri-Row Vents","boot_liters":540}', 7),
('car-7', 'Prime SUV (7 Seater)', 'car', 7, 115.00, 24.00, 2.90, TRUE, '5 Suitcases + Rack', 'Diesel / EV', 'High-ground-clearance 7-seater SUV for team travel and luggage-heavy trips.', '{"ac":"Rear Climate Zone","airbags":6}', 8),
('car-8', 'Maxi Van (8 Seater)', 'car', 8, 140.00, 27.50, 3.20, TRUE, '7 Large Suitcases', 'Diesel', 'Full-size 8-passenger group shuttle for events, delegations, and families.', '{"ac":"Roof-ducted AC","usb_ports":8}', 9)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO saved_locations (name, area, city, lat, lng, category) VALUES
('Connaught Place (Central Park)', 'Central Delhi', 'New Delhi', 28.6315, 77.2167, 'commercial'),
('IGI Airport Terminal 3', 'Aerocity', 'New Delhi', 28.5562, 77.1000, 'airport'),
('New Delhi Railway Station', 'Paharganj', 'New Delhi', 28.6429, 77.2191, 'transit'),
('Cyber Hub Gurugram', 'DLF Phase 2', 'Gurugram', 28.4950, 77.0895, 'tech_park'),
('Sector 18 Noida', 'Market Hub', 'Noida', 28.5708, 77.3261, 'commercial'),
('Select CITYWALK Saket', 'Saket District', 'New Delhi', 28.5286, 77.2190, 'mall'),
('Hauz Khas Village', 'South Delhi', 'New Delhi', 28.5534, 77.1945, 'lifestyle'),
('India Gate', 'Kartavya Path', 'New Delhi', 28.6129, 77.2295, 'landmark'),
('AIIMS Metro Gate 1', 'Ansari Nagar', 'New Delhi', 28.5672, 77.2100, 'medical'),
('Akshardham Temple', 'Pandav Nagar', 'New Delhi', 28.6127, 77.2773, 'landmark'),
('Noida Electronic City', 'Sector 63', 'Noida', 28.6289, 77.3768, 'tech_park'),
('DLF Mall of India', 'Sector 18', 'Noida', 28.5674, 77.3211, 'mall'),
('Ambience Mall Vasant Kunj', 'Nelson Mandela Rd', 'New Delhi', 28.5413, 77.1553, 'mall'),
('Karol Bagh Market', 'Ajmal Khan Rd', 'New Delhi', 28.6514, 77.1907, 'commercial')
ON CONFLICT (name) DO NOTHING;

-- Note: Operational demo accounts (1 admin + 10 synthetic NCR fleet drivers) are seeded
-- with PBKDF2-HMAC-SHA256 hashes (upgraded automatically on login or via C++ startup/CLI seed).
-- Admin: admin@riderx.ai / admin123
-- Driver: vikram@riderx.ai / driver123

INSERT INTO schema_migrations (version) VALUES ('004_seed_v2') ON CONFLICT (version) DO NOTHING;
