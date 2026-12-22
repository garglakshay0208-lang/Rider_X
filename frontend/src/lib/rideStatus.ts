import { Ride } from '../types';
import { formatINR } from '../api';

export function getRideStatusStyle(status: string): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
    case 'cancelled':
      return 'bg-rose-500/20 text-rose-300 border border-rose-500/30';
    case 'upcoming':
      return 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
    case 'in_progress':
      return 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30';
    default:
      return 'bg-sky-500/20 text-sky-300 border border-sky-500/30';
  }
}

export function getPaymentDisplay(r: Ride): { label: string; badgeClass: string } {
  if (r.status === 'cancelled') {
    if (r.payment_status === 'refunded') {
      return {
        label: 'Refunded (Cancelled)',
        badgeClass: 'bg-sky-500/20 text-sky-300',
      };
    }
    return {
      label: 'Waived (Cancelled)',
      badgeClass: 'bg-slate-600/25 text-slate-300',
    };
  }
  if (r.payment_status === 'paid') {
    return {
      label: `Paid via ${(r.payment_method || 'UPI').toUpperCase()}`,
      badgeClass: 'bg-emerald-500/20 text-emerald-300',
    };
  }
  return {
    label: `Pending (${r.payment_timing === 'pre_ride' ? 'Pre-Ride' : 'Post-Ride'})`,
    badgeClass: 'bg-amber-500/20 text-amber-300',
  };
}

export function getFareDisplay(r: Ride): { main: string; sub?: string } {
  if (r.status === 'cancelled') {
    return {
      main: r.payment_status === 'refunded' ? 'Refunded' : 'No Charge',
      sub: `Est. ${formatINR(r.estimated_fare)} cancelled`,
    };
  }
  return {
    main: formatINR(r.final_fare || r.estimated_fare),
  };
}
