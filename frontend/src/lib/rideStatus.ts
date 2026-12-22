import { Ride } from '../types';
import { formatINR } from '../api';

export function normalizeRideStatus(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'UPCOMING' || s === 'REQUESTED') return 'REQUESTED';
  if (s === 'DRIVER_ASSIGNED') return 'DRIVER_ASSIGNED';
  if (s === 'ACCEPTED' || s === 'ARRIVING') return 'ACCEPTED';
  if (s === 'OTP_VERIFIED') return 'OTP_VERIFIED';
  if (s === 'IN_PROGRESS' || s === 'RIDE_STARTED') return 'RIDE_STARTED';
  if (s === 'COMPLETED' || s === 'RIDE_COMPLETED') return 'RIDE_COMPLETED';
  if (s === 'PAYMENT_COMPLETED') return 'PAYMENT_COMPLETED';
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'REJECTED') return 'REJECTED';
  if (s === 'EXPIRED') return 'EXPIRED';
  return s || 'REQUESTED';
}

export function isRideCompleted(status: string): boolean {
  const n = normalizeRideStatus(status);
  return n === 'RIDE_COMPLETED' || n === 'PAYMENT_COMPLETED';
}

export function isRideCancelled(status: string): boolean {
  const n = normalizeRideStatus(status);
  return n === 'CANCELLED' || n === 'REJECTED' || n === 'EXPIRED';
}

export function isRideInProgress(status: string): boolean {
  const n = normalizeRideStatus(status);
  return n === 'OTP_VERIFIED' || n === 'RIDE_STARTED';
}

export function formatRideStatusLabel(status: string): string {
  switch (normalizeRideStatus(status)) {
    case 'REQUESTED':
      return 'Requested';
    case 'DRIVER_ASSIGNED':
      return 'Driver Assigned';
    case 'ACCEPTED':
      return 'Accepted';
    case 'OTP_VERIFIED':
      return 'OTP Verified';
    case 'RIDE_STARTED':
      return 'Ride Started';
    case 'RIDE_COMPLETED':
      return 'Ride Completed';
    case 'PAYMENT_COMPLETED':
      return 'Payment Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REJECTED':
      return 'Rejected';
    case 'EXPIRED':
      return 'Expired';
    default:
      return status;
  }
}

export function getRideStatusStyle(status: string): string {
  const n = normalizeRideStatus(status);
  if (n === 'RIDE_COMPLETED' || n === 'PAYMENT_COMPLETED') {
    return 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/30';
  }
  if (n === 'CANCELLED' || n === 'REJECTED' || n === 'EXPIRED') {
    return 'bg-rose-500/15 text-rose-700 border border-rose-500/30';
  }
  if (n === 'OTP_VERIFIED' || n === 'RIDE_STARTED') {
    return 'bg-sky-500/15 text-sky-700 border border-sky-500/30';
  }
  if (n === 'REQUESTED') {
    return 'bg-amber-500/15 text-amber-700 border border-amber-500/30';
  }
  return 'bg-indigo-500/15 text-indigo-700 border border-indigo-500/30';
}

export function getPaymentDisplay(r: Ride): { label: string; badgeClass: string } {
  if (isRideCancelled(r.status)) {
    if (r.payment_status === 'refunded') {
      return {
        label: 'Refunded (Cancelled)',
        badgeClass: 'bg-sky-500/15 text-sky-700 border border-sky-500/30',
      };
    }
    return {
      label: 'Waived (Cancelled)',
      badgeClass: 'bg-slate-200/80 text-slate-700 border border-slate-300',
    };
  }
  if (r.payment_status === 'paid') {
    return {
      label: `Paid via ${(r.payment_method || 'UPI').toUpperCase()}`,
      badgeClass: 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/30',
    };
  }
  return {
    label: `Pending (${r.payment_timing === 'pre_ride' ? 'Pre-Ride' : 'Post-Ride'})`,
    badgeClass: 'bg-amber-500/15 text-amber-700 border border-amber-500/30',
  };
}

export function getFareDisplay(r: Ride): { main: string; sub?: string } {
  if (isRideCancelled(r.status)) {
    return {
      main: r.payment_status === 'refunded' ? 'Refunded' : 'No Charge',
      sub: `Est. ${formatINR(r.estimated_fare)} cancelled`,
    };
  }
  return {
    main: formatINR(r.final_fare || r.estimated_fare),
  };
}
