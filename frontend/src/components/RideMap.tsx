import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { RankedDriver, RouteOption } from '../types';
import { useTheme } from '../context/ThemeContext';

type MapStyleMode = 'roadmap' | 'satellite' | 'street';

interface RideMapProps {
  pickup: { name: string; lat: number; lng: number } | null;
  drop: { name: string; lat: number; lng: number } | null;
  routes?: RouteOption[];
  selectedRouteId?: string | null;
  onSelectRoute?: (route: RouteOption) => void;
  drivers?: RankedDriver[];
  liveVehicle?: { lat: number; lng: number; label?: string } | null;
  onMapClick?: (lat: number, lng: number) => void;
  heightClass?: string;
}

const makePin = (color: string, label: string) =>
  L.divIcon({
    className: 'custom-rx-pin',
    html: `<div style="width:24px;height:24px;border-radius:6px;background:${color};border:2px solid #FFFFFF;color:#FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.28);font-weight:700;font-size:11px;display:flex;align-items:center;justify-content:center;">${label}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

const makeDriverPin = (name: string) =>
  L.divIcon({
    className: 'custom-rx-driver',
    html: `<div title="${name}" style="width:20px;height:20px;border-radius:4px;background:#059669;border:2px solid #FFFFFF;color:#FFFFFF;box-shadow:0 2px 5px rgba(15,23,42,0.25);font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;">D</div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });

function resolveTileConfig(
  mode: MapStyleMode,
  _theme: 'dark' | 'light',
): {
  url: string;
  attribution: string;
  subdomains: string[];
} {
  const customTemplate = import.meta.env.VITE_MAP_TILE_URL;
  const apiKey = import.meta.env.VITE_MAP_API_KEY || '';

  if (mode === 'satellite') {
    return {
      url: 'https://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}',
      attribution: '&copy; Google Satellite',
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    };
  }
  if (mode === 'street') {
    return {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors',
      subdomains: ['a', 'b', 'c'],
    };
  }

  // Default 'roadmap' uses Google Maps tiles (matching customTemplate or public Google VT)
  if (customTemplate) {
    const resolvedUrl = customTemplate.replace('{apiKey}', apiKey).replace('{l}', 'm');
    const isGoogleVt = resolvedUrl.includes('google.com/vt');
    return {
      url: resolvedUrl,
      attribution: isGoogleVt
        ? '&copy; Google Maps'
        : '&copy; Custom Map Provider &copy; OpenStreetMap',
      subdomains: isGoogleVt ? ['mt0', 'mt1', 'mt2', 'mt3'] : ['a', 'b', 'c'],
    };
  }

  return {
    url: 'https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
    attribution: '&copy; Google Maps',
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
  };
}

export const RideMap: React.FC<RideMapProps> = ({
  pickup,
  drop,
  routes = [],
  selectedRouteId,
  onSelectRoute,
  drivers = [],
  liveVehicle = null,
  onMapClick,
  heightClass = 'h-[430px]',
}) => {
  const { theme } = useTheme();
  const [mapMode, setMapMode] = useState<MapStyleMode>('roadmap');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [28.6139, 77.209],
      zoom: 12,
      zoomControl: true,
    });

    const cfg = resolveTileConfig(mapMode, theme);
    const tile = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 20,
      subdomains: cfg.subdomains,
    });

    // Fallback automatically to OpenStreetMap if a tile host fails
    let switchedToFallback = false;
    tile.on('tileerror', () => {
      if (!switchedToFallback) {
        switchedToFallback = true;
        tile.setUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
      }
    });

    tile.addTo(map);
    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    tileLayerRef.current = tile;
    layerGroupRef.current = group;

    const invalidateTimer = window.setTimeout(() => map.invalidateSize(), 150);
    const resizeObs = new ResizeObserver(() => map.invalidateSize());
    resizeObs.observe(containerRef.current);

    return () => {
      window.clearTimeout(invalidateTimer);
      resizeObs.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Update map tiles when user switches map style or theme
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = resolveTileConfig(mapMode, theme);
    const nextTile = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 20,
      subdomains: cfg.subdomains,
    });
    let switchedToFallback = false;
    nextTile.on('tileerror', () => {
      if (!switchedToFallback) {
        switchedToFallback = true;
        nextTile.setUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
      }
    });
    nextTile.addTo(map);
    tileLayerRef.current = nextTile;
  }, [mapMode, theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !onMapClick) return;
    const handler = (e: L.LeafletMouseEvent) => {
      onMapClick(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [onMapClick]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPts: L.LatLngExpression[] = [];

    const orderedRoutes = [...routes].sort((a, b) => {
      const aSel = a.id === selectedRouteId ? 1 : 0;
      const bSel = b.id === selectedRouteId ? 1 : 0;
      return aSel - bSel;
    });

    for (const r of orderedRoutes) {
      if (!r.polyline || r.polyline.length < 2) continue;
      const isSelected = r.id === selectedRouteId || (!selectedRouteId && r.is_ai_recommended);
      const poly = L.polyline(r.polyline, {
        color: r.color || (r.is_ai_recommended ? '#06B6D4' : '#64748B'),
        weight: isSelected ? 6 : 3.5,
        opacity: isSelected ? 0.95 : 0.45,
        dashArray: isSelected ? undefined : '7 7',
      });
      poly.bindPopup(
        `<div style="min-width:170px">
          <div style="font-weight:700;color:${r.color || '#06B6D4'}">${r.name}</div>
          <div style="font-size:12px;margin-top:4px">${r.distance_km} km • ${r.estimated_duration_min} min • ₹${r.estimated_fare}</div>
          <div style="font-size:11px;color:#94a3b8;margin-top:2px">Traffic: ${r.traffic_level} • AI Score: ${r.ai_score}</div>
        </div>`
      );
      if (onSelectRoute) {
        poly.on('click', () => onSelectRoute(r));
      }
      poly.addTo(group);
      r.polyline.forEach((pt) => boundsPts.push(pt));
    }

    if (pickup) {
      L.marker([pickup.lat, pickup.lng], { icon: makePin('#0284C7', 'P') })
        .bindPopup(`<b>Pickup:</b> ${pickup.name}`)
        .addTo(group);
      boundsPts.push([pickup.lat, pickup.lng]);
    }

    if (drop) {
      L.marker([drop.lat, drop.lng], { icon: makePin('#EA580C', 'D') })
        .bindPopup(`<b>Destination:</b> ${drop.name}`)
        .addTo(group);
      boundsPts.push([drop.lat, drop.lng]);
    }

    for (const drv of drivers) {
      L.marker([drv.current_lat, drv.current_lng], { icon: makeDriverPin(drv.name) })
        .bindPopup(
          `<div><b>${drv.name}</b> (${drv.rating_avg}★)<br/><span style="font-size:12px">${drv.vehicle_model} • ${drv.vehicle_number}</span><br/><span style="font-size:11px;color:#10B981">${drv.pickup_eta_min ?? 4} min away</span></div>`
        )
        .addTo(group);
      boundsPts.push([drv.current_lat, drv.current_lng]);
    }

    if (liveVehicle) {
      L.marker([liveVehicle.lat, liveVehicle.lng], { icon: makePin('#10B981', 'RX') })
        .bindPopup(`<b>Live Driver Telemetry</b><br/>${liveVehicle.label || 'En route'}`)
        .addTo(group);
      boundsPts.push([liveVehicle.lat, liveVehicle.lng]);
    }

    if (boundsPts.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsPts), { padding: [42, 42], maxZoom: 14 });
    } else if (boundsPts.length === 1) {
      map.setView(boundsPts[0], 13);
    }
  }, [pickup, drop, routes, selectedRouteId, drivers, liveVehicle, onSelectRoute]);

  return (
    <div className={`relative w-full min-h-[300px] overflow-hidden rounded-lg border border-slate-300/70 ${heightClass}`}>
      <div ref={containerRef} className="h-full w-full z-0" />
      <div className="absolute top-3 right-3 z-[400] flex items-center gap-1 rounded-md border border-slate-200 bg-white/95 backdrop-blur p-1 shadow-md">
        {(
          [
            { id: 'roadmap', label: 'Google Map' },
            { id: 'satellite', label: 'Satellite' },
            { id: 'street', label: 'Street' },
          ] as { id: MapStyleMode; label: string }[]
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMapMode(m.id)}
            className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              mapMode === m.id
                ? 'bg-amber-400 text-slate-900 shadow-sm'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex flex-wrap gap-1.5 max-w-[92%]">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-white/95 backdrop-blur px-2 py-1 text-[11px] font-semibold text-sky-700 border border-sky-200 shadow-sm">
          <span className="h-2.5 w-2.5 rounded bg-sky-600 inline-block" />
          P Pickup
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-white/95 backdrop-blur px-2 py-1 text-[11px] font-semibold text-orange-700 border border-orange-200 shadow-sm">
          <span className="h-2.5 w-2.5 rounded bg-orange-600 inline-block" />
          D Destination
        </span>
        {drivers.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-white/95 backdrop-blur px-2 py-1 text-[11px] font-semibold text-emerald-700 border border-emerald-200 shadow-sm">
            <span className="h-2.5 w-2.5 rounded bg-emerald-600 inline-block" />
            C Captains
          </span>
        )}
        {routes.map((rt) => {
          const isSel = rt.id === selectedRouteId || (!selectedRouteId && rt.is_ai_recommended);
          return (
            <button
              key={rt.id}
              type="button"
              onClick={() => onSelectRoute?.(rt)}
              className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-semibold border backdrop-blur transition shadow-sm ${
                isSel
                  ? 'bg-sky-50 text-sky-900 border-sky-500 ring-1 ring-sky-400/50'
                  : 'bg-white/95 text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
              }`}
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: rt.color || '#0284C7' }}
              />
              <span className="truncate max-w-[115px]">{rt.name.split(' (')[0]}</span>
              <span className="font-mono text-[10px] opacity-80">{rt.estimated_duration_min}m</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
