import React from 'react';
import { getVehicleMedia } from '../lib/vehicleMedia';

interface VehicleVisualProps {
  slug?: string;
  name: string;
  heightClass?: string;
  compact?: boolean;
}

export const VehicleVisual: React.FC<VehicleVisualProps> = ({
  slug,
  name,
  heightClass = 'h-36',
  compact = false,
}) => {
  const media = getVehicleMedia(slug);

  return (
    <div
      className={`relative w-full ${heightClass} overflow-hidden rounded-md border bg-white ${media.frameClass} flex items-center justify-center`}
    >
      <img
        src={media.image}
        alt={name}
        loading="lazy"
        className="h-full w-full object-contain p-2"
      />
      {!compact && (
        <span
          className={`absolute top-2 right-2 rounded px-2 py-0.5 text-[10px] font-semibold ${media.badgeClass}`}
        >
          {media.accentLabel}
        </span>
      )}
    </div>
  );
};
