-- Rider X Reference Catalog & Fleet Seed Data
-- Note: Customer accounts, rides, payments, ratings, and support tickets start EMPTY (0 rows).
-- Customer data is only persisted to PostgreSQL after a customer registers/logs in with their details.
-- System fleet/admin accounts for operations:
--   Driver: vikram@riderx.ai / driver123
--   Admin:  admin@riderx.ai / admin123

INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color, wallet_balance) VALUES
('RiderX Ops Admin', 'admin@riderx.ai', '+91 98000 00001', 'sha256:rx_salt_a1:6b6c066df02e993d7162b80defc0a47feb6241f0ded416e77b2f9f456db226c7', 'admin', '#F59E0B', 0.00),
('Vikram Rathore', 'vikram@riderx.ai', '+91 99102 33445', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#10B981', 0.00),
('Rohan Verma', 'rohan.driver@riderx.ai', '+91 99103 44556', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#3B82F6', 0.00),
('Imran Khan', 'imran.driver@riderx.ai', '+91 99104 55667', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#06B6D4', 0.00),
('Suresh Yadav', 'suresh.driver@riderx.ai', '+91 99105 66778', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#10B981', 0.00),
('Manoj Tiwari', 'manoj.driver@riderx.ai', '+91 99106 77889', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#22C55E', 0.00),
('Deepak Chauhan', 'deepak.driver@riderx.ai', '+91 99107 88990', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#EC4899', 0.00),
('Harpreet Singh', 'harpreet.driver@riderx.ai', '+91 99108 99001', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#F97316', 0.00),
('Arjun Malhotra', 'arjun.driver@riderx.ai', '+91 99109 10112', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#6366F1', 0.00),
('Karan Gill', 'karan.driver@riderx.ai', '+91 99110 21223', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#14B8A6', 0.00),
('Nitin Rawat', 'nitin.pending@riderx.ai', '+91 99111 32334', 'sha256:rx_salt_d1:63bf33de4ae41b0bb4c72c35ac6c9add86d858f387ef50af826bca2e61bd15f0', 'driver', '#A855F7', 0.00);

INSERT INTO vehicle_categories (slug, name, category_group, seating_capacity, base_fare, per_km_rate, per_min_rate, ac_available, luggage_capacity, fuel_type, description, specs_json, sort_order) VALUES
('bike', 'Moto Flash Bike', 'two_wheeler', 1, 20.00, 6.50, 0.80, FALSE, '1 Backpack', 'Petrol / EV', 'Beat gridlock with agile solo two-wheeler commutes and sanitized helmet.', '{"top_speed":"80 km/h","helmet":"Included","lane_filter":"High","eco_score":82}', 1),
('rickshaw', 'Heritage Rickshaw', 'three_wheeler', 2, 15.00, 7.00, 0.50, FALSE, '1 Small Tote', 'Human Powered', 'Zero-emission short-distance neighbourhood hops through narrow lanes.', '{"top_speed":"18 km/h","canopy":"Rain Cover","best_for":"< 4 km","eco_score":100}', 2),
('e-rickshaw', 'Volt E-Rickshaw', 'three_wheeler', 4, 20.00, 8.00, 0.75, FALSE, '2 Cabin Bags', 'Lithium EV', 'Quiet electric shared or private 4-seater last-mile city transit.', '{"range":"95 km","charging":"Fast EV","best_for":"Metro Connect","eco_score":96}', 3),
('auto', 'Smart Auto CNG', 'three_wheeler', 3, 30.00, 10.50, 1.00, FALSE, '2 Medium Bags', 'CNG', 'Metered transparent-fare 3-wheeler with GPS telemetry and digital UPI.', '{"meter":"Digital GPS","ventilation":"Open-Air","city_agility":"High","eco_score":74}', 4),
('car-4', 'City Compact', 'car', 4, 50.00, 13.00, 1.50, TRUE, '2 Suitcases', 'Petrol / CNG', 'Economical 4-seater AC hatchback ideal for daily urban commutes.', '{"ac":"Single-Zone AC","abs":"Dual Airbags","wifi":"Optional","eco_score":70}', 5),
('car-5', 'Prime Sedan', 'car', 5, 70.00, 16.00, 1.80, TRUE, '3 Large Bags', 'Hybrid Petrol', 'Executive 5-seater sedan with generous legroom and smooth suspension.', '{"ac":"Dual-Zone Climate","comfort":"Plush Cabin","usb_c":"Fast Charge","eco_score":75}', 6),
('car-6', 'Executive MUV', 'car', 6, 95.00, 19.50, 2.20, TRUE, '4 Large Bags', 'Hybrid', 'Captain-seat 6-seater MUV designed for corporate teams and families.', '{"ac":"Rear Roof Vents","seating":"Captain Chairs","usb_c":"Every Row","eco_score":68}', 7),
('car-7', 'Innova Touring', 'car', 7, 120.00, 23.00, 2.60, TRUE, '5 Large Bags', 'Diesel / Hybrid', 'Flagship 7-seater luxury MPV for airport transfers and outstation comfort.', '{"ac":"Tri-Zone Climate","recline":"Full Recline","audio":"Premium 6-Spk","eco_score":62}', 8),
('car-8', 'Urbania Group Van', 'car', 8, 160.00, 28.00, 3.20, TRUE, '8 Large Bags', 'Clean Diesel', 'High-roof 8-seater executive van for group travel and event shuttles.', '{"ac":"Individual Louvers","headroom":"Standing","luggage_bay":"Dedicated","eco_score":58}', 9);

INSERT INTO drivers (user_id, vehicle_category_id, vehicle_model, vehicle_number, vehicle_color, license_number, verification_status, is_available, current_lat, current_lng, rating_avg, total_trips, total_earnings) VALUES
(2, (SELECT id FROM vehicle_categories WHERE slug='car-5'), 'Honda City e:HEV', 'DL-01-RX-4821', 'Obsidian Black', 'DL04-2019-008421', 'verified', TRUE, 28.6305, 77.2177, 4.92, 412, 184250.00),
(3, (SELECT id FROM vehicle_categories WHERE slug='car-4'), 'Maruti Swift ZXi', 'DL-03-RX-1190', 'Arctic White', 'DL03-2020-003912', 'verified', TRUE, 28.6210, 77.2110, 4.84, 329, 112400.00),
(4, (SELECT id FROM vehicle_categories WHERE slug='auto'), 'Bajaj RE Compact CNG', 'DL-1R-RX-7732', 'Emerald & Gold', 'DL01-2018-009123', 'verified', TRUE, 28.6340, 77.2220, 4.78, 618, 94500.00),
(5, (SELECT id FROM vehicle_categories WHERE slug='bike'), 'Ather 450X Apex', 'DL-05-EV-3349', 'Stealth Grey', 'DL05-2021-005521', 'verified', TRUE, 28.6285, 77.2155, 4.95, 510, 68200.00),
(6, (SELECT id FROM vehicle_categories WHERE slug='e-rickshaw'), 'Mahindra Treo Zor', 'DL-02-ER-9041', 'Cyan Electric', 'DL02-2022-001198', 'verified', TRUE, 28.6318, 77.2192, 4.71, 290, 41800.00),
(7, (SELECT id FROM vehicle_categories WHERE slug='car-6'), 'Maruti XL6 Alpha+', 'DL-08-RX-6060', 'Nexa Blue', 'DL08-2020-007732', 'verified', TRUE, 28.6180, 77.2060, 4.89, 245, 149300.00),
(8, (SELECT id FROM vehicle_categories WHERE slug='car-7'), 'Toyota Innova Hycross', 'DL-01-RX-7070', 'Platinum Pearl', 'DL01-2019-006643', 'verified', TRUE, 28.6095, 77.2240, 4.96, 380, 276500.00),
(9, (SELECT id FROM vehicle_categories WHERE slug='car-8'), 'Force Urbania 8S', 'DL-04-RX-8808', 'Graphite Silver', 'DL04-2017-004419', 'verified', TRUE, 28.5950, 77.1950, 4.87, 152, 218900.00),
(10, (SELECT id FROM vehicle_categories WHERE slug='rickshaw'), 'EcoCycle Classic', 'DL-RC-0412', 'Emerald Canopy', 'DL06-2023-002210', 'verified', TRUE, 28.6335, 77.2185, 4.82, 185, 22400.00),
(11, (SELECT id FROM vehicle_categories WHERE slug='car-5'), 'Hyundai Verna SX', 'DL-09-RX-5512', 'Titan Grey', 'DL09-2024-009911', 'pending', FALSE, 28.6400, 77.2300, 4.50, 0, 0.00);

INSERT INTO driver_documents (driver_id, doc_type, doc_number, status) VALUES
(1, 'driving_license', 'DL04-2019-008421', 'approved'),
(1, 'rc_book', 'RC-DL01RX4821', 'approved'),
(1, 'insurance', 'INS-2026-99812', 'approved'),
(10, 'driving_license', 'DL09-2024-009911', 'pending'),
(10, 'rc_book', 'RC-DL09RX5512', 'pending'),
(10, 'insurance', 'INS-2026-44120', 'pending');

INSERT INTO saved_locations (name, area, city, lat, lng, category) VALUES
('Connaught Place (Central Park)', 'Rajiv Chowk, Central Delhi', 'New Delhi', 28.6315, 77.2167, 'transit'),
('IGI Airport Terminal 3', 'Indira Gandhi International Airport', 'New Delhi', 28.5562, 77.1000, 'airport'),
('DLF CyberHub', 'DLF Phase 2, NH-48', 'Gurugram', 28.4950, 77.0895, 'tech_park'),
('Noida Sector 62 Tech Corridor', 'Institutional Area, NH-24', 'Noida', 28.6279, 77.3649, 'tech_park'),
('India Gate C-Hexagon', 'Kartavya Path', 'New Delhi', 28.6129, 77.2295, 'landmark'),
('Hauz Khas Village', 'South Delhi Enclave', 'New Delhi', 28.5494, 77.2001, 'mall'),
('New Delhi Railway Station', 'Paharganj / Ajmeri Gate', 'New Delhi', 28.6429, 77.2191, 'transit'),
('AIIMS Medical Hub', 'Ansari Nagar East', 'New Delhi', 28.5672, 77.2100, 'hospital'),
('Select Citywalk Saket', 'District Centre, Saket', 'New Delhi', 28.5285, 77.2190, 'mall'),
('Dwarka Sector 21 Metro', 'Dwarka Expressway Hub', 'New Delhi', 28.5522, 77.0583, 'transit'),
('Aerocity Central Plaza', 'Hospitality District', 'New Delhi', 28.5511, 77.1213, 'airport'),
('Chandni Chowk Heritage Gate', 'Old Delhi', 'New Delhi', 28.6506, 77.2303, 'landmark'),
('Greater Kailash M-Block', 'South Delhi', 'New Delhi', 28.5482, 77.2371, 'residential'),
('Anand Vihar ISBT', 'East Delhi Transit Hub', 'New Delhi', 28.6469, 77.3160, 'transit');

INSERT INTO traffic_telemetry (corridor_name, hour_of_day, day_of_week, avg_speed_kmph, congestion_index, incident_prob, historical_trips) VALUES
('Dhaula Kuan Express Corridor', 9, 1, 44.5, 0.34, 0.08, 1420),
('Dhaula Kuan Express Corridor', 18, 5, 36.2, 0.52, 0.14, 1890),
('Sardar Patel Inner Arterial', 9, 1, 17.8, 0.86, 0.31, 980),
('Sardar Patel Inner Arterial', 18, 5, 14.5, 0.92, 0.38, 1120),
('NH-48 Elevated Express', 10, 2, 46.0, 0.31, 0.09, 2150),
('MG Road Direct Express', 10, 2, 24.5, 0.72, 0.22, 1310),
('Outer Ring Flyover Corridor', 14, 3, 48.2, 0.28, 0.06, 1650),
('Ring Road Elevated Corridor', 20, 4, 39.0, 0.44, 0.11, 1490);
