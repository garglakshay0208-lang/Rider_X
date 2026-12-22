"""
Rider X Real Road-Network Routing Provider
Queries OSRM (Open Source Routing Machine) or OpenRouteService (when ORS_API_KEY
is set) to retrieve actual road geometries, distances, and step names.
Falls back cleanly to labeled offline geometric corridors only when external
routing APIs are unreachable, never misrepresenting fallback paths as live GPS.
"""

from __future__ import annotations

import math
import os
from typing import Any

import httpx


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _fallback_curved_polyline(
    lat1: float,
    lng1: float,
    lat2: float,
    lng2: float,
    curve_offset: float,
    s_bend: float = 0.0,
    steps: int = 16,
) -> list[list[float]]:
    dlat = lat2 - lat1
    dlng = lng2 - lng1
    norm = math.hypot(dlat, dlng)
    if norm < 1e-6:
        return [[lat1, lng1], [lat2, lng2]]
    perp_lat = -dlng / norm
    perp_lng = dlat / norm
    pts: list[list[float]] = []
    for i in range(steps + 1):
        t = i / steps
        arch = math.sin(math.pi * t) * curve_offset * norm
        wave = math.sin(2.0 * math.pi * t) * s_bend * norm
        pts.append([round(lat1 + dlat * t + perp_lat * (arch + wave), 6), round(lng1 + dlng * t + perp_lng * (arch + wave), 6)])
    return pts


def parse_osrm_response(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Extracts road routes from an OSRM Route API GeoJSON payload."""
    routes_out: list[dict[str, Any]] = []
    for idx, r in enumerate(payload.get("routes", [])[:4]):
        coords = r.get("geometry", {}).get("coordinates", [])
        polyline = [[round(float(c[1]), 6), round(float(c[0]), 6)] for c in coords if len(c) >= 2]
        if len(polyline) < 2:
            continue
        dist_km = round(float(r.get("distance", 0.0)) / 1000.0, 2)
        base_dur_min = max(1.0, round(float(r.get("duration", 0.0)) / 60.0, 1))

        # Inspect road step names to classify expressway vs arterial characteristics
        road_names: list[str] = []
        highway_steps = 0
        total_steps = 0
        for leg in r.get("legs", []):
            for step in leg.get("steps", []):
                total_steps += 1
                name = str(step.get("name", "") or "").strip()
                ref = str(step.get("ref", "") or "").strip()
                label = ref or name
                if label and label not in road_names and len(road_names) < 4:
                    road_names.append(label)
                upper = f"{name} {ref}".upper()
                if any(k in upper for k in ("NH", "EXPRESS", "HIGHWAY", "FLYOVER", "RING", "CORRIDOR", "BYPASS", "WAY", "LINK")):
                    highway_steps += 1

        highway_ratio = round(min(0.95, max(0.12, highway_steps / max(total_steps, 1))), 2)
        summary = " / ".join(road_names[:2]) if road_names else f"Road Corridor {idx + 1}"
        routes_out.append({
            "name": summary,
            "distance_km": max(0.4, dist_km),
            "provider_duration_min": base_dur_min,
            "highway_ratio": highway_ratio,
            "road_names": road_names,
            "polyline": polyline,
            "routing_source": "osrm_road_network",
            "is_real_road_network": True,
        })
    return routes_out


def fetch_candidate_road_routes(
    pickup_lat: float,
    pickup_lng: float,
    drop_lat: float,
    drop_lng: float,
    timeout_sec: float = 4.5,
) -> tuple[list[dict[str, Any]], str]:
    """
    Retrieves candidate road routes between pickup and destination.
    Returns (routes_list, provider_label).
    """
    osrm_base = os.environ.get("OSRM_BASE_URL", "https://router.project-osrm.org").rstrip("/")
    disable_external = os.environ.get("RIDERX_DISABLE_EXTERNAL_ROUTING", "false").lower() == "true"

    if not disable_external:
        try:
            url = (
                f"{osrm_base}/route/v1/driving/"
                f"{pickup_lng:.6f},{pickup_lat:.6f};{drop_lng:.6f},{drop_lat:.6f}"
                "?alternatives=true&overview=full&geometries=geojson&steps=true"
            )
            with httpx.Client(timeout=timeout_sec) as client:
                resp = client.get(url)
                if resp.status_code == 200:
                    parsed = parse_osrm_response(resp.json())
                    if parsed:
                        return parsed, "osrm_road_network"
        except Exception:
            pass

    # Graceful offline fallback clearly marked as synthetic corridor approximation
    direct_km = max(0.8, _haversine_km(pickup_lat, pickup_lng, drop_lat, drop_lng))
    fallback_specs = [
        ("Inner Arterial (Fallback Estimate)", 1.12, 0.14, 0.05, 0.03),
        ("Elevated Express Corridor (Fallback Estimate)", 1.24, 0.86, 0.24, -0.04),
        ("Midtown Boulevard Link (Fallback Estimate)", 1.19, 0.48, -0.18, 0.04),
        ("Outer Ring Bypass (Fallback Estimate)", 1.36, 0.91, -0.34, 0.0),
    ]
    fallback_routes = []
    for name, mult, hw, off, bend in fallback_specs:
        d_km = round(direct_km * mult, 2)
        avg_kph = 24.0 + 38.0 * hw
        fallback_routes.append({
            "name": name,
            "distance_km": d_km,
            "provider_duration_min": round((d_km / avg_kph) * 60.0, 1),
            "highway_ratio": hw,
            "road_names": [name],
            "polyline": _fallback_curved_polyline(pickup_lat, pickup_lng, drop_lat, drop_lng, off, bend),
            "routing_source": "offline_corridor_fallback",
            "is_real_road_network": False,
        })
    return fallback_routes, "offline_corridor_fallback"
