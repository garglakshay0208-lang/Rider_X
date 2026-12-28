export type UserRole = 'passenger' | 'driver' | 'admin';
export type AdminSubRole = 'SUPER_ADMIN' | 'OPERATIONS_ADMIN' | 'SUPPORT_ADMIN' | 'FINANCE_ADMIN';

export interface AdminProfileSummary {
  admin_role: AdminSubRole;
  is_suspended: boolean;
  mfa_enforced: boolean;
  mfa_enrolled: boolean;
  permissions: string[];
}

export interface DriverSummary {
  id: number;
  vehicle_model: string;
  vehicle_number: string;
  vehicle_category_name: string;
  vehicle_slug: string;
  verification_status: 'pending' | 'verified' | 'rejected';
  is_available: boolean;
  rating_avg: number;
  total_trips: number;
  total_earnings: number;
}

export interface User {
  id: number;
  full_name: string;
  email: string;
  phone: string;
  role: UserRole;
  avatar_color: string;
  wallet_balance: number;
  driver?: DriverSummary;
  admin?: AdminProfileSummary;
}

export interface VehicleCategory {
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

export interface SavedLocation {
  id: number;
  name: string;
  area: string;
  city: string;
  lat: number;
  lng: number;
  category: string;
}

export interface RoadSegment {
  name: string;
  distance_km: number;
  speed_kmph: number;
  duration_min: number;
}

export interface RouteOption {
  id: string;
  name: string;
  route_type: string;
  distance_km: number;
  estimated_duration_min: number;
  historical_duration_min?: number;
  estimated_fare: number;
  fare_breakdown?: {
    base_fare: number;
    distance_cost: number;
    time_cost: number;
    congestion_surcharge: number;
  };
  road_segments?: RoadSegment[];
  traffic_level: 'Smooth' | 'Moderate' | 'Heavy';
  congestion_index?: number;
  delay_risk_pct: number;
  ai_score: number;
  ai_confidence: number;
  avg_speed_kmph?: number;
  is_shortest_distance: boolean;
  is_ai_recommended: boolean;
  color: string;
  highlights?: string[];
  polyline: [number, number][];
  ai_explanation: string;
}

export interface RouteAnalysisResponse {
  vehicle: {
    id: number;
    slug: string;
    name: string;
    seating_capacity: number;
    base_fare: number;
    per_km_rate: number;
    per_min_rate: number;
  };
  route_analysis: {
    corridor: string;
    departure_hour?: number;
    is_peak_hour: boolean;
    direct_distance_km: number;
    routing_provider?: string;
    is_experimental_ml_benchmark?: boolean;
    ai_summary: string;
    shortest_vs_ai?: {
      shortest_route_name: string;
      shortest_km: number;
      shortest_min: number;
      ai_route_name: string;
      ai_km: number;
      ai_min: number;
      time_saved_min: number;
    };
    model_info?: {
      model_family: string;
      dataset_source?: string;
      train_test_split?: string;
      duration_r2: number;
      duration_mae_min: number;
      duration_rmse_min?: number;
      suitability_r2: number;
    };
    routes: RouteOption[];
  };
  ranked_drivers: RankedDriver[];
}

export interface RankedDriver {
  id: number;
  name: string;
  phone: string;
  vehicle_model: string;
  vehicle_number: string;
  vehicle_color: string;
  current_lat: number;
  current_lng: number;
  rating_avg: number;
  total_trips: number;
  vehicle_slug: string;
  vehicle_category_name: string;
  distance_to_pickup_km?: number;
  pickup_eta_min?: number;
  ai_match_score?: number;
}

export interface Ride {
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
  status:
    | 'REQUESTED'
    | 'DRIVER_ASSIGNED'
    | 'ACCEPTED'
    | 'OTP_VERIFIED'
    | 'RIDE_STARTED'
    | 'RIDE_COMPLETED'
    | 'PAYMENT_COMPLETED'
    | 'CANCELLED'
    | 'REJECTED'
    | 'EXPIRED'
    | 'upcoming'
    | 'requested'
    | 'accepted'
    | 'arriving'
    | 'in_progress'
    | 'completed'
    | 'cancelled';
  scheduled_at: string | null;
  otp_code: string;
  otp_verified: boolean;
  otp_expires_at?: string;
  otp_attempts_left?: number;
  live_progress_pct: number;
  current_lat: number;
  current_lng: number;
  cancel_reason: string;
  payment_timing: 'pre_ride' | 'post_ride';
  payment_status: 'pending' | 'paid' | 'refunded' | 'waived';
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  vehicle_name: string;
  vehicle_slug: string;
  seating_capacity: number;
  passenger_name: string;
  driver_name: string | null;
  driver_phone: string | null;
  driver_rating: number | null;
  vehicle_model: string | null;
  vehicle_number: string | null;
  payment_method: string | null;
  transaction_ref: string | null;
  paid_at: string | null;
  rating_stars: number | null;
  rating_comment: string | null;
}

export interface ExpenseAnalytics {
  summary: {
    completed_rides: number;
    cancelled_rides: number;
    upcoming_rides: number;
    total_spent: number;
    total_km: number;
    avg_fare: number;
  };
  monthly: {
    month_key: string;
    month_label: string;
    trips: number;
    spent: number;
    km: number;
  }[];
  by_route: {
    corridor: string;
    route_name: string;
    trips: number;
    spent: number;
    avg_km: number;
    avg_min: number;
  }[];
  by_vehicle: {
    vehicle_name: string;
    trips: number;
    spent: number;
  }[];
  ai_insights: {
    total_analyzed_rides?: number;
    ai_routed_share_pct?: number;
    estimated_minutes_saved?: number;
    estimated_fare_saved?: number;
    peak_congestion_window?: string;
    optimal_departure_tip?: string;
    model_accuracy?: {
      model_family: string;
      duration_r2: number;
      suitability_r2: number;
    };
  };
}

export interface WalletTransaction {
  id: number;
  passenger_id?: number | null;
  user_id?: number;
  tx_type: 'credit' | 'debit' | 'refund' | 'topup';
  category?: 'credit' | 'debit' | 'deposit' | 'recharge' | 'ride_payment' | 'refund' | 'promo_credit' | 'promo_expiry' | 'withdrawal' | 'admin_adjustment';
  balance_bucket?: 'cash' | 'promo';
  payment_method?: string;
  status?: 'pending' | 'completed' | 'failed' | 'cancelled';
  amount: number;
  amount_paise?: number;
  balance_after: number;
  balance_after_paise?: number;
  description: string;
  booking_id: number | null;
  booking_code?: string;
  payment_id?: number | null;
  recharge_id?: number | null;
  refund_id?: number | null;
  gateway_ref?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface MonthlyExpenseReport {
  period: { year: number; month: number; label: string; timezone: string };
  summary: {
    gross_ride_payments_inr: number;
    refunds_received_inr: number;
    net_expenditure_inr: number;
    completed_rides: number;
    average_per_ride_inr: number;
  };
  comparison: {
    year: number;
    month: number;
    label: string;
    net_expenditure_inr: number;
    delta_inr: number;
    delta_pct: number;
  };
  weekly_breakdown: { week: number; label: string; rides: number; spent_inr: number }[];
  daily_history: { date: string; rides: number; spent_inr: number }[];
  payment_method_breakdown: { method: string; rides: number; total_inr: number; share_pct: number }[];
  monthly_trends: {
    year: number;
    month: number;
    label: string;
    rides: number;
    gross_inr: number;
    refunds_inr: number;
    net_inr: number;
  }[];
  transactions: {
    payment_id: number;
    booking_id: number;
    booking_code: string;
    corridor: string;
    method: string;
    status: string;
    amount_inr: number;
    refund_inr: number;
    transaction_ref: string;
    settled_at: string;
  }[];
}

export interface YearlyExpenseReport {
  year: number;
  timezone: string;
  summary: {
    gross_ride_payments_inr: number;
    refunds_received_inr: number;
    net_expenditure_inr: number;
    completed_rides: number;
    average_per_ride_inr: number;
  };
  months: {
    month: number;
    label: string;
    rides: number;
    gross_inr: number;
    refunds_inr: number;
    net_inr: number;
  }[];
}

export interface PromoCampaign {
  id: number;
  code: string;
  title: string;
  reward_type: string;
  amount_inr: number;
  valid_days: number;
  eligibility_note: string;
  redeemed: boolean;
  expires_at: string;
}

export interface WalletRechargeOrder {
  id: number;
  gateway_order_id: string;
  gateway_payment_id: string;
  amount: number;
  amount_paise: number;
  currency: string;
  provider: string;
  payment_channel?: string;
  upi_id?: string;
  upi_intent_uri?: string;
  status: 'created' | 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled';
  failure_reason: string;
  expires_at: string;
  verified_at: string;
  created_at: string;
}

export interface WalletDashboardData {
  balance: number;
  balance_paise?: number;
  promo_balance?: number;
  promo_balance_paise?: number;
  promo_expires_at?: string;
  promo_rule?: string;
  currency: string;
  summary?: {
    total_added: number;
    total_added_paise: number;
    total_spent: number;
    total_spent_paise: number;
    total_refunded: number;
    total_refunded_paise: number;
    pending_recharges_count: number;
  };
  monthly_spend?: {
    gross_ride_payments_inr: number;
    refunds_received_inr: number;
    net_expenditure_inr: number;
    completed_rides: number;
    average_per_ride_inr: number;
  };
  monthly_period?: { year: number; month: number; label: string; timezone: string };
  pagination?: { page: number; limit: number; total: number; total_pages: number };
  gateway?: {
    provider: string;
    mode: 'disabled' | 'sandbox' | 'live';
    configured: boolean;
    checkout_key_id: string;
    webhook_enabled: boolean;
    withdrawals_enabled?: boolean;
    presets_inr: number[];
  };
  transactions: WalletTransaction[];
  recharges?: WalletRechargeOrder[];
}

export interface AppNotification {
  id: number;
  type: string;
  title: string;
  message: string;
  booking_id: number | null;
  is_read: boolean;
  created_at: string;
}

export interface ComplaintItem {
  id: number;
  booking_id: number | null;
  booking_code?: string | null;
  passenger_name?: string;
  category: string;
  description: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  resolution_notes: string;
  created_at: string;
}

export interface PassengerProfile {
  full_name: string;
  email: string;
  phone: string;
  role: UserRole;
  default_payment_method: 'upi' | 'cash' | 'wallet';
  home_address: string;
  emergency_contact: string;
}
