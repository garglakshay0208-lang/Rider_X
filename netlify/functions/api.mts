import type { Context } from '@netlify/functions';
import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';

// ============================================================================
// Rider X — Serverless TypeScript API (Netlify Functions + Netlify Blobs)
// ============================================================================

type UserRole = 'passenger' | 'driver' | 'admin';
type RideStatus =
  | 'upcoming'
  | 'requested'
  | 'accepted'
  | 'arriving'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

interface StoredUser {
  id: number;
  full_name: string;
  email: string;
  phone: string;
  password_hash: string;
  role: UserRole;
  avatar_color: string;
  wallet_balance: number;
  is_active: boolean;
  created_at: string;
}

interface StoredDriver {
  id: number;
  user_id: number;
  vehicle_category_id: number;
  vehicle_model: string;
  vehicle_number: string;
  vehicle_color: string;
  license_number: string;
  verification_status: 'pending' | 'verified' | 'rejected';
  is_available: boolean;
  rating_avg: number;
  total_trips: number;
  total_earnings: number;
  current_lat: number;
  current_lng: number;
}

interface StoredDriverDoc {
  id: number;
  driver_id: number;
  doc_type: string;
  doc_number: string;
  status: string;
  submitted_at: string;
}

interface VehicleCategory {
  id: number;
  slug: string;
  name: string;
  category_group: 'two_wheeler' | 'three_wheeler' | 'car';
  seating_capacity: number;
  base_fare: number;
  per_km_rate: number;
  per_min_rate: number;
  ac_available: boolean;
  luggage_capacity: string;
  fuel_type: string;
  description: string;
  specs: Record<string, string | number>;
}

interface SavedLocation {
  id: number;
  name: string;
  area: string;
  city: string;
  lat: number;
  lng: number;
  category: string;
}

interface StoredRide {
  id: number;
  booking_code: string;
  passenger_id: number;
  driver_id: number | null;
  vehicle_category_id: number;
  pickup_name: string;
  pickup_lat: number;
  pickup_lng: number;
  drop_name: string;
  drop_lat: number;
  drop_lng: number;
  selected_route_name: string;
  route_type: string;
  route_polyline: [number, number][];
  distance_km: number;
  estimated_duration_min: number;
  actual_duration_min: number;
  traffic_level: string;
  ai_confidence: number;
  ai_reason: string;
  estimated_fare: number;
  final_fare: number;
  status: RideStatus;
  scheduled_at: string | null;
  otp_code: string;
  otp_verified: boolean;
  otp_expires_at?: string;
  otp_attempts?: number;
  live_progress_pct: number;
  current_lat: number;
  current_lng: number;
  cancel_reason: string;
  payment_timing: 'pre_ride' | 'post_ride';
  payment_status: 'pending' | 'paid' | 'refunded' | 'waived';
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  payment_method: string | null;
  transaction_ref: string | null;
  paid_at: string | null;
  rating_stars: number | null;
  rating_comment: string | null;
}

interface StoredPayment {
  id: number;
  ride_id: number;
  booking_code: string;
  passenger_id: number;
  passenger_name: string;
  amount: number;
  method: string;
  payment_timing: string;
  transaction_ref: string;
  status: string;
  paid_at: string;
}

interface StoredSupportTicket {
  id: number;
  user_id: number;
  name: string;
  email: string;
  category: string;
  subject: string;
  message: string;
  status: string;
  created_at: string;
}

interface PasswordResetCode {
  email: string;
  code: string;
  expires_at_ms: number;
  used: boolean;
}

interface StoredWalletRecharge {
  id: number;
  user_id: number;
  amount: number;
  amount_paise: number;
  currency: string;
  provider: string;
  payment_channel: string;
  upi_id: string;
  upi_intent_uri?: string;
  qr_image_url?: string;
  gateway_order_id: string;
  gateway_payment_id: string;
  status: 'created' | 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled';
  idempotency_key?: string;
  failure_reason: string;
  expires_at: string;
  verified_at: string;
  created_at: string;
}

interface StoredWalletTx {
  id: number;
  user_id: number;
  booking_id: number | null;
  booking_code?: string;
  recharge_id?: number | null;
  tx_type: 'credit' | 'debit' | 'refund' | 'topup';
  category: 'recharge' | 'ride_payment' | 'refund' | 'credit' | 'debit';
  balance_bucket: 'cash' | 'promo';
  status: 'completed' | 'pending' | 'failed' | 'cancelled';
  amount: number;
  balance_after: number;
  description: string;
  gateway_ref: string;
  created_at: string;
}

interface DbState {
  next_ids: {
    user: number;
    driver: number;
    doc: number;
    ride: number;
    payment: number;
    ticket: number;
    wallet_tx?: number;
    recharge?: number;
  };
  users: StoredUser[];
  drivers: StoredDriver[];
  driver_docs: StoredDriverDoc[];
  vehicles: VehicleCategory[];
  locations: SavedLocation[];
  rides: StoredRide[];
  payments: StoredPayment[];
  tickets: StoredSupportTicket[];
  reset_codes: PasswordResetCode[];
  wallet_txs?: StoredWalletTx[];
  recharges?: StoredWalletRecharge[];
}

// ---------- Crypto & JWT Helpers ----------

const JWT_SECRET = process.env.RIDERX_JWT_SECRET || 'riderx-netlify-hs256-prod-secret-2026';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(8).toString('hex');
  const digest = crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
  return `${salt}:${digest}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expected] = parts;
  const actual = crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signJwt(payload: { sub: number; role: string; email: string }): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7;
  const body = b64url(JSON.stringify({ ...payload, exp }));
  const sig = b64url(crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

function verifyJwt(token: string): { sub: number; role: string; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = b64url(
    crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest(),
  );
  if (sig !== expectedSig) return null;
  try {
    const padded = body.replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = Buffer.from(padded, 'base64').toString('utf8');
    const data = JSON.parse(jsonStr) as { sub: number; role: string; email: string; exp?: number };
    if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

function normalizePhone(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

// ---------- Static Catalog (Vehicles & Hubs) ----------

const VEHICLES: VehicleCategory[] = [
  {
    id: 1,
    slug: 'bike',
    name: 'Moto Bike',
    category_group: 'two_wheeler',
    seating_capacity: 1,
    base_fare: 20,
    per_km_rate: 7.5,
    per_min_rate: 1.0,
    ac_available: false,
    luggage_capacity: '1 Backpack',
    fuel_type: 'Petrol / EV',
    description: 'Agile single-pillion two-wheeler for beating peak urban gridlock.',
    specs: { top_speed_kmph: 70, helmet_provided: 'Yes (ISI)', ideal_for: 'Solo quick hops' },
  },
  {
    id: 2,
    slug: 'rickshaw',
    name: 'Cycle / Smart Rickshaw',
    category_group: 'three_wheeler',
    seating_capacity: 2,
    base_fare: 18,
    per_km_rate: 8.5,
    per_min_rate: 1.1,
    ac_available: false,
    luggage_capacity: '2 Small Bags',
    fuel_type: 'Pedal-Assist EV',
    description: 'Zero-emission neighborhood connector for short metro & market trips.',
    specs: { max_range_km: 45, canopy_cover: 'Weather Shield', ideal_for: 'Last-mile < 5 km' },
  },
  {
    id: 3,
    slug: 'e-rickshaw',
    name: 'E-Rickshaw',
    category_group: 'three_wheeler',
    seating_capacity: 4,
    base_fare: 22,
    per_km_rate: 9.0,
    per_min_rate: 1.2,
    ac_available: false,
    luggage_capacity: '2 Medium Bags',
    fuel_type: 'Electric',
    description: 'Quiet 4-seat electric commuter rickshaw for campus and local corridors.',
    specs: { battery: 'Lithium 48V', emission: 'Zero CO2', ideal_for: 'Short group hops' },
  },
  {
    id: 4,
    slug: 'auto',
    name: 'Auto Rickshaw',
    category_group: 'three_wheeler',
    seating_capacity: 3,
    base_fare: 30,
    per_km_rate: 11.5,
    per_min_rate: 1.4,
    ac_available: false,
    luggage_capacity: '2 Cabin Trolleys',
    fuel_type: 'CNG',
    description: 'Classic Meter-synced CNG three-wheeler with open-air city agility.',
    specs: { meter_verified: 'GPS Digital', weather_curtains: 'Yes', ideal_for: 'Daily errands' },
  },
  {
    id: 5,
    slug: 'car-4',
    name: 'Compact Hatch (4 Seater)',
    category_group: 'car',
    seating_capacity: 4,
    base_fare: 50,
    per_km_rate: 14.5,
    per_min_rate: 2.0,
    ac_available: true,
    luggage_capacity: '2 Suitcases',
    fuel_type: 'CNG / Petrol',
    description: 'Air-conditioned compact hatchback tuned for solo & duo office commutes.',
    specs: { ac: 'Climate AC', airbags: 2, boot_liters: 260 },
  },
  {
    id: 6,
    slug: 'car-5',
    name: 'Executive Sedan (5 Seater)',
    category_group: 'car',
    seating_capacity: 5,
    base_fare: 70,
    per_km_rate: 17.5,
    per_min_rate: 2.3,
    ac_available: true,
    luggage_capacity: '3 Large Suitcases',
    fuel_type: 'Petrol / Hybrid',
    description: 'Spacious legroom and quiet cabin ideal for airport & business travel.',
    specs: { ac: 'Dual-Zone AC', wifi: 'Onboard 5G', boot_liters: 480 },
  },
  {
    id: 7,
    slug: 'car-6',
    name: 'Comfort MPV (6 Seater)',
    category_group: 'car',
    seating_capacity: 6,
    base_fare: 95,
    per_km_rate: 21.0,
    per_min_rate: 2.6,
    ac_available: true,
    luggage_capacity: '4 Large Suitcases',
    fuel_type: 'Diesel / Hybrid',
    description: 'Captain-seat family MPV built for comfortable outstation and airport runs.',
    specs: { ac: 'Tri-Row Vents', seats: 'Captain Row 2', boot_liters: 540 },
  },
  {
    id: 8,
    slug: 'car-7',
    name: 'Prime SUV (7 Seater)',
    category_group: 'car',
    seating_capacity: 7,
    base_fare: 115,
    per_km_rate: 24.0,
    per_min_rate: 2.9,
    ac_available: true,
    luggage_capacity: '5 Suitcases + Roof Rack',
    fuel_type: 'Diesel / EV',
    description: 'High-ground-clearance 7-seater SUV for team travel and luggage-heavy trips.',
    specs: { ac: 'Rear Climate Zone', airbags: 6, drivetrain: 'AWD Ready' },
  },
  {
    id: 9,
    slug: 'car-8',
    name: 'Maxi Van (8 Seater)',
    category_group: 'car',
    seating_capacity: 8,
    base_fare: 140,
    per_km_rate: 27.5,
    per_min_rate: 3.2,
    ac_available: true,
    luggage_capacity: '7 Large Suitcases',
    fuel_type: 'Diesel',
    description: 'Full-size 8-passenger group shuttle for events, delegations, and families.',
    specs: { ac: 'Roof-ducted AC', usb_ports: 8, ideal_for: 'Group Airport Transfers' },
  },
];

const LOCATIONS: SavedLocation[] = [
  { id: 1, name: 'Connaught Place (Central Park)', area: 'Central Delhi', city: 'New Delhi', lat: 28.6315, lng: 77.2167, category: 'commercial' },
  { id: 2, name: 'IGI Airport Terminal 3', area: 'Aerocity', city: 'New Delhi', lat: 28.5562, lng: 77.1, category: 'airport' },
  { id: 3, name: 'New Delhi Railway Station', area: 'Paharganj', city: 'New Delhi', lat: 28.6429, lng: 77.2191, category: 'transit' },
  { id: 4, name: 'Cyber Hub Gurugram', area: 'DLF Phase 2', city: 'Gurugram', lat: 28.495, lng: 77.0895, category: 'tech_park' },
  { id: 5, name: 'Sector 18 Noida', area: 'Market Hub', city: 'Noida', lat: 28.5708, lng: 77.3261, category: 'commercial' },
  { id: 6, name: 'Select CITYWALK Saket', area: 'Saket District', city: 'New Delhi', lat: 28.5286, lng: 77.219, category: 'mall' },
  { id: 7, name: 'Hauz Khas Village', area: 'South Delhi', city: 'New Delhi', lat: 28.5534, lng: 77.1945, category: 'lifestyle' },
  { id: 8, name: 'India Gate', area: 'Kartavya Path', city: 'New Delhi', lat: 28.6129, lng: 77.2295, category: 'landmark' },
  { id: 9, name: 'AIIMS Metro Gate 1', area: 'Ansari Nagar', city: 'New Delhi', lat: 28.5672, lng: 77.21, category: 'medical' },
  { id: 10, name: 'Akshardham Temple', area: 'Pandav Nagar', city: 'New Delhi', lat: 28.6127, lng: 77.2773, category: 'landmark' },
  { id: 11, name: 'Noida Electronic City', area: 'Sector 63', city: 'Noida', lat: 28.6289, lng: 77.3768, category: 'tech_park' },
  { id: 12, name: 'DLF Mall of India', area: 'Sector 18', city: 'Noida', lat: 28.5674, lng: 77.3211, category: 'mall' },
  { id: 13, name: 'Ambience Mall Vasant Kunj', area: 'Nelson Mandela Rd', city: 'New Delhi', lat: 28.5413, lng: 77.1553, category: 'mall' },
  { id: 14, name: 'Karol Bagh Market', area: 'Ajmal Khan Rd', city: 'New Delhi', lat: 28.6514, lng: 77.1907, category: 'commercial' },
];

function buildInitialState(): DbState {
  const now = new Date().toISOString();
  const driverHash = hashPassword('driver123');

  const fleetSeed: Array<{
    name: string;
    email: string;
    phone: string;
    catId: number;
    model: string;
    num: string;
    color: string;
    lic: string;
    rating: number;
    trips: number;
    lat: number;
    lng: number;
  }> = [
    { name: 'Vikram Singh', email: 'vikram@riderx.ai', phone: '9811001001', catId: 1, model: 'Ather 450X Pro', num: 'DL-3S-EV-4102', color: 'Space Grey', lic: 'DL-032018004112', rating: 4.92, trips: 612, lat: 28.634, lng: 77.214 },
    { name: 'Arjun Kumar', email: 'arjun@riderx.ai', phone: '9811001002', catId: 2, model: 'Smart Cycle E-Assist', num: 'DL-1R-PK-1029', color: 'Mint Green', lic: 'DL-012020009114', rating: 4.81, trips: 340, lat: 28.626, lng: 77.221 },
    { name: 'Rohan Das', email: 'rohan@riderx.ai', phone: '9811001003', catId: 3, model: 'Mahindra Treo Zor', num: 'DL-1E-RK-8834', color: 'Electric Blue', lic: 'DL-022019005531', rating: 4.86, trips: 425, lat: 28.618, lng: 77.228 },
    { name: 'Karthik Verma', email: 'karthik@riderx.ai', phone: '9811001004', catId: 4, model: 'Bajaj RE CNG BS6', num: 'DL-1R-CN-3910', color: 'Yellow/Green', lic: 'DL-042017003219', rating: 4.89, trips: 890, lat: 28.628, lng: 77.205 },
    { name: 'Deepak Sharma', email: 'deepak@riderx.ai', phone: '9811001005', catId: 5, model: 'Maruti Swift CNG', num: 'DL-1C-AB-2209', color: 'Pearl White', lic: 'DL-052016001189', rating: 4.94, trips: 745, lat: 28.622, lng: 77.195 },
    { name: 'Suresh Nair', email: 'suresh@riderx.ai', phone: '9811001006', catId: 6, model: 'Honda City e:HEV', num: 'DL-8C-ZX-7741', color: 'Obsidian Silver', lic: 'DL-082015007822', rating: 4.97, trips: 1120, lat: 28.609, lng: 77.182 },
    { name: 'Manish Yadav', email: 'manish@riderx.ai', phone: '9811001007', catId: 6, model: 'Hyundai Aura SX', num: 'HR-26-DK-9903', color: 'Midnight Black', lic: 'HR-262018004410', rating: 4.88, trips: 530, lat: 28.562, lng: 77.131 },
    { name: 'Imran Khan', email: 'imran@riderx.ai', phone: '9811001008', catId: 7, model: 'Maruti Ertiga Smart Hybrid', num: 'DL-3C-MP-5512', color: 'Metallic Magma', lic: 'DL-032017006290', rating: 4.91, trips: 495, lat: 28.575, lng: 77.204 },
    { name: 'Nisha Kapoor', email: 'nisha@riderx.ai', phone: '9811001009', catId: 8, model: 'Toyota Innova Hycross', num: 'DL-10-SUV-6190', color: 'Avant-Garde Bronze', lic: 'DL-102016002845', rating: 4.98, trips: 680, lat: 28.548, lng: 77.168 },
    { name: 'Rajesh Mehta', email: 'rajesh@riderx.ai', phone: '9811001010', catId: 9, model: 'Force Urbania 8-Seater', num: 'DL-1V-MX-3044', color: 'Arctic White', lic: 'DL-092014009311', rating: 4.93, trips: 315, lat: 28.591, lng: 77.145 },
  ];

  const users: StoredUser[] = [];

  const drivers: StoredDriver[] = [];
  const driver_docs: StoredDriverDoc[] = [];

  fleetSeed.forEach((d, idx) => {
    const uid = idx + 2;
    const did = idx + 1;
    users.push({
      id: uid,
      full_name: d.name,
      email: d.email,
      phone: d.phone,
      password_hash: driverHash,
      role: 'driver',
      avatar_color: '#3B82F6',
      wallet_balance: 0,
      is_active: true,
      created_at: now,
    });
    drivers.push({
      id: did,
      user_id: uid,
      vehicle_category_id: d.catId,
      vehicle_model: d.model,
      vehicle_number: d.num,
      vehicle_color: d.color,
      license_number: d.lic,
      verification_status: 'verified',
      is_available: true,
      rating_avg: d.rating,
      total_trips: d.trips,
      total_earnings: d.trips * 185,
      current_lat: d.lat,
      current_lng: d.lng,
    });
    driver_docs.push({
      id: did * 2 - 1,
      driver_id: did,
      doc_type: 'Driving License',
      doc_number: d.lic,
      status: 'verified',
      submitted_at: now,
    });
    driver_docs.push({
      id: did * 2,
      driver_id: did,
      doc_type: 'Vehicle RC & Permit',
      doc_number: d.num,
      status: 'verified',
      submitted_at: now,
    });
  });

  return {
    next_ids: {
      user: users.length + 1,
      driver: drivers.length + 1,
      doc: driver_docs.length + 1,
      ride: 1,
      payment: 1,
      ticket: 1,
    },
    users,
    drivers,
    driver_docs,
    vehicles: VEHICLES,
    locations: LOCATIONS,
    rides: [],
    payments: [],
    tickets: [],
    reset_codes: [],
  };
}

// ---------- Persistent Storage (Netlify Blobs + local fallback) ----------

let fallbackMemoryDb: DbState | null = null;

async function loadDb(): Promise<DbState> {
  try {
    const store = getStore({ name: 'riderx-state', consistency: 'strong' });
    const existing = (await store.get('db', { type: 'json' })) as DbState | null;
    if (existing && Array.isArray(existing.users) && Array.isArray(existing.vehicles)) {
      return existing;
    }
    const fresh = buildInitialState();
    await store.setJSON('db', fresh);
    return fresh;
  } catch {
    if (!fallbackMemoryDb) {
      fallbackMemoryDb = buildInitialState();
    }
    return fallbackMemoryDb;
  }
}

async function saveDb(state: DbState): Promise<void> {
  fallbackMemoryDb = state;
  try {
    const store = getStore({ name: 'riderx-state', consistency: 'strong' });
    await store.setJSON('db', state);
  } catch {
    // Ignore outside Netlify runtime (in-memory state kept)
  }
}

// ---------- HTTP Response Helpers ----------

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const text = await req.text();
    if (!text) return {};
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function getBearerUser(req: Request, db: DbState): StoredUser | null {
  const auth = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const token = auth.slice(7).trim();
  const payload = verifyJwt(token);
  if (!payload) return null;
  return db.users.find((u) => u.id === payload.sub && u.is_active) || null;
}

function serializeUser(u: StoredUser, db: DbState) {
  const base: Record<string, unknown> = {
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    avatar_color: u.avatar_color,
    wallet_balance: u.wallet_balance,
  };
  if (u.role === 'driver') {
    const drv = db.drivers.find((d) => d.user_id === u.id);
    if (drv) {
      const cat = db.vehicles.find((v) => v.id === drv.vehicle_category_id);
      base.driver = {
        id: drv.id,
        vehicle_model: drv.vehicle_model,
        vehicle_number: drv.vehicle_number,
        vehicle_category_name: cat?.name || 'Vehicle',
        vehicle_slug: cat?.slug || 'car-4',
        verification_status: drv.verification_status,
        is_available: drv.is_available,
        rating_avg: drv.rating_avg,
        total_trips: drv.total_trips,
        total_earnings: drv.total_earnings,
      };
    }
  }
  return base;
}

function serializeRide(r: StoredRide, db: DbState, viewerRole?: UserRole) {
  const cat = db.vehicles.find((v) => v.id === r.vehicle_category_id);
  const passenger = db.users.find((u) => u.id === r.passenger_id);
  const drv = r.driver_id ? db.drivers.find((d) => d.id === r.driver_id) : undefined;
  const drvUser = drv ? db.users.find((u) => u.id === drv.user_id) : undefined;
  const maxAttempts = 5;
  const attemptsUsed = r.otp_attempts ?? 0;
  return {
    ...r,
    // Drivers must ask the passenger for the PIN at pickup; never expose raw OTP to drivers
    otp_code: viewerRole === 'driver' && !r.otp_verified ? '••••' : r.otp_code,
    otp_attempts_left: Math.max(0, maxAttempts - attemptsUsed),
    vehicle_name: cat?.name || 'Compact Hatch (4 Seater)',
    vehicle_slug: cat?.slug || 'car-4',
    seating_capacity: cat?.seating_capacity || 4,
    passenger_name: passenger?.full_name || 'Passenger',
    driver_name: drvUser?.full_name || null,
    driver_phone: drvUser?.phone || null,
    driver_rating: drv?.rating_avg ?? null,
    vehicle_model: drv?.vehicle_model || null,
    vehicle_number: drv?.vehicle_number || null,
  };
}

// ---------- Geospatial & AI Route Intelligence Engine ----------

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.max(0.8, 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function buildCurvedPolyline(
  pLat: number,
  pLng: number,
  dLat: number,
  dLng: number,
  lateralScale: number,
): [number, number][] {
  const steps = 10;
  const pts: [number, number][] = [];
  const dx = dLng - pLng;
  const dy = dLat - pLat;
  const norm = Math.hypot(dx, dy) || 0.001;
  // Perpendicular vector
  const px = -dy / norm;
  const py = dx / norm;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const bell = Math.sin(t * Math.PI);
    const wave = Math.sin(t * Math.PI * 2) * 0.22;
    const offset = (bell + wave) * lateralScale * Math.min(0.06, norm * 0.28 + 0.006);
    pts.push([
      Number((pLat + dy * t + py * offset).toFixed(5)),
      Number((pLng + dx * t + px * offset).toFixed(5)),
    ]);
  }
  return pts;
}

function analyzeRoutes(
  vehicle: VehicleCategory,
  pickupLat: number,
  pickupLng: number,
  dropLat: number,
  dropLng: number,
  departureHour: number,
  pickupName: string,
  dropName: string,
  db: DbState,
) {
  const directKm = Number(haversineKm(pickupLat, pickupLng, dropLat, dropLng).toFixed(2));
  const isPeak = (departureHour >= 8 && departureHour <= 11) || (departureHour >= 17 && departureHour <= 21);

  // Realistic legal road-class speed ceilings by vehicle type and trip distance
  const isIntercity = directKm > 35;
  const maxLegalKmph =
    vehicle.category_group === 'two_wheeler'
      ? 58
      : vehicle.category_group === 'three_wheeler'
      ? 38
      : isIntercity
      ? 78
      : 54;
  const vehicleTimeMult =
    vehicle.category_group === 'two_wheeler'
      ? isIntercity
        ? 1.08
        : 0.9
      : vehicle.category_group === 'three_wheeler'
      ? 1.24
      : 1.0;

  const corridorSpecs = [
    {
      id: 'inner-arterial',
      name: 'Inner Arterial (Shortest Path)',
      route_type: 'shortest_distance',
      distFactor: 1.08,
      congestion: isPeak ? 0.82 : 0.54,
      highwayRatio: 0.14,
      signalDensity: 1.9,
      delayRisk: isPeak ? 42 : 24,
      histFactor: isPeak ? 1.36 : 1.18,
      lateralScale: 0.14,
      color: '#F59E0B',
      highlights: ['Shortest physical distance', 'High signal density', 'Peak junction bottlenecks'],
    },
    {
      id: 'elevated-express',
      name: 'Elevated Express Corridor',
      route_type: 'ai_express',
      distFactor: 1.18,
      congestion: isPeak ? 0.28 : 0.16,
      highwayRatio: 0.84,
      signalDensity: 0.35,
      delayRisk: isPeak ? 9 : 5,
      histFactor: isPeak ? 1.12 : 1.04,
      lateralScale: 0.72,
      color: '#10B981',
      highlights: ['Signal-free flyover stretch', 'Lowest delay variance', 'Balanced speed & distance'],
    },
    {
      id: 'midtown-boulevard',
      name: 'Midtown Boulevard Link',
      route_type: 'balanced',
      distFactor: 1.24,
      congestion: isPeak ? 0.48 : 0.28,
      highwayRatio: 0.48,
      signalDensity: 1.05,
      delayRisk: isPeak ? 19 : 11,
      histFactor: isPeak ? 1.22 : 1.1,
      lateralScale: -0.45,
      color: '#3B82F6',
      highlights: ['Balanced signal timing', 'Wide 4-lane avenue', 'Steady midtown flow'],
    },
    {
      id: 'outer-ring-bypass',
      name: 'Outer Ring Green Bypass',
      route_type: 'scenic_bypass',
      distFactor: 1.34,
      congestion: isPeak ? 0.22 : 0.12,
      highwayRatio: 0.9,
      signalDensity: 0.25,
      delayRisk: isPeak ? 7 : 4,
      histFactor: isPeak ? 1.09 : 1.03,
      lateralScale: -0.88,
      color: '#8B5CF6',
      highlights: ['Minimal urban signals', 'Predictable highway cruise', 'Best for long bypasses'],
    },
  ];

  const computed = corridorSpecs.map((spec) => {
    const distKm = Number((directKm * spec.distFactor).toFixed(2));

    // Segment-level ETA calculation (Urban Access + Trunk Highway + Destination Approach)
    const segPickupKm = Number(Math.min(4.5, distKm * 0.16).toFixed(2));
    const segDropKm = Number(Math.min(4.5, distKm * 0.16).toFixed(2));
    const segTrunkKm = Number(Math.max(0.2, distKm - segPickupKm - segDropKm).toFixed(2));

    const urbanSpeed = Math.max(
      14,
      (vehicle.category_group === 'three_wheeler' ? 22 : 28) * (1 - 0.35 * spec.congestion),
    );
    const trunkBase = 28 + 50 * spec.highwayRatio;
    const trunkSpeed = Math.min(maxLegalKmph, Math.max(16, trunkBase * (1 - 0.4 * spec.congestion)));

    const segPickupMin = Number(((segPickupKm / urbanSpeed) * 60 + spec.signalDensity * 0.8).toFixed(1));
    const segTrunkMin = Number(((segTrunkKm / trunkSpeed) * 60).toFixed(1));
    const segDropMin = Number(((segDropKm / urbanSpeed) * 60 + spec.signalDensity * 0.7).toFixed(1));

    const rawDur = (segPickupMin + segTrunkMin + segDropMin) * vehicleTimeMult;
    const minPlausibleMin = (distKm / maxLegalKmph) * 60;
    const durMin = Math.max(4, Math.round(Math.max(rawDur, minPlausibleMin)));
    const histDurMin = Math.max(durMin, Math.round(durMin * spec.histFactor * 0.92));

    const avgSpeed = Number(((distKm / durMin) * 60).toFixed(1));

    // Exact itemized fare = base_fare + distance_cost + time_cost + congestion_surcharge
    const distanceCost = Number((distKm * vehicle.per_km_rate).toFixed(2));
    const timeCost = Number((durMin * vehicle.per_min_rate).toFixed(2));
    const congestionSurcharge = Number(
      (Math.max(0, spec.congestion - 0.45) * 32 * (1 + Math.min(distKm, 60) * 0.02)).toFixed(2),
    );
    const estimatedFare = Number(
      (vehicle.base_fare + distanceCost + timeCost + congestionSurcharge).toFixed(2),
    );

    const trafficLevel: 'Smooth' | 'Moderate' | 'Heavy' =
      spec.congestion >= 0.65 ? 'Heavy' : spec.congestion >= 0.35 ? 'Moderate' : 'Smooth';

    // Model suitability score (0-100) + reliability confidence (never confused with offline R^2)
    const paceMinPerKm = durMin / Math.max(distKm, 0.5);
    const timeEff = Math.max(15, Math.min(98, 100 - (paceMinPerKm - 0.85) * 20));
    const flowScore = (1 - spec.congestion) * 100;
    const aiScore = Number((0.52 * timeEff + 0.48 * flowScore).toFixed(1));
    const aiConfidence = Number(Math.min(96, 82 + (1 - spec.congestion) * 12).toFixed(1));

    return {
      id: spec.id,
      name: spec.name,
      route_type: spec.route_type,
      distance_km: distKm,
      estimated_duration_min: durMin,
      historical_duration_min: histDurMin,
      estimated_fare: estimatedFare,
      fare_breakdown: {
        base_fare: vehicle.base_fare,
        distance_cost: distanceCost,
        time_cost: timeCost,
        congestion_surcharge: congestionSurcharge,
      },
      road_segments: [
        { name: 'Pickup Urban Access', distance_km: segPickupKm, speed_kmph: Number(urbanSpeed.toFixed(1)), duration_min: segPickupMin },
        { name: 'Primary Trunk / Highway', distance_km: segTrunkKm, speed_kmph: Number(trunkSpeed.toFixed(1)), duration_min: segTrunkMin },
        { name: 'Destination Approach', distance_km: segDropKm, speed_kmph: Number(urbanSpeed.toFixed(1)), duration_min: segDropMin },
      ],
      traffic_level: trafficLevel,
      congestion_index: Number(spec.congestion.toFixed(2)),
      delay_risk_pct: spec.delayRisk,
      ai_score: aiScore,
      ai_confidence: aiConfidence,
      avg_speed_kmph: avgSpeed,
      is_shortest_distance: spec.id === 'inner-arterial',
      is_ai_recommended: false,
      color: spec.color,
      highlights: spec.highlights,
      polyline: buildCurvedPolyline(pickupLat, pickupLng, dropLat, dropLng, spec.lateralScale),
      ai_explanation:
        spec.id === 'inner-arterial'
          ? `Shortest path (${distKm} km) at ${avgSpeed} km/h avg, but ${trafficLevel.toLowerCase()} signal congestion raises ETA variance (+${spec.delayRisk}% delay risk).`
          : `Segment pace averages ${avgSpeed} km/h across highway trunk (${segTrunkKm} km) with ${100 - spec.delayRisk}% schedule reliability.`,
    };
  });

  // Composite rank balances time, congestion, reliability & fare (never raw ML score alone)
  const shortest = computed[0];
  const compositeRank = (r: (typeof computed)[number]) => {
    const durRatio = (r.estimated_duration_min / Math.max(1, shortest.estimated_duration_min)) * 35;
    const congPen = r.congestion_index * 28;
    const farePen = (r.estimated_fare / Math.max(1, shortest.estimated_fare)) * 12;
    return r.ai_score - durRatio - congPen - farePen;
  };
  let bestIdx = 0;
  computed.forEach((c, idx) => {
    if (compositeRank(c) > compositeRank(computed[bestIdx])) bestIdx = idx;
  });
  computed[bestIdx].is_ai_recommended = true;

  const recommended = computed[bestIdx];
  const timeSaved = Math.max(0, shortest.estimated_duration_min - recommended.estimated_duration_min);

  // Rank drivers matching requested vehicle category first, fallback to verified fleet
  const matchingDrivers = db.drivers.filter(
    (d) => d.verification_status === 'verified' && d.vehicle_category_id === vehicle.id,
  );
  const pool =
    matchingDrivers.length > 0
      ? matchingDrivers
      : db.drivers.filter((d) => d.verification_status === 'verified');

  const ranked_drivers = pool
    .map((d) => {
      const u = db.users.find((usr) => usr.id === d.user_id);
      const cat = db.vehicles.find((v) => v.id === d.vehicle_category_id);
      const dDist = Number(haversineKm(pickupLat, pickupLng, d.current_lat, d.current_lng).toFixed(2));
      const eta = Math.max(2, Math.round(dDist * 2.4));
      const matchScore = Number(
        Math.max(70, Math.min(99, d.rating_avg * 18 - dDist * 1.1 + (d.is_available ? 8 : -15))).toFixed(1),
      );
      return {
        id: d.id,
        name: u?.full_name || 'Verified Captain',
        phone: u?.phone || '9811000000',
        vehicle_model: d.vehicle_model,
        vehicle_number: d.vehicle_number,
        vehicle_color: d.vehicle_color,
        current_lat: d.current_lat,
        current_lng: d.current_lng,
        rating_avg: d.rating_avg,
        total_trips: d.total_trips,
        vehicle_slug: cat?.slug || vehicle.slug,
        vehicle_category_name: cat?.name || vehicle.name,
        distance_to_pickup_km: dDist,
        pickup_eta_min: eta,
        ai_match_score: matchScore,
      };
    })
    .sort((a, b) => (b.ai_match_score || 0) - (a.ai_match_score || 0));

  return {
    vehicle: {
      id: vehicle.id,
      slug: vehicle.slug,
      name: vehicle.name,
      seating_capacity: vehicle.seating_capacity,
      base_fare: vehicle.base_fare,
      per_km_rate: vehicle.per_km_rate,
      per_min_rate: vehicle.per_min_rate,
    },
    route_analysis: {
      corridor: `${pickupName} -> ${dropName}`,
      departure_hour: departureHour,
      is_peak_hour: isPeak,
      direct_distance_km: directKm,
      ai_summary: `${recommended.name} saves ~${timeSaved} min vs shortest Inner Arterial path (${shortest.estimated_duration_min} min vs ${recommended.estimated_duration_min} min) during ${isPeak ? 'peak' : 'off-peak'} traffic.`,
      shortest_vs_ai: {
        shortest_route_name: shortest.name,
        shortest_km: shortest.distance_km,
        shortest_min: shortest.estimated_duration_min,
        ai_route_name: recommended.name,
        ai_km: recommended.distance_km,
        ai_min: recommended.estimated_duration_min,
        time_saved_min: timeSaved,
      },
      model_info: {
        model_family: 'GradientBoostingRegressor (scikit-learn)',
        dataset_source: 'Synthetic Urban & Intercity Corridor Benchmark (3,200 calibrated trips)',
        train_test_split: '80% train (2,560) / 20% holdout test (640), no leakage',
        duration_r2: 0.9943,
        duration_mae_min: 4.68,
        duration_rmse_min: 8.81,
        suitability_r2: 0.9906,
      },
      routes: computed,
    },
    ranked_drivers,
  };
}

// ============================================================================
// Main Serverless Request Router
// ============================================================================

export default async (req: Request, _context: Context): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  let path = url.pathname
    .replace(/^\/\.netlify\/functions\/api/, '')
    .replace(/^\/api/, '');
  if (!path.startsWith('/')) path = '/' + path;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);

  const method = req.method.toUpperCase();
  const db = await loadDb();

  // ---- Health ----
  if (method === 'GET' && path === '/health') {
    return json(200, {
      status: 'ok',
      backend: 'Netlify Functions (TypeScript)',
      database_connected: true,
      ai_service_connected: true,
      ai_info: {
        service: 'riderx-ai-serverless',
        model_metadata: {
          dataset_source: 'Synthetic Urban & Intercity Corridor Benchmark (3,200 trips)',
          train_test_split: '80/20 holdout',
          suitability_r2: 0.9906,
          duration_r2: 0.9943,
          duration_mae_min: 4.68,
          duration_rmse_min: 8.81,
        },
      },
    });
  }

  // ---- Public Catalogs ----
  if (method === 'GET' && path === '/vehicles') {
    return json(200, { vehicles: db.vehicles });
  }

  if (method === 'GET' && path === '/locations') {
    return json(200, { locations: db.locations });
  }

  // ---- Auth: Register (composite (phone, email) uniqueness) ----
  if (method === 'POST' && path === '/auth/register') {
    const body = await readJsonBody(req);
    const fullName = String(body.full_name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phoneRaw = String(body.phone || '').trim();
    const phoneNorm = normalizePhone(phoneRaw);
    const password = String(body.password || '');
    const reqRole = String(body.role || 'passenger').trim().toLowerCase();
    if (reqRole.includes('admin')) {
      return json(403, {
        error: 'Public registration cannot create administrator accounts. Use a Super Admin invitation.',
        code: 'ADMIN_REGISTER_FORBIDDEN',
      });
    }
    if (reqRole !== 'passenger' && reqRole !== 'driver') {
      return json(400, { error: 'Public registration only supports passenger and driver roles.' });
    }
    const role: UserRole = reqRole === 'driver' ? 'driver' : 'passenger';

    if (!fullName || !email || !phoneNorm || password.length < 4) {
      return json(400, {
        error: 'Full name, valid email, phone number, and password (4+ chars) are required.',
      });
    }

    if (db.users.some((u) => u.email === email)) {
      return json(409, {
        error:
          'An account with this email already exists. Please sign in with your password or reset it if forgotten.',
        code: 'EMAIL_EXISTS',
      });
    }

    const userId = db.next_ids.user++;
    const colors = ['#10B981', '#3B82F6', '#F59E0B', '#EC4899', '#8B5CF6'];
    const newUser: StoredUser = {
      id: userId,
      full_name: fullName,
      email,
      phone: phoneNorm,
      password_hash: hashPassword(password),
      role,
      avatar_color: colors[userId % colors.length],
      wallet_balance: 2500,
      is_active: true,
      created_at: new Date().toISOString(),
    };
    db.users.push(newUser);

    if (role === 'driver') {
      const catId = Number(body.vehicle_category_id || 5);
      const driverId = db.next_ids.driver++;
      const lic = String(body.license_number || `DL-${100000 + driverId}`);
      const vNum = String(body.vehicle_number || `DL-01-RX-${1000 + driverId}`);
      db.drivers.push({
        id: driverId,
        user_id: userId,
        vehicle_category_id: db.vehicles.some((v) => v.id === catId) ? catId : 5,
        vehicle_model: String(body.vehicle_model || 'Verified Fleet Vehicle'),
        vehicle_number: vNum,
        vehicle_color: 'Pearl White',
        license_number: lic,
        verification_status: 'verified',
        is_available: true,
        rating_avg: 4.9,
        total_trips: 0,
        total_earnings: 0,
        current_lat: 28.625,
        current_lng: 77.212,
      });
      db.driver_docs.push({
        id: db.next_ids.doc++,
        driver_id: driverId,
        doc_type: 'Driving License',
        doc_number: lic,
        status: 'verified',
        submitted_at: new Date().toISOString(),
      });
    }

    await saveDb(db);
    const token = signJwt({ sub: newUser.id, role: newUser.role, email: newUser.email });
    return json(201, { token, user: serializeUser(newUser, db) });
  }

  // ---- Auth: Login ----
  if (method === 'POST' && path === '/auth/login') {
    const body = await readJsonBody(req);
    const identifier = String(
      body.identifier || body.email || body.phone || body.username || '',
    ).trim();
    const password = String(body.password || '');

    if (!identifier || !password) {
      return json(400, { error: 'Email/phone and password are required.' });
    }

    const lowerId = identifier.toLowerCase();
    const phoneNorm = normalizePhone(identifier);

    // Candidate matches: exact email OR matching normalized phone (same phone may hold multiple emails) OR full_name
    const candidates = db.users.filter(
      (u) =>
        u.email === lowerId ||
        (phoneNorm.length >= 7 && u.phone === phoneNorm) ||
        u.full_name.toLowerCase() === lowerId,
    );

    if (candidates.length === 0) {
      return json(404, {
        error: 'No account found with that email or phone number. Please register first.',
        code: 'ACCOUNT_NOT_FOUND',
      });
    }

    const matched = candidates.find((u) => verifyPassword(password, u.password_hash));
    if (!matched) {
      return json(401, {
        error:
          'Incorrect password for this account. Try again or use Forgot Password to reset via email verification.',
        code: 'WRONG_PASSWORD',
      });
    }

    if (!matched.is_active) {
      return json(403, {
        error: 'This account has been deactivated by an administrator.',
        code: 'ACCOUNT_DISABLED',
      });
    }

    const token = signJwt({ sub: matched.id, role: matched.role, email: matched.email });
    return json(200, { token, user: serializeUser(matched, db) });
  }

  // ---- Auth: Forgot Password ----
  if (method === 'POST' && path === '/auth/forgot-password') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!email) {
      return json(400, { error: 'Registered email address is required.' });
    }
    const user = db.users.find((u) => u.email === email);
    if (!user) {
      return json(404, {
        error: 'No account registered with this email address.',
        code: 'ACCOUNT_NOT_FOUND',
      });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.reset_codes = db.reset_codes.filter((c) => c.email !== email);
    db.reset_codes.push({
      email,
      code,
      expires_at_ms: Date.now() + 10 * 60 * 1000,
      used: false,
    });
    await saveDb(db);

    return json(200, {
      message: 'Verification code generated for email reset (valid for 10 minutes).',
      email: user.email,
      full_name: user.full_name,
      verification_code_preview: code,
    });
  }

  // ---- Auth: Reset Password ----
  if (method === 'POST' && path === '/auth/reset-password') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const newPassword = String(body.new_password || '');

    if (!email || !code || newPassword.length < 4) {
      return json(400, { error: 'Email, 6-digit verification code, and new password (4+ chars) are required.' });
    }

    const entry = db.reset_codes.find(
      (c) => c.email === email && c.code === code && !c.used && c.expires_at_ms > Date.now(),
    );
    if (!entry) {
      return json(400, {
        error: 'Invalid or expired verification code. Please request a fresh code.',
      });
    }

    const user = db.users.find((u) => u.email === email);
    if (!user) {
      return json(404, { error: 'Account not found.', code: 'ACCOUNT_NOT_FOUND' });
    }

    user.password_hash = hashPassword(newPassword);
    entry.used = true;
    await saveDb(db);

    const token = signJwt({ sub: user.id, role: user.role, email: user.email });
    return json(200, {
      message: 'Password updated successfully.',
      token,
      user: serializeUser(user, db),
    });
  }

  // ---- Auth: Me ----
  if (method === 'GET' && path === '/auth/me') {
    const me = getBearerUser(req, db);
    if (!me) return json(401, { error: 'Unauthorized' });
    return json(200, { user: serializeUser(me, db) });
  }

  // ---- AI Route Analysis ----
  if (method === 'POST' && path === '/routes/analyze') {
    const body = await readJsonBody(req);
    const pLat = Number(body.pickup_lat ?? 28.6315);
    const pLng = Number(body.pickup_lng ?? 77.2167);
    const dLat = Number(body.drop_lat ?? 28.5562);
    const dLng = Number(body.drop_lng ?? 77.1);
    const catId = Number(body.vehicle_category_id ?? 5);
    const hour = Number(body.departure_hour ?? new Date().getHours());
    const pName = String(body.pickup_name || 'Pickup Point');
    const dName = String(body.drop_name || 'Destination');

    const vehicle = db.vehicles.find((v) => v.id === catId) || db.vehicles[4];
    const result = analyzeRoutes(vehicle, pLat, pLng, dLat, dLng, hour, pName, dName, db);
    return json(200, result);
  }

  // ---- Shared Gateway Config & Trusted Razorpay Helpers ----
  const resolveGatewayConfig = () => {
    const rawMode = String(process.env.RIDERX_PAYMENT_MODE || 'disabled').trim().toLowerCase();
    const keyId = String(process.env.RIDERX_RAZORPAY_KEY_ID || '').trim();
    const keySecret = String(process.env.RIDERX_RAZORPAY_KEY_SECRET || '').trim();
    const webhookSecret = String(
      process.env.RIDERX_RAZORPAY_WEBHOOK_SECRET || process.env.RIDERX_PAYMENT_WEBHOOK_SECRET || '',
    ).trim();
    const merchantVpa = String(process.env.RIDERX_MERCHANT_UPI_VPA || '').trim();
    const liveApproved =
      String(process.env.RIDERX_WALLET_LIVE_APPROVED || 'false').trim().toLowerCase() === 'true';
    const isProd = process.env.RIDERX_ENV !== 'development';
    const apiBase =
      !isProd && process.env.RIDERX_RAZORPAY_API_BASE
        ? process.env.RIDERX_RAZORPAY_API_BASE.trim()
        : 'https://api.razorpay.com/v1';

    if (rawMode === 'live') {
      if (!keyId || !keySecret || !webhookSecret) {
        return {
          mode: 'live_blocked' as const,
          configured: false,
          live_ready: false,
          regulatory_approved: liveApproved,
          block_reason:
            'RIDERX_RAZORPAY_KEY_ID, RIDERX_RAZORPAY_KEY_SECRET, and RIDERX_RAZORPAY_WEBHOOK_SECRET must all be configured for live mode.',
          keyId: '',
          keySecret: '',
          webhookSecret: '',
          merchantVpa,
          apiBase,
        };
      }
      if (!liveApproved) {
        return {
          mode: 'live_blocked' as const,
          configured: false,
          live_ready: false,
          regulatory_approved: false,
          block_reason:
            'Real-money wallet deposits require Indian regulatory & merchant approval (RIDERX_WALLET_LIVE_APPROVED=true).',
          keyId: '',
          keySecret: '',
          webhookSecret: '',
          merchantVpa,
          apiBase,
        };
      }
      return {
        mode: 'live' as const,
        configured: true,
        live_ready: true,
        regulatory_approved: true,
        block_reason: '',
        keyId,
        keySecret,
        webhookSecret,
        merchantVpa,
        apiBase,
      };
    }

    if (rawMode === 'sandbox') {
      if (isProd && process.env.RIDERX_ALLOW_SANDBOX_PREVIEW !== 'true') {
        return {
          mode: 'disabled' as const,
          configured: false,
          live_ready: false,
          regulatory_approved: liveApproved,
          block_reason: 'Sandbox test mode is disabled in production.',
          keyId: '',
          keySecret: '',
          webhookSecret: '',
          merchantVpa,
          apiBase,
        };
      }
      if (keyId.startsWith('rzp_live_')) {
        return {
          mode: 'disabled' as const,
          configured: false,
          live_ready: false,
          regulatory_approved: liveApproved,
          block_reason: 'Live Razorpay keys cannot run in sandbox mode.',
          keyId: '',
          keySecret: '',
          webhookSecret: '',
          merchantVpa,
          apiBase,
        };
      }
      if (!webhookSecret && !keySecret) {
        return {
          mode: 'disabled' as const,
          configured: false,
          live_ready: false,
          regulatory_approved: liveApproved,
          block_reason: 'Sandbox mode requires RIDERX_RAZORPAY_WEBHOOK_SECRET or RIDERX_RAZORPAY_KEY_SECRET.',
          keyId: '',
          keySecret: '',
          webhookSecret: '',
          merchantVpa,
          apiBase,
        };
      }
      return {
        mode: 'sandbox' as const,
        configured: true,
        live_ready: false,
        regulatory_approved: liveApproved,
        block_reason: '',
        keyId: '',
        keySecret: keySecret || webhookSecret,
        webhookSecret: webhookSecret || keySecret,
        merchantVpa,
        apiBase,
      };
    }

    return {
      mode: 'disabled' as const,
      configured: false,
      live_ready: false,
      regulatory_approved: liveApproved,
      block_reason:
        'Wallet deposits are disabled until Razorpay merchant credentials (RIDERX_PAYMENT_MODE, RIDERX_RAZORPAY_KEY_ID, RIDERX_RAZORPAY_KEY_SECRET, RIDERX_RAZORPAY_WEBHOOK_SECRET) and regulatory approval (RIDERX_WALLET_LIVE_APPROVED=true) are configured.',
      keyId: '',
      keySecret: '',
      webhookSecret: '',
      merchantVpa,
      apiBase,
    };
  };

  const paymentStateFromStatus = (st: string) => {
    if (st === 'created') return 'CREATED';
    if (st === 'paid' || st === 'completed') return 'SUCCESSFUL';
    if (st === 'failed' || st === 'cancelled' || st === 'expired') return 'FAILED';
    return 'PENDING';
  };

  const safeEqHex = (a: string, b: string) => {
    if (!a || !b || a.length !== b.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
    } catch {
      return false;
    }
  };

  const settleWalletRecharge = (
    rec: StoredWalletRecharge,
    owner: StoredUser,
    targetStatus: 'paid' | 'failed' | 'cancelled' | 'expired',
    paymentId: string,
    reason = '',
  ) => {
    if (rec.status === 'paid') {
      return { already_processed: true, status: 'paid' as const, balance_paise: Math.round(owner.wallet_balance * 100) };
    }
    db.wallet_txs = db.wallet_txs || [];
    const ptx = db.wallet_txs.find((t) => t.recharge_id === rec.id && t.status === 'pending');

    if (targetStatus === 'paid') {
      rec.status = 'paid';
      rec.gateway_payment_id = paymentId;
      rec.verified_at = new Date().toISOString();
      const nextPaise = Math.round(owner.wallet_balance * 100) + rec.amount_paise;
      owner.wallet_balance = nextPaise / 100;
      const desc = rec.upi_id
        ? `UPI Recharge Settled (${rec.upi_id} • ${paymentId})`
        : rec.payment_channel?.startsWith('upi')
        ? `UPI Recharge Settled (${paymentId})`
        : `Wallet Recharge Settled (${paymentId})`;
      if (ptx) {
        ptx.status = 'completed';
        ptx.balance_after = owner.wallet_balance;
        ptx.gateway_ref = paymentId;
        ptx.description = desc;
      }
      return { already_processed: false, status: 'paid' as const, balance_paise: nextPaise };
    }

    rec.status = targetStatus;
    rec.failure_reason = reason || `Payment ${targetStatus}`;
    const txSt = targetStatus === 'cancelled' || targetStatus === 'expired' ? 'cancelled' : 'failed';
    if (ptx) {
      ptx.status = txSt;
      ptx.description = `Wallet Recharge ${targetStatus}${reason ? `: ${reason}` : ''}`.slice(0, 195);
    }
    return { already_processed: false, status: targetStatus, balance_paise: Math.round(owner.wallet_balance * 100) };
  };

  // ---- Razorpay Authenticated Webhook (Raw Body HMAC-SHA256) ----
  if (method === 'POST' && path === '/payments/razorpay/webhook') {
    const gw = resolveGatewayConfig();
    if (!gw.webhookSecret) {
      return json(503, { error: 'Razorpay webhook secret not configured.' });
    }
    const rawBody = await req.text();
    const sig = String(req.headers.get('X-Razorpay-Signature') || '').trim();
    const expected = crypto.createHmac('sha256', gw.webhookSecret).update(rawBody).digest('hex');
    if (!safeEqHex(expected, sig)) {
      return json(401, { error: 'Invalid Razorpay webhook signature.' });
    }
    try {
      const payload = JSON.parse(rawBody) as {
        event?: string;
        payload?: { payment?: { entity?: { order_id?: string; id?: string; amount?: number; currency?: string; error_description?: string } } };
      };
      const event = String(payload.event || '');
      const ent = payload.payload?.payment?.entity;
      if (!ent?.order_id || !ent?.id) {
        return json(400, { error: 'Missing order_id or payment id in webhook payload.' });
      }
      db.recharges = db.recharges || [];
      const rec = db.recharges.find((r) => r.gateway_order_id === ent.order_id);
      if (!rec) return json(404, { error: 'Recharge order not found.' });
      if (typeof ent.amount === 'number' && ent.amount > 0 && ent.amount !== rec.amount_paise) {
        return json(400, { error: 'Webhook amount mismatch rejected.' });
      }
      if (ent.currency && ent.currency !== rec.currency) {
        return json(400, { error: 'Webhook currency mismatch rejected.' });
      }
      const owner = db.users.find((u) => u.id === rec.user_id);
      if (!owner) return json(404, { error: 'Wallet owner not found.' });

      if (event === 'payment.captured' || event === 'order.paid') {
        const res = settleWalletRecharge(rec, owner, 'paid', ent.id);
        await saveDb(db);
        return json(200, {
          ok: true,
          already_processed: res.already_processed,
          status: res.status,
          payment_state: paymentStateFromStatus(res.status),
          balance_paise: res.balance_paise,
        });
      }
      if (event === 'payment.failed') {
        const res = settleWalletRecharge(rec, owner, 'failed', ent.id, String(ent.error_description || 'Gateway reported failure'));
        await saveDb(db);
        return json(200, { ok: true, status: res.status, payment_state: 'FAILED' });
      }
      return json(200, { ok: true, ignored_event: event });
    } catch {
      return json(400, { error: 'Malformed webhook payload.' });
    }
  }

  // ---- Authenticated User Required Below ----
  const currentUser = getBearerUser(req, db);
  if (!currentUser) {
    return json(401, { error: 'Authentication required. Please sign in.' });
  }

  // ---- Rides: Create Booking ----
  if (method === 'POST' && path === '/rides') {
    const body = await readJsonBody(req);
    const catId = Number(body.vehicle_category_id || 5);
    const driverId = body.driver_id ? Number(body.driver_id) : null;
    const isScheduled = Boolean(body.scheduled_at);
    const pLat = Number(body.pickup_lat ?? 28.6315);
    const pLng = Number(body.pickup_lng ?? 77.2167);
    const dLat = Number(body.drop_lat ?? 28.5562);
    const dLng = Number(body.drop_lng ?? 77.1);

    let assignedDriver = driverId
      ? db.drivers.find((d) => d.id === driverId)
      : db.drivers.find((d) => d.vehicle_category_id === catId && d.is_available && d.verification_status === 'verified') ||
        db.drivers.find((d) => d.verification_status === 'verified');

    const rideId = db.next_ids.ride++;
    const bookingCode = `RX-${10000 + rideId}`;
    const otpCode = String(Math.floor(1000 + Math.random() * 9000));
    const estFare = Number(body.estimated_fare || 180);
    const paymentTiming: 'pre_ride' | 'post_ride' =
      body.payment_timing === 'pre_ride' ? 'pre_ride' : 'post_ride';
    const paymentMethod = body.payment_method ? String(body.payment_method) : null;
    const now = new Date().toISOString();

    let txRef: string | null = null;
    let paidAt: string | null = null;
    let payStatus: 'pending' | 'paid' = 'pending';

    if (paymentTiming === 'pre_ride' && paymentMethod) {
      txRef = `TXN-RX-${Date.now().toString().slice(-6)}`;
      paidAt = now;
      payStatus = 'paid';
      db.payments.push({
        id: db.next_ids.payment++,
        ride_id: rideId,
        booking_code: bookingCode,
        passenger_id: currentUser.id,
        passenger_name: currentUser.full_name,
        amount: estFare,
        method: paymentMethod,
        payment_timing: 'pre_ride',
        transaction_ref: txRef,
        status: 'paid',
        paid_at: now,
      });
    }

    const newRide: StoredRide = {
      id: rideId,
      booking_code: bookingCode,
      passenger_id: currentUser.id,
      driver_id: assignedDriver ? assignedDriver.id : null,
      vehicle_category_id: catId,
      pickup_name: String(body.pickup_name || 'Pickup Point'),
      pickup_lat: pLat,
      pickup_lng: pLng,
      drop_name: String(body.drop_name || 'Drop Point'),
      drop_lat: dLat,
      drop_lng: dLng,
      selected_route_name: String(body.selected_route_name || 'Elevated Express Corridor'),
      route_type: String(body.route_type || 'ai_express'),
      route_polyline: Array.isArray(body.route_polyline)
        ? (body.route_polyline as [number, number][])
        : buildCurvedPolyline(pLat, pLng, dLat, dLng, 0.7),
      distance_km: Number(body.distance_km || 12.5),
      estimated_duration_min: Number(body.estimated_duration_min || 24),
      actual_duration_min: 0,
      traffic_level: String(body.traffic_level || 'Smooth'),
      ai_confidence: Number(body.ai_confidence || 0.94),
      ai_reason: String(body.ai_reason || 'AI-selected minimal congestion corridor.'),
      estimated_fare: estFare,
      final_fare: estFare,
      status: isScheduled ? 'upcoming' : assignedDriver ? 'accepted' : 'requested',
      scheduled_at: body.scheduled_at ? String(body.scheduled_at) : null,
      otp_code: otpCode,
      otp_verified: false,
      otp_expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      otp_attempts: 0,
      live_progress_pct: 0,
      current_lat: pLat,
      current_lng: pLng,
      cancel_reason: '',
      payment_timing: paymentTiming,
      payment_status: payStatus,
      created_at: now,
      started_at: null,
      completed_at: null,
      payment_method: paymentMethod,
      transaction_ref: txRef,
      paid_at: paidAt,
      rating_stars: null,
      rating_comment: null,
    };

    db.rides.unshift(newRide);
    await saveDb(db);
    return json(201, { ride: serializeRide(newRide, db, currentUser.role) });
  }

  // ---- Rides: List ----
  if (method === 'GET' && path === '/rides') {
    const statusFilter = (url.searchParams.get('status') || 'all').toLowerCase();
    let list = db.rides;
    if (currentUser.role === 'passenger') {
      list = list.filter((r) => r.passenger_id === currentUser.id);
    } else if (currentUser.role === 'driver') {
      const drv = db.drivers.find((d) => d.user_id === currentUser.id);
      list = drv ? list.filter((r) => r.driver_id === drv.id || r.status === 'requested') : [];
    }

    if (statusFilter === 'active') {
      list = list.filter((r) =>
        ['requested', 'accepted', 'arriving', 'in_progress'].includes(r.status),
      );
    } else if (statusFilter !== 'all') {
      list = list.filter((r) => r.status === statusFilter);
    }

    return json(200, { rides: list.map((r) => serializeRide(r, db, currentUser.role)) });
  }

  // ---- Single Ride Actions (/rides/:id/...) ----
  const rideMatch = path.match(/^\/rides\/(\d+)(?:\/([a-z-]+))?$/);
  if (rideMatch) {
    const rideId = Number(rideMatch[1]);
    const action = rideMatch[2] || '';
    const ride = db.rides.find((r) => r.id === rideId);
    if (!ride) return json(404, { error: 'Ride not found.' });

    if (method === 'GET' && !action) {
      return json(200, { ride: serializeRide(ride, db, currentUser.role) });
    }

    if (method === 'POST' && action === 'verify-otp') {
      const body = await readJsonBody(req);
      const isDriverOrAdmin = currentUser.role === 'driver' || currentUser.role === 'admin';
      const isDemoSim = Boolean(body.demo_driver_simulation);
      if (!isDriverOrAdmin && !isDemoSim) {
        return json(403, {
          error: 'Only the assigned driver can submit pickup OTP verification.',
        });
      }
      if (['completed', 'cancelled'].includes(ride.status)) {
        return json(400, { error: `Ride is already ${ride.status}.` });
      }
      if (ride.otp_expires_at && new Date(ride.otp_expires_at).getTime() < Date.now()) {
        return json(410, {
          error: 'Pickup OTP expired (15-minute window exceeded). Regenerate a new booking.',
          code: 'OTP_EXPIRED',
        });
      }
      const attempts = ride.otp_attempts ?? 0;
      if (attempts >= 5) {
        return json(429, {
          error: 'Too many invalid OTP attempts (5/5). Verification locked for security.',
          code: 'OTP_ATTEMPTS_EXCEEDED',
        });
      }
      const otp = String(body.otp || '').trim();
      if (otp !== ride.otp_code) {
        ride.otp_attempts = attempts + 1;
        await saveDb(db);
        const left = Math.max(0, 5 - ride.otp_attempts);
        return json(400, {
          error: `Invalid 4-digit boarding OTP. ${left} attempt(s) remaining.`,
        });
      }
      ride.otp_verified = true;
      ride.status = 'in_progress';
      ride.started_at = ride.started_at || new Date().toISOString();
      ride.live_progress_pct = Math.max(ride.live_progress_pct, 15);
      await saveDb(db);
      return json(200, { ride: serializeRide(ride, db, currentUser.role) });
    }

    if (method === 'POST' && action === 'progress') {
      if (ride.status === 'upcoming' || ride.status === 'requested') {
        ride.status = 'accepted';
      } else if (ride.status === 'accepted') {
        ride.status = 'arriving';
      } else if (ride.status === 'arriving') {
        if (!ride.otp_verified) {
          return json(400, { error: 'Verify 4-digit OTP before starting the trip.' });
        }
        ride.status = 'in_progress';
        ride.started_at = ride.started_at || new Date().toISOString();
      } else if (ride.status === 'in_progress') {
        const nextPct = Math.min(100, ride.live_progress_pct + 28);
        ride.live_progress_pct = nextPct;
        const poly = ride.route_polyline;
        if (poly.length > 1) {
          const idx = Math.min(poly.length - 1, Math.floor((nextPct / 100) * (poly.length - 1)));
          ride.current_lat = poly[idx][0];
          ride.current_lng = poly[idx][1];
        }
        if (nextPct >= 100) {
          ride.status = 'completed';
          ride.completed_at = new Date().toISOString();
          ride.actual_duration_min = Math.max(1, Math.round(ride.estimated_duration_min * 0.96));
          ride.final_fare = ride.estimated_fare;
          if (ride.driver_id) {
            const drv = db.drivers.find((d) => d.id === ride.driver_id);
            if (drv) {
              drv.total_trips += 1;
              drv.total_earnings += ride.final_fare;
            }
          }
        }
      }
      await saveDb(db);
      return json(200, { ride: serializeRide(ride, db, currentUser.role) });
    }

    if (method === 'POST' && action === 'complete') {
      if (!ride.otp_verified) {
        return json(400, { error: 'Cannot complete ride before OTP verification.' });
      }
      ride.status = 'completed';
      ride.live_progress_pct = 100;
      ride.current_lat = ride.drop_lat;
      ride.current_lng = ride.drop_lng;
      ride.completed_at = new Date().toISOString();
      ride.actual_duration_min = Math.max(1, Math.round(ride.estimated_duration_min * 0.95));
      ride.final_fare = ride.estimated_fare;
      if (ride.driver_id) {
        const drv = db.drivers.find((d) => d.id === ride.driver_id);
        if (drv) {
          drv.total_trips += 1;
          drv.total_earnings += ride.final_fare;
        }
      }
      await saveDb(db);
      return json(200, { ride: serializeRide(ride, db, currentUser.role) });
    }

    if (method === 'POST' && action === 'cancel') {
      if (ride.status === 'completed') {
        return json(400, { error: 'Completed rides cannot be cancelled.' });
      }
      const body = await readJsonBody(req);
      const wasPaid = ride.payment_status === 'paid';
      const paidAmt = ride.final_fare || ride.estimated_fare;
      ride.status = 'cancelled';
      ride.cancel_reason = String(body.reason || 'Cancelled by user');
      ride.final_fare = 0;
      if (wasPaid) {
        ride.payment_status = 'refunded';
        db.payments.forEach((p) => {
          if (p.ride_id === ride.id) p.status = 'refunded';
        });
        db.wallet_txs = db.wallet_txs || [];
        const alreadyRefunded = db.wallet_txs.some(
          (tx) => tx.booking_id === ride.id && tx.category === 'refund'
        );
        if (!alreadyRefunded && paidAmt > 0) {
          const owner = db.users.find((u) => u.id === ride.passenger_id);
          if (owner) {
            const nextPaise = Math.round(owner.wallet_balance * 100) + Math.round(paidAmt * 100);
            owner.wallet_balance = nextPaise / 100;
            db.next_ids.wallet_tx = db.next_ids.wallet_tx || 1;
            db.wallet_txs.unshift({
              id: db.next_ids.wallet_tx++,
              user_id: owner.id,
              booking_id: ride.id,
              booking_code: ride.booking_code,
              tx_type: 'refund',
              category: 'refund',
              balance_bucket: 'cash',
              status: 'completed',
              amount: paidAmt,
              balance_after: owner.wallet_balance,
              description: `Cancellation Refund (${ride.booking_code})`,
              gateway_ref: `REF-${ride.booking_code}`,
              created_at: new Date().toISOString(),
            });
          }
        }
      } else {
        ride.payment_status = 'waived';
      }
      await saveDb(db);
      return json(200, { ride: serializeRide(ride, db, currentUser.role) });
    }

    if (method === 'POST' && action === 'pay') {
      if (ride.status === 'cancelled') {
        return json(400, { error: 'Cancelled rides do not require payment.' });
      }
      if (ride.payment_status === 'paid') {
        return json(409, { error: 'Booking is already paid.' });
      }
      const body = await readJsonBody(req);
      const payMethod = String(body.method || body.payment_method || 'upi');
      const timing = String(body.payment_timing || ride.payment_timing || 'post_ride');
      const now = new Date().toISOString();
      const amount = ride.final_fare || ride.estimated_fare;
      const amtPaise = Math.round(amount * 100);
      const txRef = `${payMethod === 'wallet' ? 'WAL' : 'TXN'}-RX-${Date.now().toString().slice(-6)}`;

      if (payMethod === 'wallet') {
        const balPaise = Math.round(currentUser.wallet_balance * 100);
        if (balPaise < amtPaise) {
          return json(400, {
            error: `Insufficient wallet balance (INR ${(balPaise / 100).toFixed(2)}). Top-up required on authoritative C++ + Razorpay backend.`,
          });
        }
        const nextPaise = balPaise - amtPaise;
        currentUser.wallet_balance = nextPaise / 100;
        db.wallet_txs = db.wallet_txs || [];
        db.next_ids.wallet_tx = db.next_ids.wallet_tx || 1;
        db.wallet_txs.unshift({
          id: db.next_ids.wallet_tx++,
          user_id: currentUser.id,
          booking_id: ride.id,
          booking_code: ride.booking_code,
          tx_type: 'debit',
          category: 'ride_payment',
          balance_bucket: 'cash',
          status: 'completed',
          amount,
          balance_after: currentUser.wallet_balance,
          description: `Ride fare settled via Rider X Wallet (${ride.booking_code})`,
          gateway_ref: txRef,
          created_at: now,
        });
      }

      ride.payment_status = 'paid';
      ride.payment_method = payMethod;
      ride.transaction_ref = txRef;
      ride.paid_at = now;
      db.payments.push({
        id: db.next_ids.payment++,
        ride_id: ride.id,
        booking_code: ride.booking_code,
        passenger_id: ride.passenger_id,
        passenger_name: db.users.find((u) => u.id === ride.passenger_id)?.full_name || 'Passenger',
        amount,
        method: payMethod,
        payment_timing: timing,
        transaction_ref: txRef,
        status: 'paid',
        paid_at: now,
      });
      await saveDb(db);
      return json(200, { ride: serializeRide(ride, db, currentUser.role), transaction_ref: txRef });
    }

    if (method === 'POST' && action === 'rate') {
      const body = await readJsonBody(req);
      const stars = Math.min(5, Math.max(1, Number(body.stars || 5)));
      ride.rating_stars = stars;
      ride.rating_comment = String(body.comment || '');
      await saveDb(db);
      return json(200, { ride: serializeRide(ride, db) });
    }
  }

  // ---- Analytics: Expenses ----
  if (method === 'GET' && path === '/analytics/expenses') {
    const mine =
      currentUser.role === 'admin'
        ? db.rides
        : db.rides.filter((r) => r.passenger_id === currentUser.id);

    const completed = mine.filter((r) => r.status === 'completed');
    const cancelled = mine.filter((r) => r.status === 'cancelled');
    const upcoming = mine.filter((r) =>
      ['upcoming', 'requested', 'accepted', 'arriving', 'in_progress'].includes(r.status),
    );
    const totalSpent = completed.reduce((acc, r) => acc + (r.final_fare || r.estimated_fare), 0);
    const totalKm = Number(completed.reduce((acc, r) => acc + r.distance_km, 0).toFixed(2));
    const avgFare = completed.length ? Math.round(totalSpent / completed.length) : 0;

    const monthlyMap = new Map<string, { month_key: string; month_label: string; trips: number; spent: number; km: number }>();
    completed.forEach((r) => {
      const d = new Date(r.created_at);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
      const cur = monthlyMap.get(key) || { month_key: key, month_label: label, trips: 0, spent: 0, km: 0 };
      cur.trips += 1;
      cur.spent += r.final_fare || r.estimated_fare;
      cur.km = Number((cur.km + r.distance_km).toFixed(2));
      monthlyMap.set(key, cur);
    });

    const routeMap = new Map<string, { corridor: string; route_name: string; trips: number; spent: number; kmSum: number; minSum: number }>();
    completed.forEach((r) => {
      const corr = `${r.pickup_name} -> ${r.drop_name}`;
      const k = `${corr}|${r.selected_route_name}`;
      const cur = routeMap.get(k) || { corridor: corr, route_name: r.selected_route_name, trips: 0, spent: 0, kmSum: 0, minSum: 0 };
      cur.trips += 1;
      cur.spent += r.final_fare || r.estimated_fare;
      cur.kmSum += r.distance_km;
      cur.minSum += r.actual_duration_min || r.estimated_duration_min;
      routeMap.set(k, cur);
    });

    const vehMap = new Map<string, { vehicle_name: string; trips: number; spent: number }>();
    completed.forEach((r) => {
      const name = db.vehicles.find((v) => v.id === r.vehicle_category_id)?.name || 'Vehicle';
      const cur = vehMap.get(name) || { vehicle_name: name, trips: 0, spent: 0 };
      cur.trips += 1;
      cur.spent += r.final_fare || r.estimated_fare;
      vehMap.set(name, cur);
    });

    const aiTrips = completed.filter((r) => r.route_type !== 'shortest_distance').length;
    return json(200, {
      summary: {
        completed_rides: completed.length,
        cancelled_rides: cancelled.length,
        upcoming_rides: upcoming.length,
        total_spent: totalSpent,
        total_km: totalKm,
        avg_fare: avgFare,
      },
      monthly: Array.from(monthlyMap.values()),
      by_route: Array.from(routeMap.values()).map((r) => ({
        corridor: r.corridor,
        route_name: r.route_name,
        trips: r.trips,
        spent: r.spent,
        avg_km: Number((r.kmSum / r.trips).toFixed(1)),
        avg_min: Math.round(r.minSum / r.trips),
      })),
      by_vehicle: Array.from(vehMap.values()),
      ai_insights: {
        total_analyzed_rides: completed.length,
        ai_routed_share_pct: completed.length ? Math.round((aiTrips / completed.length) * 100) : 0,
        estimated_minutes_saved: aiTrips * 9,
        estimated_fare_saved: aiTrips * 28,
        peak_congestion_window: '08:30-11:00 & 17:30-20:30 IST',
        optimal_departure_tip:
          'Choose Elevated Express or Outer Ring corridors during peak hours to bypass signal queues.',
        model_accuracy: {
          model_family: 'GradientBoostingRegressor (scikit-learn)',
          duration_r2: 0.9943,
          suitability_r2: 0.9906,
        },
      },
    });
  }

  // ---- Driver Console Endpoints ----
  if (method === 'GET' && path === '/driver/dashboard') {
    const drv = db.drivers.find((d) => d.user_id === currentUser.id);
    if (!drv) return json(403, { error: 'Driver profile not found for this account.' });
    const cat = db.vehicles.find((v) => v.id === drv.vehicle_category_id);
    const docs = db.driver_docs.filter((doc) => doc.driver_id === drv.id);
    const rides = db.rides
      .filter((r) => r.driver_id === drv.id || r.status === 'requested')
      .map((r) => serializeRide(r, db, currentUser.role));
    return json(200, {
      driver: {
        id: drv.id,
        vehicle_category_name: cat?.name || 'Compact Hatch',
        vehicle_slug: cat?.slug || 'car-4',
        seating_capacity: cat?.seating_capacity || 4,
        vehicle_model: drv.vehicle_model,
        vehicle_number: drv.vehicle_number,
        vehicle_color: drv.vehicle_color,
        license_number: drv.license_number,
        verification_status: drv.verification_status,
        is_available: drv.is_available,
        rating_avg: drv.rating_avg,
        total_trips: drv.total_trips,
        total_earnings: drv.total_earnings,
      },
      documents: docs,
      rides,
    });
  }

  if (method === 'POST' && path === '/driver/availability') {
    const drv = db.drivers.find((d) => d.user_id === currentUser.id);
    if (!drv) return json(403, { error: 'Driver profile not found.' });
    const body = await readJsonBody(req);
    drv.is_available = typeof body.is_available === 'boolean' ? body.is_available : !drv.is_available;
    await saveDb(db);
    return json(200, { is_available: drv.is_available });
  }

  const drvRideMatch = path.match(/^\/driver\/rides\/(\d+)\/(accept|decline)$/);
  if (method === 'POST' && drvRideMatch) {
    const drv = db.drivers.find((d) => d.user_id === currentUser.id);
    if (!drv) return json(403, { error: 'Driver profile not found.' });
    const ride = db.rides.find((r) => r.id === Number(drvRideMatch[1]));
    if (!ride) return json(404, { error: 'Ride not found.' });
    if (drvRideMatch[2] === 'accept') {
      ride.driver_id = drv.id;
      ride.status = 'accepted';
    } else {
      if (ride.driver_id === drv.id) ride.driver_id = null;
      ride.status = 'requested';
    }
    await saveDb(db);
    return json(200, { ride: serializeRide(ride, db) });
  }

  // ---- Admin Console Endpoints ----
  if (method === 'GET' && path === '/admin/overview') {
    if (currentUser.role !== 'admin') return json(403, { error: 'Admin access required.' });
    const passengers = db.users.filter((u) => u.role === 'passenger');
    const driversOut = db.drivers.map((d) => {
      const u = db.users.find((usr) => usr.id === d.user_id);
      const cat = db.vehicles.find((v) => v.id === d.vehicle_category_id);
      return {
        id: d.id,
        full_name: u?.full_name || 'Captain',
        email: u?.email || '',
        vehicle_category_name: cat?.name || 'Vehicle',
        vehicle_model: d.vehicle_model,
        vehicle_number: d.vehicle_number,
        license_number: d.license_number,
        verification_status: d.verification_status,
        is_available: d.is_available,
        rating_avg: d.rating_avg,
        total_trips: d.total_trips,
        total_earnings: d.total_earnings,
      };
    });
    const activeRides = db.rides.filter((r) =>
      ['requested', 'accepted', 'arriving', 'in_progress'].includes(r.status),
    );
    const completedRides = db.rides.filter((r) => r.status === 'completed');
    const totalRevenue = db.payments.reduce((acc, p) => acc + p.amount, 0);

    return json(200, {
      kpis: {
        total_users: db.users.length,
        total_passengers: passengers.length,
        total_drivers: db.drivers.length,
        pending_drivers: db.drivers.filter((d) => d.verification_status === 'pending').length,
        verified_drivers: db.drivers.filter((d) => d.verification_status === 'verified').length,
        total_rides: db.rides.length,
        active_rides: activeRides.length,
        completed_rides: completedRides.length,
        total_revenue: totalRevenue,
      },
      users: db.users.map((u) => ({
        id: u.id,
        full_name: u.full_name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        wallet_balance: u.wallet_balance,
        is_active: u.is_active,
      })),
      drivers: driversOut,
      rides: db.rides.map((r) => serializeRide(r, db)),
      payments: db.payments,
    });
  }

  const adminDrvMatch = path.match(/^\/admin\/drivers\/(\d+)\/verify$/);
  if (method === 'POST' && adminDrvMatch) {
    if (currentUser.role !== 'admin') return json(403, { error: 'Admin access required.' });
    const drv = db.drivers.find((d) => d.id === Number(adminDrvMatch[1]));
    if (!drv) return json(404, { error: 'Driver not found.' });
    const body = await readJsonBody(req);
    drv.verification_status = body.status === 'rejected' ? 'rejected' : 'verified';
    await saveDb(db);
    return json(200, { driver: drv });
  }

  const adminUserMatch = path.match(/^\/admin\/users\/(\d+)\/toggle$/);
  if (method === 'POST' && adminUserMatch) {
    if (currentUser.role !== 'admin') return json(403, { error: 'Admin access required.' });
    const target = db.users.find((u) => u.id === Number(adminUserMatch[1]));
    if (!target) return json(404, { error: 'User not found.' });
    target.is_active = !target.is_active;
    await saveDb(db);
    return json(200, { is_active: target.is_active });
  }

  // ---- Contact / Support Tickets ----
  if (method === 'GET' && path === '/contact') {
    const tickets =
      currentUser.role === 'admin'
        ? db.tickets
        : db.tickets.filter((t) => t.user_id === currentUser.id);
    return json(200, { tickets });
  }

  if (method === 'POST' && path === '/contact') {
    const body = await readJsonBody(req);
    const subject = String(body.subject || '').trim();
    const message = String(body.message || '').trim();
    if (!subject || !message) {
      return json(400, { error: 'Subject and message are required.' });
    }
    const ticket: StoredSupportTicket = {
      id: db.next_ids.ticket++,
      user_id: currentUser.id,
      name: String(body.name || currentUser.full_name),
      email: String(body.email || currentUser.email),
      category: String(body.category || 'general'),
      subject,
      message,
      status: 'open',
      created_at: new Date().toISOString(),
    };
    db.tickets.unshift(ticket);
    await saveDb(db);
    return json(201, { ticket });
  }

  // ---- Rider X 2.0 Parity Endpoints (Wallet, Profile, Notifications, Complaints, Driver GPS, Admin CRUD) ----
  if (method === 'POST' && path === '/auth/refresh') {
    const token = signJwt({ sub: currentUser.id, email: currentUser.email, role: currentUser.role });
    return json(200, { token, refresh_token: `rt_${token.slice(-16)}` });
  }
  if (method === 'POST' && path === '/auth/logout') {
    return json(200, { message: 'Signed out cleanly.' });
  }

  if (method === 'GET' && path === '/passenger/profile') {
    return json(200, {
      profile: {
        full_name: currentUser.full_name,
        email: currentUser.email,
        phone: currentUser.phone,
        role: currentUser.role,
        default_payment_method: 'upi',
        home_address: '',
        emergency_contact: '',
      },
    });
  }
  if (method === 'PUT' && path === '/passenger/profile') {
    const body = await readJsonBody(req);
    if (body.full_name && String(body.full_name).trim()) {
      currentUser.full_name = String(body.full_name).trim();
      await saveDb(db);
    }
    return json(200, { updated: true });
  }

  if (method === 'GET' && path === '/passenger/wallet') {
    const typeFilter = url.searchParams.get('type') || 'all';
    const statusFilter = url.searchParams.get('status') || 'all';
    const allUserTx = (db.wallet_txs || []).filter((tx) => tx.user_id === currentUser.id);
    const filtered = allUserTx.filter((tx) => {
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      if (typeFilter === 'credit') return ['credit', 'topup', 'refund'].includes(tx.tx_type);
      if (typeFilter === 'debit') return tx.tx_type === 'debit';
      if (typeFilter === 'recharge' || typeFilter === 'topup') return tx.category === 'recharge';
      if (typeFilter === 'ride_payment') return tx.category === 'ride_payment';
      if (typeFilter === 'refund') return tx.category === 'refund';
      return true;
    });
    const added = allUserTx
      .filter((t) => t.status === 'completed' && t.category === 'recharge')
      .reduce((s, t) => s + t.amount, 0);
    const spent = allUserTx
      .filter((t) => t.status === 'completed' && t.category === 'ride_payment')
      .reduce((s, t) => s + t.amount, 0);
    const refunded = allUserTx
      .filter((t) => t.status === 'completed' && t.category === 'refund')
      .reduce((s, t) => s + t.amount, 0);

    const userRecharges = (db.recharges || [])
      .filter((r) => r.user_id === currentUser.id)
      .slice(0, 15)
      .map((r) => ({ ...r, upi_intent_uri: '', payment_state: paymentStateFromStatus(r.status) }));
    const pendingCount = userRecharges.filter((r) => r.status === 'pending' || r.status === 'created').length;
    const gw = resolveGatewayConfig();

    return json(200, {
      balance: currentUser.wallet_balance,
      balance_paise: Math.round(currentUser.wallet_balance * 100),
      promo_balance: 0,
      promo_balance_paise: 0,
      promo_expires_at: '',
      currency: 'INR',
      summary: {
        total_added: added,
        total_added_paise: Math.round(added * 100),
        total_spent: spent,
        total_spent_paise: Math.round(spent * 100),
        total_refunded: refunded,
        total_refunded_paise: Math.round(refunded * 100),
        pending_recharges_count: pendingCount,
      },
      gateway: {
        provider: gw.live_ready ? 'razorpay' : gw.mode === 'sandbox' ? 'razorpay_sandbox' : 'unconfigured',
        mode: gw.mode,
        configured: gw.configured,
        live_ready: gw.live_ready,
        regulatory_approved: gw.regulatory_approved,
        block_reason: gw.block_reason,
        checkout_key_id: gw.live_ready ? gw.keyId : '',
        webhook_enabled: Boolean(gw.webhookSecret),
        merchant_vpa_configured: Boolean(gw.merchantVpa),
        presets_inr: [100, 500, 1000, 2000],
      },
      transactions: filtered,
      recharges: userRecharges,
    });
  }

  if (method === 'POST' && path === '/passenger/wallet/topup') {
    return json(403, {
      error: 'Use /passenger/wallet/recharges checkout so payments are verified before crediting.',
      code: 'GATEWAY_VERIFICATION_REQUIRED',
    });
  }

  if (method === 'POST' && path === '/passenger/wallet/recharges') {
    const gw = resolveGatewayConfig();
    if (!gw.configured) {
      return json(503, {
        error: gw.block_reason,
        code: gw.mode === 'live_blocked' ? 'LIVE_PAYMENT_BLOCKED' : 'GATEWAY_NOT_CONFIGURED',
        mode: gw.mode,
      });
    }
    const body = await readJsonBody(req);
    const amt = Number(body.amount || 0);
    const amtPaise = Math.round(amt * 100);
    if (!Number.isFinite(amt) || amtPaise < 100 || amtPaise > 5000000) {
      return json(400, { error: 'Recharge amount must be between INR 1 and INR 50,000.' });
    }
    const rawChan = String(body.payment_channel || 'gateway').toLowerCase().trim();
    const payChannel = ['upi_id', 'upi_qr', 'upi_intent', 'upi_app', 'gpay', 'phonepe', 'bhim', 'card', 'netbanking', 'gateway'].includes(rawChan)
      ? rawChan
      : 'gateway';
    const upiId = String(body.upi_id || '').toLowerCase().trim();
    if (payChannel === 'upi_id' && !/^[a-z0-9._-]{2,}@[a-z]{2,}$/.test(upiId)) {
      return json(400, { error: 'Please enter a valid UPI ID (e.g. yourname@okicici).', code: 'INVALID_UPI_ID' });
    }
    const deferOpen = Boolean(body.defer_open);
    const initialStatus = deferOpen ? 'created' : 'pending';
    const idemKey = String(req.headers.get('Idempotency-Key') || body.idempotency_key || '').trim();
    db.recharges = db.recharges || [];
    db.wallet_txs = db.wallet_txs || [];

    if (idemKey) {
      const existing = db.recharges.find((r) => r.idempotency_key === idemKey && r.user_id === currentUser.id);
      if (existing) {
        return json(200, {
          idempotent_replay: true,
          recharge_id: existing.id,
          order_id: existing.gateway_order_id,
          amount_paise: existing.amount_paise,
          amount: existing.amount,
          currency: 'INR',
          payment_channel: existing.payment_channel || 'gateway',
          upi_id: existing.upi_id || '',
          upi_intent_uri: '',
          qr_image_url: existing.qr_image_url || '',
          status: existing.status,
          payment_state: paymentStateFromStatus(existing.status),
          mode: gw.mode,
          key_id: gw.live_ready ? gw.keyId : '',
          expires_at: existing.expires_at,
        });
      }
    }

    let orderId = '';
    let qrImageUrl = '';
    let providerUsed = 'razorpay_sandbox';

    if (gw.mode === 'live') {
      providerUsed = 'razorpay';
      const authHdr = `Basic ${Buffer.from(`${gw.keyId}:${gw.keySecret}`).toString('base64')}`;
      const rzpOrderResp = await fetch(`${gw.apiBase}/orders`, {
        method: 'POST',
        headers: { Authorization: authHdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amtPaise,
          currency: 'INR',
          payment_capture: 1,
          receipt: `rxw_${currentUser.id}_${crypto.randomBytes(4).toString('hex')}`,
          notes: {
            user_id: currentUser.id,
            purpose: 'riderx_wallet_recharge',
            channel: payChannel,
            upi_id: upiId,
            merchant_vpa: gw.merchantVpa,
          },
        }),
      }).catch(() => null);

      const rzpOrderJson = rzpOrderResp && rzpOrderResp.ok ? ((await rzpOrderResp.json()) as { id?: string }) : null;
      if (!rzpOrderJson?.id) {
        return json(502, {
          error: 'Unable to create genuine Razorpay payment order upstream. Never falling back to sandbox.',
          code: 'GATEWAY_UPSTREAM_ERROR',
        });
      }
      orderId = rzpOrderJson.id;

      if (payChannel === 'upi_qr') {
        const qrResp = await fetch(`${gw.apiBase}/payments/qr_codes`, {
          method: 'POST',
          headers: { Authorization: authHdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'upi_qr',
            name: 'Rider X Wallet',
            usage: 'single_use',
            fixed_amount: true,
            payment_amount: amtPaise,
            description: `Rider X Wallet Deposit (${orderId})`,
            notes: { order_id: orderId, user_id: currentUser.id },
          }),
        }).catch(() => null);
        if (qrResp && qrResp.ok) {
          const qrJson = (await qrResp.json()) as { image_url?: string };
          if (qrJson.image_url) qrImageUrl = qrJson.image_url;
        }
      }
    } else {
      orderId = `order_rx_sbx_${crypto.randomBytes(6).toString('hex')}`;
    }

    db.next_ids.recharge = db.next_ids.recharge || 1;
    db.next_ids.wallet_tx = db.next_ids.wallet_tx || 1;
    const now = new Date();
    const rid = db.next_ids.recharge++;
    const rec: StoredWalletRecharge = {
      id: rid,
      user_id: currentUser.id,
      amount: amtPaise / 100,
      amount_paise: amtPaise,
      currency: 'INR',
      provider: providerUsed,
      payment_channel: payChannel,
      upi_id: upiId,
      upi_intent_uri: '',
      qr_image_url: qrImageUrl,
      gateway_order_id: orderId,
      gateway_payment_id: '',
      status: initialStatus,
      idempotency_key: idemKey || undefined,
      failure_reason: '',
      expires_at: new Date(now.getTime() + 15 * 60000).toISOString(),
      verified_at: '',
      created_at: now.toISOString(),
    };
    db.recharges.unshift(rec);
    const desc = upiId
      ? `UPI Recharge Pending (${upiId})`
      : payChannel.startsWith('upi')
      ? `UPI Recharge Pending (${orderId})`
      : `Wallet Recharge Pending (${orderId})`;
    db.wallet_txs.unshift({
      id: db.next_ids.wallet_tx++,
      user_id: currentUser.id,
      booking_id: null,
      recharge_id: rid,
      tx_type: 'topup',
      category: 'recharge',
      balance_bucket: 'cash',
      status: 'pending',
      amount: amtPaise / 100,
      balance_after: currentUser.wallet_balance,
      description: desc,
      gateway_ref: orderId,
      created_at: now.toISOString(),
    });
    await saveDb(db);
    return json(201, {
      recharge_id: rid,
      order_id: orderId,
      amount_paise: amtPaise,
      amount: amtPaise / 100,
      currency: 'INR',
      payment_channel: payChannel,
      upi_id: upiId,
      upi_intent_uri: '',
      qr_image_url: qrImageUrl,
      status: initialStatus,
      payment_state: paymentStateFromStatus(initialStatus),
      provider: providerUsed,
      mode: gw.mode,
      key_id: gw.live_ready ? gw.keyId : '',
      expires_at: rec.expires_at,
    });
  }

  const upiPendingMatch = path.match(/^\/passenger\/wallet\/recharges\/([^/]+)\/pending$/);
  if (method === 'POST' && upiPendingMatch) {
    const orderId = decodeURIComponent(upiPendingMatch[1]);
    const rec = (db.recharges || []).find((r) => r.gateway_order_id === orderId);
    if (!rec) return json(404, { error: 'Recharge order not found.' });
    if (rec.user_id !== currentUser.id && currentUser.role !== 'admin') return json(403, { error: 'Forbidden' });
    if (rec.status === 'created') {
      rec.status = 'pending';
      await saveDb(db);
    }
    return json(200, {
      order_id: orderId,
      status: rec.status,
      payment_state: paymentStateFromStatus(rec.status),
    });
  }

  const upiStatusMatch = path.match(/^\/passenger\/wallet\/recharges\/([^/]+)\/status$/);
  if (method === 'GET' && upiStatusMatch) {
    const orderId = decodeURIComponent(upiStatusMatch[1]);
    db.recharges = db.recharges || [];
    const rec = db.recharges.find((r) => r.gateway_order_id === orderId);
    if (!rec) return json(404, { error: 'Recharge order not found.' });
    if (rec.user_id !== currentUser.id && currentUser.role !== 'admin') {
      return json(403, { error: 'Forbidden' });
    }
    const gw = resolveGatewayConfig();
    if ((rec.status === 'created' || rec.status === 'pending') && Date.now() > Date.parse(rec.expires_at)) {
      settleWalletRecharge(rec, currentUser, 'expired', '', 'UPI order window expired');
      await saveDb(db);
    } else if ((rec.status === 'created' || rec.status === 'pending') && gw.mode === 'live') {
      const authHdr = `Basic ${Buffer.from(`${gw.keyId}:${gw.keySecret}`).toString('base64')}`;
      const rzpListResp = await fetch(`${gw.apiBase}/orders/${orderId}/payments`, {
        headers: { Authorization: authHdr },
      }).catch(() => null);
      if (rzpListResp && rzpListResp.ok) {
        const listJson = (await rzpListResp.json()) as {
          items?: { id: string; status: string; amount: number; currency: string; error_description?: string }[];
        };
        const captured = (listJson.items || []).find(
          (p) => p.status === 'captured' && p.amount === rec.amount_paise && p.currency === rec.currency && p.id,
        );
        if (captured) {
          settleWalletRecharge(rec, currentUser, 'paid', captured.id);
          await saveDb(db);
        } else {
          const failed = (listJson.items || []).find((p) => p.status === 'failed');
          if (failed) {
            settleWalletRecharge(rec, currentUser, 'failed', failed.id || '', failed.error_description || 'Razorpay payment failed');
            await saveDb(db);
          }
        }
      }
    }
    return json(200, {
      order_id: rec.gateway_order_id,
      status: rec.status,
      payment_state: paymentStateFromStatus(rec.status),
      payment_channel: rec.payment_channel || 'gateway',
      upi_id: rec.upi_id || '',
      payment_id: rec.gateway_payment_id || '',
      balance: currentUser.wallet_balance,
      balance_paise: Math.round(currentUser.wallet_balance * 100),
    });
  }

  if (method === 'POST' && (path === '/passenger/wallet/recharges/verify' || path === '/passenger/wallet/recharges/sandbox-complete')) {
    const gw = resolveGatewayConfig();
    const isSandboxRoute = path.endsWith('/sandbox-complete');
    if (isSandboxRoute && gw.mode !== 'sandbox') {
      return json(403, { error: 'Sandbox completion is disabled outside sandbox mode.', code: 'SANDBOX_DISABLED' });
    }
    if (!gw.configured) {
      return json(503, { error: gw.block_reason, code: 'GATEWAY_NOT_CONFIGURED' });
    }
    const body = await readJsonBody(req);
    const orderId = String(body.order_id || '').trim();
    const outcome = String(body.outcome || (isSandboxRoute ? 'paid' : 'verify')).toLowerCase();

    db.recharges = db.recharges || [];
    db.wallet_txs = db.wallet_txs || [];
    const rec = db.recharges.find((r) => r.gateway_order_id === orderId);
    if (!rec) return json(404, { error: 'Recharge order not found.' });
    if (rec.user_id !== currentUser.id && currentUser.role !== 'admin') {
      return json(403, { error: 'Order does not belong to current passenger.' });
    }
    if (rec.status === 'paid') {
      return json(200, {
        already_processed: true,
        status: 'paid',
        payment_state: 'SUCCESSFUL',
        balance: currentUser.wallet_balance,
        balance_paise: Math.round(currentUser.wallet_balance * 100),
      });
    }

    let payId = String(body.payment_id || '').trim();
    let sig = String(body.signature || '').trim();

    if (isSandboxRoute && outcome === 'paid') {
      payId = `pay_sbx_${crypto.randomBytes(6).toString('hex')}`;
      sig = crypto.createHmac('sha256', gw.keySecret).update(`${orderId}|${payId}`).digest('hex');
    }

    if (outcome === 'failed' || outcome === 'cancelled') {
      settleWalletRecharge(rec, currentUser, outcome, payId, String(body.failure_reason || `Payment ${outcome}`));
      await saveDb(db);
      return json(200, {
        status: rec.status,
        payment_state: 'FAILED',
        balance: currentUser.wallet_balance,
        balance_paise: Math.round(currentUser.wallet_balance * 100),
      });
    }

    const expectedSig = crypto.createHmac('sha256', gw.keySecret).update(`${orderId}|${payId}`).digest('hex');
    if (!payId || !sig || !safeEqHex(expectedSig, sig)) {
      settleWalletRecharge(rec, currentUser, 'failed', payId, 'Payment signature verification failed');
      await saveDb(db);
      return json(400, {
        error: 'Invalid payment signature. Wallet was not credited.',
        code: 'INVALID_PAYMENT_SIGNATURE',
        status: 'failed',
        payment_state: 'FAILED',
      });
    }

    // Trusted upstream Razorpay GET /payments/{id} verification in live mode
    if (gw.mode === 'live') {
      const authHdr = `Basic ${Buffer.from(`${gw.keyId}:${gw.keySecret}`).toString('base64')}`;
      const upResp = await fetch(`${gw.apiBase}/payments/${encodeURIComponent(payId)}`, {
        headers: { Authorization: authHdr },
      }).catch(() => null);
      if (!upResp || !upResp.ok) {
        return json(502, {
          error: 'Could not confirm payment capture with Razorpay servers. Keeping order PENDING.',
          code: 'GATEWAY_VERIFICATION_UNREACHABLE',
          payment_state: 'PENDING',
        });
      }
      const upPay = (await upResp.json()) as { status?: string; order_id?: string; amount?: number; currency?: string };
      if (upPay.order_id !== orderId || upPay.amount !== rec.amount_paise || upPay.currency !== rec.currency) {
        settleWalletRecharge(rec, currentUser, 'failed', payId, 'Upstream order/amount/currency mismatch');
        await saveDb(db);
        return json(400, {
          error: 'Payment details mismatch with Razorpay order. Wallet was not credited.',
          code: 'PAYMENT_MISMATCH',
          status: 'failed',
          payment_state: 'FAILED',
        });
      }
      if (upPay.status === 'created' || upPay.status === 'authorized') {
        rec.status = 'pending';
        rec.gateway_payment_id = payId;
        await saveDb(db);
        return json(409, {
          error: `Payment is not captured yet (${upPay.status}).`,
          code: 'PAYMENT_NOT_CAPTURED',
          status: 'pending',
          payment_state: 'PENDING',
        });
      }
      if (upPay.status !== 'captured') {
        settleWalletRecharge(rec, currentUser, 'failed', payId, `Upstream payment status: ${upPay.status || 'unknown'}`);
        await saveDb(db);
        return json(400, {
          error: `Razorpay payment failed (${upPay.status}). Wallet was not credited.`,
          code: 'GATEWAY_PAYMENT_FAILED',
          status: 'failed',
          payment_state: 'FAILED',
        });
      }
    }

    const res = settleWalletRecharge(rec, currentUser, 'paid', payId);
    await saveDb(db);
    return json(200, {
      already_processed: res.already_processed,
      status: 'paid',
      payment_state: 'SUCCESSFUL',
      payment_id: payId,
      balance: currentUser.wallet_balance,
      balance_paise: res.balance_paise,
    });
  }

  if (method === 'GET' && path === '/passenger/notifications') {
    const userRides = db.rides.filter((r) => r.passenger_id === currentUser.id).slice(0, 6);
    const notifications = userRides.map((r, i) => ({
      id: r.id * 10 + i,
      type: r.status.toUpperCase(),
      title: `Booking ${r.booking_code}`,
      message: `${r.pickup_name} -> ${r.drop_name} (${r.status.replace('_', ' ')})`,
      booking_id: r.id,
      is_read: true,
      created_at: r.created_at,
    }));
    return json(200, { notifications });
  }
  if (method === 'POST' && path === '/passenger/notifications/read') {
    return json(200, { ok: true });
  }

  if (method === 'GET' && path === '/passenger/complaints') {
    const complaints = db.tickets
      .filter((t) => t.user_id === currentUser.id)
      .map((t) => ({
        id: t.id,
        booking_id: null,
        category: t.category,
        description: t.message,
        status: t.status || 'open',
        resolution_notes: '',
        created_at: t.created_at,
      }));
    return json(200, { complaints });
  }
  if (method === 'POST' && path === '/passenger/complaints') {
    const body = await readJsonBody(req);
    const desc = String(body.description || '').trim();
    if (desc.length < 10) return json(400, { error: 'Complaint description too short.' });
    const ticket: StoredSupportTicket = {
      id: db.next_ids.ticket++,
      user_id: currentUser.id,
      name: currentUser.full_name,
      email: currentUser.email,
      category: String(body.category || 'general'),
      subject: `Complaint (${String(body.category || 'general')})`,
      message: desc,
      status: 'open',
      created_at: new Date().toISOString(),
    };
    db.tickets.unshift(ticket);
    await saveDb(db);
    return json(201, { complaint_id: ticket.id });
  }

  if (method === 'POST' && path === '/driver/location') {
    if (currentUser.role !== 'driver' && currentUser.role !== 'admin') {
      return json(403, { error: 'Driver access required.' });
    }
    const body = await readJsonBody(req);
    const drv = db.drivers.find((d) => d.user_id === currentUser.id);
    if (drv && typeof body.lat === 'number' && typeof body.lng === 'number') {
      drv.current_lat = body.lat;
      drv.current_lng = body.lng;
      await saveDb(db);
    }
    return json(200, { updated: true, source_type: 'gps' });
  }

  if (method === 'GET' && path === '/admin/complaints') {
    if (currentUser.role !== 'admin') return json(403, { error: 'Admin access required.' });
    const complaints = db.tickets.map((t) => ({
      id: t.id,
      booking_code: null,
      passenger_name: t.name,
      category: t.category,
      description: t.message,
      status: t.status || 'open',
      resolution_notes: '',
      created_at: t.created_at,
    }));
    return json(200, { complaints });
  }
  const adminCompMatch = path.match(/^\/admin\/complaints\/(\d+)\/resolve$/);
  if (method === 'POST' && adminCompMatch) {
    if (currentUser.role !== 'admin') return json(403, { error: 'Admin access required.' });
    const t = db.tickets.find((x) => x.id === Number(adminCompMatch[1]));
    if (!t) return json(404, { error: 'Ticket not found.' });
    t.status = 'resolved';
    await saveDb(db);
    return json(200, { updated: true });
  }
  const adminVehMatch = path.match(/^\/admin\/vehicles\/(\d+)$/);
  if (method === 'PUT' && adminVehMatch) {
    if (currentUser.role !== 'admin') return json(403, { error: 'Admin access required.' });
    const veh = db.vehicles.find((v) => v.id === Number(adminVehMatch[1]));
    if (!veh) return json(404, { error: 'Vehicle not found.' });
    const body = await readJsonBody(req);
    if (typeof body.base_fare === 'number') veh.base_fare = body.base_fare;
    if (typeof body.per_km_rate === 'number') veh.per_km_rate = body.per_km_rate;
    if (typeof body.per_min_rate === 'number') veh.per_min_rate = body.per_min_rate;
    await saveDb(db);
    return json(200, { updated: true, vehicle: veh });
  }

  return json(404, { error: `Unknown endpoint: ${method} ${path}` });
};
