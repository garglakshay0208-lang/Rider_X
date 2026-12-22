"""
Rider X AI/ML Microservice (Python + FastAPI + scikit-learn + OSRM)
Runs on port 8011 and serves OSRM road-network route intelligence,
experimental ETA/suitability forecasting, driver ranking, and model telemetry.
"""

from __future__ import annotations

import os
from typing import Any

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from model_trainer import MODEL_DIR, train_and_save_models
from route_engine import MODEL_METADATA, analyze_routes, rank_drivers

app = FastAPI(
    title="Rider X AI Route Intelligence Engine",
    version="2.0.0",
    description="Real road-network routing + ML ETA/suitability prediction and driver ranking.",
)

cors_env = os.environ.get("RIDERX_CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173")
allowed_origins = [o.strip() for o in cors_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RoutePredictRequest(BaseModel):
    pickup_lat: float = Field(..., ge=-90, le=90)
    pickup_lng: float = Field(..., ge=-180, le=180)
    drop_lat: float = Field(..., ge=-90, le=90)
    drop_lng: float = Field(..., ge=-180, le=180)
    base_fare: float = Field(50.0, gt=0)
    per_km_rate: float = Field(14.0, gt=0)
    per_min_rate: float = Field(1.5, ge=0)
    vehicle_group: str = Field("car")
    departure_hour: int | None = Field(None, ge=0, le=23)
    pickup_name: str = "Pickup Location"
    drop_name: str = "Destination"


class DriverItem(BaseModel):
    id: int
    name: str
    vehicle_model: str
    vehicle_number: str
    current_lat: float = Field(..., ge=-90, le=90)
    current_lng: float = Field(..., ge=-180, le=180)
    rating_avg: float = Field(4.8, ge=1.0, le=5.0)
    total_trips: int = Field(100, ge=0)
    vehicle_slug: str = "car-5"


class RankDriversRequest(BaseModel):
    pickup_lat: float = Field(..., ge=-90, le=90)
    pickup_lng: float = Field(..., ge=-180, le=180)
    drivers: list[DriverItem]


class RideMetricItem(BaseModel):
    distance_km: float = Field(..., gt=0)
    final_fare: float = Field(..., ge=0)
    estimated_duration_min: int = Field(..., ge=0)
    route_type: str = "ai_recommended"
    traffic_level: str = "Moderate"


class InsightsRequest(BaseModel):
    rides: list[RideMetricItem] = []


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "riderx-ai-engine",
        "version": "2.0.0",
        "model_dir": str(MODEL_DIR),
        "model_metadata": MODEL_METADATA,
    }


@app.get("/model-info")
def model_info() -> dict[str, Any]:
    return {"model": MODEL_METADATA}


@app.post("/predict-routes")
def predict_routes(req: RoutePredictRequest) -> dict[str, Any]:
    return analyze_routes(
        pickup_lat=req.pickup_lat,
        pickup_lng=req.pickup_lng,
        drop_lat=req.drop_lat,
        drop_lng=req.drop_lng,
        base_fare=req.base_fare,
        per_km_rate=req.per_km_rate,
        per_min_rate=req.per_min_rate,
        vehicle_group=req.vehicle_group,
        departure_hour=req.departure_hour,
        pickup_name=req.pickup_name,
        drop_name=req.drop_name,
    )


@app.post("/rank-drivers")
def api_rank_drivers(req: RankDriversRequest) -> dict[str, Any]:
    ranked = rank_drivers(
        req.pickup_lat,
        req.pickup_lng,
        [d.model_dump() for d in req.drivers],
    )
    return {"count": len(ranked), "drivers": ranked}


@app.post("/analytics/insights")
def analytics_insights(req: InsightsRequest) -> dict[str, Any]:
    total_rides = len(req.rides)
    ai_rides = sum(1 for r in req.rides if r.route_type == "ai_recommended")
    est_time_saved = ai_rides * 11
    est_money_saved = round(ai_rides * 36.5, 2)
    avg_dist = round(sum(r.distance_km for r in req.rides) / max(total_rides, 1), 2)

    return {
        "total_analyzed_rides": total_rides,
        "ai_routed_share_pct": round((ai_rides / max(total_rides, 1)) * 100.0, 1),
        "estimated_minutes_saved": est_time_saved,
        "estimated_fare_saved": est_money_saved,
        "avg_trip_distance_km": avg_dist,
        "peak_congestion_window": "08:30-11:00 & 17:30-20:30",
        "optimal_departure_tip": "Departing before 08:15 or via Elevated Express saves 24-32% travel time.",
        "model_accuracy": MODEL_METADATA,
    }


@app.post("/retrain")
def retrain() -> dict[str, Any]:
    meta = train_and_save_models(force=True)
    return {"status": "retrained", "metadata": meta}


if __name__ == "__main__":
    port = int(os.environ.get("AI_SERVICE_PORT", "8011"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=False)
