import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Loader2, MapPin, Navigation, Search } from 'lucide-react';
import { SavedLocation } from '../types';

export interface GeoPoint {
  name: string;
  lat: number;
  lng: number;
}

interface LocationInputProps {
  label: string;
  value: GeoPoint;
  onChange: (pt: GeoPoint) => void;
  presets?: SavedLocation[];
  accent?: 'cyan' | 'amber';
  onToggleMapPin?: () => void;
  isMapPinActive?: boolean;
  placeholder?: string;
}

interface NominatimItem {
  display_name: string;
  lat: string;
  lon: string;
}

export const LocationInput: React.FC<LocationInputProps> = ({
  label,
  value,
  onChange,
  presets = [],
  accent = 'cyan',
  onToggleMapPin,
  isMapPinActive = false,
  placeholder = 'Type any address, landmark, city, or lat,lng...',
}) => {
  const [query, setQuery] = useState(value.name);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [geoLoading, setGeoLoading] = useState(false);
  const [remoteResults, setRemoteResults] = useState<GeoPoint[]>([]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    setQuery(value.name);
  }, [value.name]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const searchPlaces = (text: string) => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setRemoteResults([]);
      return;
    }

    // Check direct coordinate input: "28.6139, 77.2090"
    const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        setRemoteResults([
          { name: `Coordinates (${lat.toFixed(4)}, ${lng.toFixed(4)})`, lat, lng },
        ]);
        return;
      }
    }

    debounceRef.current = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(
            trimmed
          )}`,
          { headers: { Accept: 'application/json' } }
        );
        if (res.ok) {
          const items: NominatimItem[] = await res.json();
          setRemoteResults(
            items.map((it) => ({
              name: it.display_name.split(',').slice(0, 3).join(', '),
              lat: Number(Number(it.lat).toFixed(5)),
              lng: Number(Number(it.lon).toFixed(5)),
            }))
          );
        }
      } catch {
        setRemoteResults([]);
      } finally {
        setSearching(false);
      }
    }, 320);
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) return;
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        let placeName = `My Current Location (${lat.toFixed(3)}, ${lng.toFixed(3)})`;
        try {
          const rev = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`
          );
          if (rev.ok) {
            const data = await rev.json();
            if (data?.display_name) {
              placeName = data.display_name.split(',').slice(0, 3).join(', ');
            }
          }
        } catch {
          // Keep coordinate label if reverse geocode fails
        }
        setQuery(placeName);
        onChange({ name: placeName, lat, lng });
        setOpen(false);
        setGeoLoading(false);
      },
      () => {
        setGeoLoading(false);
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handleCommitCustom = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    // If direct coordinates
    const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        onChange({ name: `Custom (${lat.toFixed(4)}, ${lng.toFixed(4)})`, lat, lng });
        setOpen(false);
        return;
      }
    }
    // If first geocoded suggestion exists, pick it; otherwise use deterministic offset from current coords
    if (remoteResults.length > 0) {
      onChange(remoteResults[0]);
      setQuery(remoteResults[0].name);
      setOpen(false);
      return;
    }
    const matchingPreset = presets.find((p) =>
      p.name.toLowerCase().includes(trimmed.toLowerCase())
    );
    if (matchingPreset) {
      onChange({ name: matchingPreset.name, lat: matchingPreset.lat, lng: matchingPreset.lng });
      setQuery(matchingPreset.name);
      setOpen(false);
      return;
    }
    // Offline/arbitrary custom place fallback around current center
    let hash = 0;
    for (let i = 0; i < trimmed.length; i++) hash = (hash * 31 + trimmed.charCodeAt(i)) | 0;
    const dLat = ((hash % 120) / 1000) || 0.025;
    const dLng = (((hash >> 5) % 120) / 1000) || -0.022;
    onChange({
      name: trimmed,
      lat: Number((value.lat + dLat).toFixed(5)),
      lng: Number((value.lng + dLng).toFixed(5)),
    });
    setOpen(false);
  };

  const filteredPresets = presets.filter(
    (p) =>
      !query.trim() ||
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      p.area.toLowerCase().includes(query.toLowerCase()) ||
      p.city.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div ref={boxRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1">
        <label className="text-xs font-semibold opacity-80 flex items-center gap-1">
          {accent === 'cyan' ? (
            <MapPin className="h-3.5 w-3.5 rx-accent-text" />
          ) : (
            <Navigation className="h-3.5 w-3.5 text-amber-400" />
          )}
          <span>{label}</span>
        </label>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleUseMyLocation}
            title="Use browser GPS location"
            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold opacity-80 hover:opacity-100"
            style={{ borderColor: 'var(--rx-border-subtle)' }}
          >
            {geoLoading ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <Crosshair className="h-2.5 w-2.5 rx-accent-text" />
            )}
            GPS
          </button>

          {onToggleMapPin && (
            <button
              type="button"
              onClick={onToggleMapPin}
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                isMapPinActive
                  ? 'rx-btn-primary'
                  : 'border opacity-80 hover:opacity-100'
              }`}
              style={!isMapPinActive ? { borderColor: 'var(--rx-border-subtle)' } : undefined}
            >
              {isMapPinActive ? 'Click Map...' : 'Pin Map'}
            </button>
          )}
        </div>
      </div>

      <div className="relative">
        <Search className="h-3.5 w-3.5 opacity-50 absolute left-3 top-3" />
        <input
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const v = e.target.value;
            setQuery(v);
            setOpen(true);
            searchPlaces(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleCommitCustom();
            }
          }}
          placeholder={placeholder}
          className="w-full rounded-xl border bg-slate-950/80 pl-9 pr-9 py-2.5 text-xs sm:text-sm text-white focus:outline-none"
          style={{ borderColor: 'var(--rx-border-subtle)' }}
        />
        {searching && (
          <Loader2 className="h-3.5 w-3.5 animate-spin rx-accent-text absolute right-3 top-3" />
        )}
      </div>

      <div className="mt-1 flex items-center justify-between text-[10px] opacity-55">
        <span>Type any place worldwide, GPS, or lat,lng</span>
        <span className="font-mono">
          {value.lat.toFixed(4)}, {value.lng.toFixed(4)}
        </span>
      </div>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1 max-h-60 overflow-y-auto rounded-lg border p-1.5 shadow-xl z-[600]"
          style={{
            backgroundColor: 'var(--rx-card-solid)',
            borderColor: 'var(--rx-border-subtle)',
          }}
        >
          {query.trim().length > 1 && (
            <button
              type="button"
              onClick={handleCommitCustom}
              className="w-full text-left rounded-md px-3 py-2 text-xs font-semibold rx-accent-pill mb-1"
            >
              Use "{query.trim()}" directly
            </button>
          )}

          {remoteResults.length > 0 && (
            <>
              <div className="px-2.5 py-1 text-[11px] font-medium opacity-60">
                Global Search Results
              </div>
              {remoteResults.map((pt, i) => (
                <button
                  key={`${pt.lat}-${pt.lng}-${i}`}
                  type="button"
                  onClick={() => {
                    setQuery(pt.name);
                    onChange(pt);
                    setOpen(false);
                  }}
                  className="w-full text-left rounded-xl px-3 py-2 text-xs hover:bg-slate-800/40 transition flex items-center justify-between gap-2"
                >
                  <span className="truncate font-medium">{pt.name}</span>
                  <span className="font-mono text-[10px] opacity-55 shrink-0">
                    {pt.lat.toFixed(2)}, {pt.lng.toFixed(2)}
                  </span>
                </button>
              ))}
            </>
          )}

          {filteredPresets.length > 0 && (
            <>
              <div className="px-2.5 py-1 text-[11px] font-medium opacity-60 mt-1">
                Quick Hubs (Optional)
              </div>
              {filteredPresets.slice(0, 6).map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => {
                    const pt = { name: loc.name, lat: loc.lat, lng: loc.lng };
                    setQuery(pt.name);
                    onChange(pt);
                    setOpen(false);
                  }}
                  className="w-full text-left rounded-xl px-3 py-2 text-xs hover:bg-slate-800/40 transition flex items-center justify-between gap-2"
                >
                  <span className="truncate font-medium">{loc.name}</span>
                  <span className="text-[10px] opacity-55 shrink-0">{loc.city}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};
