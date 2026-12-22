from __future__ import annotations

import os
import sys
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app  # noqa: E402
from model_trainer import FEATURE_COLUMNS, _generate_training_data, train_and_save_models, validate_dataset  # noqa: E402
from routing_provider import parse_osrm_response  # noqa: E402


def test_dataset_validation_rejects_bad_data() -> None:
    df = _generate_training_data(n_samples=60, seed=1)
    validate_dataset(df)

    bad_nan = df.copy()
    bad_nan.loc[0, "distance_km"] = float("nan")
    with pytest.raises(ValueError, match="NaN"):
        validate_dataset(bad_nan)

    bad_range = df.copy()
    bad_range.loc[0, "congestion_index"] = 1.5
    with pytest.raises(ValueError, match="congestion_index"):
        validate_dataset(bad_range)


def test_model_training_pipeline_outputs_metrics() -> None:
    meta = train_and_save_models(force=True)
    assert meta["is_experimental_synthetic_benchmark"] is True
    assert meta["duration_r2"] > 0.85
    assert meta["duration_mae_min"] > 0
    assert meta["duration_rmse_min"] >= meta["duration_mae_min"]
    assert meta["suitability_r2"] > 0.85
    assert set(meta["features"]) == set(FEATURE_COLUMNS)


def test_osrm_geojson_parser() -> None:
    sample_osrm = {
        "routes": [
            {
                "distance": 18450.0,
                "duration": 1420.0,
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[77.209, 28.6139], [77.15, 28.59], [77.10, 28.5562]],
                },
                "legs": [
                    {
                        "steps": [
                            {"name": "Sardar Patel Marg", "ref": "NH-48"},
                            {"name": "Airport Express Flyover", "ref": ""},
                        ]
                    }
                ],
            }
        ]
    }
    parsed = parse_osrm_response(sample_osrm)
    assert len(parsed) == 1
    r = parsed[0]
    assert r["is_real_road_network"] is True
    assert r["routing_source"] == "osrm_road_network"
    assert r["distance_km"] == 18.45
    assert r["polyline"][0] == [28.6139, 77.209]


def test_fastapi_predict_and_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RIDERX_DISABLE_EXTERNAL_ROUTING", "true")
    client = TestClient(app)

    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

    info = client.get("/model-info")
    assert info.status_code == 200
    assert info.json()["model"]["is_experimental_synthetic_benchmark"] is True

    pred = client.post(
        "/predict-routes",
        json={
            "pickup_lat": 28.6139,
            "pickup_lng": 77.2090,
            "drop_lat": 28.5562,
            "drop_lng": 77.1000,
            "base_fare": 70.0,
            "per_km_rate": 16.0,
            "per_min_rate": 1.5,
            "vehicle_group": "car",
            "departure_hour": 9,
        },
    )
    assert pred.status_code == 200
    body = pred.json()
    assert len(body["routes"]) == 4
    assert sum(1 for r in body["routes"] if r["is_ai_recommended"]) == 1
    assert all(r["estimated_duration_min"] >= 4 for r in body["routes"])
    # Speed guard: average speed stays within urban/express bounds
    assert all(r["avg_speed_kmph"] <= 82.0 for r in body["routes"])

    bad_req = client.post(
        "/predict-routes",
        json={
            "pickup_lat": 999.0,
            "pickup_lng": 77.2,
            "drop_lat": 28.5,
            "drop_lng": 77.1,
        },
    )
    assert bad_req.status_code == 422


def test_rank_drivers_endpoint() -> None:
    client = TestClient(app)
    res = client.post(
        "/rank-drivers",
        json={
            "pickup_lat": 28.6139,
            "pickup_lng": 77.2090,
            "drivers": [
                {
                    "id": 1,
                    "name": "Driver A",
                    "vehicle_model": "Maruti Dzire",
                    "vehicle_number": "DL1C1234",
                    "current_lat": 28.6145,
                    "current_lng": 77.2100,
                    "rating_avg": 4.9,
                    "total_trips": 220,
                },
                {
                    "id": 2,
                    "name": "Driver B",
                    "vehicle_model": "Honda City",
                    "vehicle_number": "DL1C5678",
                    "current_lat": 28.6900,
                    "current_lng": 77.2900,
                    "rating_avg": 4.5,
                    "total_trips": 80,
                },
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["count"] == 2
    assert body["drivers"][0]["id"] == 1
