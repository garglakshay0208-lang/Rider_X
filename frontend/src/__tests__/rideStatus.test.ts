import { describe, expect, it } from 'vitest';
import {
  formatRideStatusLabel,
  getFareDisplay,
  getPaymentDisplay,
  isRideCancelled,
  isRideCompleted,
  isRideInProgress,
  normalizeRideStatus,
} from '../lib/rideStatus';
import { Ride } from '../types';

function makeRide(overrides: Partial<Ride> = {}): Ride {
  return {
    id: 101,
    booking_code: 'RX-101',
    passenger_id: 1,
    driver_id: 2,
    vehicle_category_id: 5,
    pickup_name: 'Connaught Place',
    pickup_lat: 28.63,
    pickup_lng: 77.21,
    drop_name: 'Noida Sector 18',
    drop_lat: 28.57,
    drop_lng: 77.32,
    selected_route_name: 'Elevated Express Corridor',
    route_type: 'ai_recommended',
    route_polyline: [
      [28.63, 77.21],
      [28.57, 77.32],
    ],
    distance_km: 19.23,
    estimated_duration_min: 34,
    actual_duration_min: 0,
    traffic_level: 'Smooth',
    ai_confidence: 92,
    ai_reason: 'Low congestion corridor',
    estimated_fare: 430,
    final_fare: 430,
    status: 'DRIVER_ASSIGNED',
    scheduled_at: null,
    otp_code: '4829',
    otp_verified: false,
    live_progress_pct: 0,
    current_lat: 28.63,
    current_lng: 77.21,
    cancel_reason: '',
    payment_timing: 'post_ride',
    payment_status: 'pending',
    created_at: '2026-12-22T10:00:00Z',
    started_at: null,
    completed_at: null,
    vehicle_name: 'Executive Sedan',
    vehicle_slug: 'car-5',
    seating_capacity: 5,
    passenger_name: 'Aarav',
    driver_name: 'Suresh',
    driver_phone: '9811001006',
    driver_rating: 4.9,
    vehicle_model: 'Honda City',
    vehicle_number: 'DL-8C-ZX-7741',
    payment_method: 'upi',
    transaction_ref: null,
    paid_at: null,
    rating_stars: null,
    rating_comment: null,
    ...overrides,
  };
}

describe('rideStatus lifecycle helpers', () => {
  it('normalizes canonical and legacy ride states uniformly', () => {
    expect(normalizeRideStatus('completed')).toBe('RIDE_COMPLETED');
    expect(normalizeRideStatus('PAYMENT_COMPLETED')).toBe('PAYMENT_COMPLETED');
    expect(normalizeRideStatus('in_progress')).toBe('RIDE_STARTED');
    expect(normalizeRideStatus('cancelled')).toBe('CANCELLED');
    expect(isRideCompleted('completed')).toBe(true);
    expect(isRideCompleted('PAYMENT_COMPLETED')).toBe(true);
    expect(isRideCancelled('CANCELLED')).toBe(true);
    expect(isRideInProgress('RIDE_STARTED')).toBe(true);
    expect(formatRideStatusLabel('DRIVER_ASSIGNED')).toBe('Driver Assigned');
  });

  it('keeps cancelled rides free of pending payment charges', () => {
    const waived = getPaymentDisplay(makeRide({ status: 'CANCELLED', payment_status: 'waived' }));
    expect(waived.label).toBe('Waived (Cancelled)');

    const refunded = getPaymentDisplay(makeRide({ status: 'cancelled', payment_status: 'refunded' }));
    expect(refunded.label).toBe('Refunded (Cancelled)');

    const fareCancelled = getFareDisplay(makeRide({ status: 'CANCELLED', payment_status: 'waived', final_fare: 0 }));
    expect(fareCancelled.main).toBe('No Charge');
    expect(fareCancelled.sub).toContain('430');
  });
});
