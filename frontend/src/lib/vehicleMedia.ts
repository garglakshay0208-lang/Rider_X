export interface VehicleVisualStyle {
  image: string;
  frameClass: string;
  badgeClass: string;
  accentLabel: string;
}

const VEHICLE_MEDIA_MAP: Record<string, VehicleVisualStyle> = {
  bike: {
    image: '/vehicles/bike.jpg',
    frameClass: 'from-cyan-50 via-white to-sky-100 border-cyan-200',
    badgeClass: 'bg-cyan-600 text-white',
    accentLabel: 'Pearl & Cyan',
  },
  rickshaw: {
    image: '/vehicles/rickshaw.jpg',
    frameClass: 'from-emerald-50 via-white to-lime-100 border-emerald-200',
    badgeClass: 'bg-emerald-600 text-white',
    accentLabel: 'Mint & Yellow',
  },
  'e-rickshaw': {
    image: '/vehicles/e-rickshaw.jpg',
    frameClass: 'from-sky-50 via-white to-blue-100 border-sky-200',
    badgeClass: 'bg-sky-600 text-white',
    accentLabel: 'Sky Blue EV',
  },
  auto: {
    image: '/vehicles/auto.jpg',
    frameClass: 'from-amber-50 via-white to-emerald-100 border-amber-200',
    badgeClass: 'bg-amber-500 text-slate-900',
    accentLabel: 'Green & Gold',
  },
  'car-4': {
    image: '/vehicles/car-4.jpg',
    frameClass: 'from-slate-50 via-white to-sky-100 border-slate-200',
    badgeClass: 'bg-indigo-600 text-white',
    accentLabel: 'Pearl White',
  },
  'car-5': {
    image: '/vehicles/car-5.jpg',
    frameClass: 'from-stone-50 via-white to-amber-50 border-stone-200',
    badgeClass: 'bg-teal-600 text-white',
    accentLabel: 'Champagne Silver',
  },
  'car-6': {
    image: '/vehicles/car-6.jpg',
    frameClass: 'from-blue-50 via-white to-indigo-100 border-blue-200',
    badgeClass: 'bg-blue-600 text-white',
    accentLabel: 'Sapphire Blue',
  },
  'car-7': {
    image: '/vehicles/car-7.jpg',
    frameClass: 'from-amber-50 via-white to-orange-100 border-amber-200',
    badgeClass: 'bg-amber-600 text-white',
    accentLabel: 'Champagne Gold',
  },
  'car-8': {
    image: '/vehicles/car-8.jpg',
    frameClass: 'from-teal-50 via-white to-cyan-100 border-teal-200',
    badgeClass: 'bg-teal-600 text-white',
    accentLabel: 'Arctic & Teal',
  },
};

export function getVehicleMedia(slug?: string): VehicleVisualStyle {
  if (slug && VEHICLE_MEDIA_MAP[slug]) {
    return VEHICLE_MEDIA_MAP[slug];
  }
  return VEHICLE_MEDIA_MAP['car-4'];
}
