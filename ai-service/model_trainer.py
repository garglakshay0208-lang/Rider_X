"""
Rider X ML Model Trainer (Experimental Benchmark Pipeline)
Trains validated scikit-learn Pipelines (StandardScaler + GradientBoostingRegressor)
with GridSearchCV hyperparameter tuning and strict 80/20 holdout evaluation.
Clearly labels benchmark datasets as calibrated synthetic telemetry when live GPS
probe history is unavailable.
"""

from __future__ import annotations

import json
import pickle
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import GridSearchCV, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

MODEL_DIR = Path(__file__).parent / "models"
DURATION_MODEL_PATH = MODEL_DIR / "duration_gbr.pkl"
SUITABILITY_MODEL_PATH = MODEL_DIR / "suitability_gbr.pkl"
METADATA_PATH = MODEL_DIR / "model_metadata.json"

FEATURE_COLUMNS = [
    "distance_km",
    "hour_of_day",
    "is_peak_hour",
    "congestion_index",
    "signal_density",
    "highway_ratio",
    "historical_delay_factor",
    "weather_severity",
]


def validate_dataset(df: pd.DataFrame) -> None:
    """Enforces schema, finiteness, and physical bounds before training."""
    required = set(FEATURE_COLUMNS) | {"duration_min", "suitability_score"}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Dataset missing required columns: {sorted(missing)}")
    if df.empty or len(df) < 50:
        raise ValueError("Dataset must contain at least 50 samples.")
    numeric = df[list(required)]
    if numeric.isna().any().any():
        raise ValueError("Dataset contains NaN values.")
    if not np.isfinite(numeric.to_numpy()).all():
        raise ValueError("Dataset contains non-finite values.")
    if (df["distance_km"] <= 0).any() or (df["duration_min"] <= 0).any():
        raise ValueError("Distance and duration must be strictly positive.")
    if ((df["congestion_index"] < 0) | (df["congestion_index"] > 1)).any():
        raise ValueError("congestion_index must be in [0, 1].")


def _generate_training_data(n_samples: int = 3200, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    urban_mask = rng.random(n_samples) < 0.78
    distance_km = np.where(
        urban_mask,
        rng.uniform(1.5, 45.0, n_samples),
        rng.uniform(45.0, 240.0, n_samples),
    )
    hour_of_day = rng.integers(0, 24, n_samples)
    is_peak_hour = (((hour_of_day >= 8) & (hour_of_day <= 11)) | ((hour_of_day >= 17) & (hour_of_day <= 21))).astype(float)
    archetype = rng.choice([0, 1, 2, 3], size=n_samples, p=[0.28, 0.28, 0.22, 0.22])

    congestion_index = np.zeros(n_samples)
    signal_density = np.zeros(n_samples)
    highway_ratio = np.zeros(n_samples)
    historical_delay_factor = np.zeros(n_samples)

    for i, a in enumerate(archetype):
        peak_boost = 0.24 if is_peak_hour[i] else 0.0
        if a == 0:
            congestion_index[i] = np.clip(0.58 + peak_boost + rng.normal(0, 0.08), 0.2, 0.98)
            signal_density[i] = np.clip(rng.normal(1.85, 0.25), 1.0, 2.8)
            highway_ratio[i] = np.clip(rng.normal(0.12, 0.06), 0.0, 0.3)
            historical_delay_factor[i] = np.clip(1.32 + peak_boost * 0.8 + rng.normal(0, 0.1), 1.0, 2.1)
        elif a == 1:
            congestion_index[i] = np.clip(0.24 + peak_boost * 0.55 + rng.normal(0, 0.06), 0.1, 0.72)
            signal_density[i] = np.clip(rng.normal(0.35, 0.12), 0.05, 0.75)
            highway_ratio[i] = np.clip(rng.normal(0.84, 0.08), 0.55, 0.98)
            historical_delay_factor[i] = np.clip(1.04 + peak_boost * 0.25 + rng.normal(0, 0.05), 0.95, 1.45)
        elif a == 2:
            congestion_index[i] = np.clip(0.20 + peak_boost * 0.45 + rng.normal(0, 0.05), 0.08, 0.65)
            signal_density[i] = np.clip(rng.normal(0.25, 0.10), 0.05, 0.6)
            highway_ratio[i] = np.clip(rng.normal(0.90, 0.06), 0.65, 1.0)
            historical_delay_factor[i] = np.clip(1.02 + peak_boost * 0.2 + rng.normal(0, 0.04), 0.94, 1.35)
        else:
            congestion_index[i] = np.clip(0.42 + peak_boost * 0.75 + rng.normal(0, 0.07), 0.15, 0.85)
            signal_density[i] = np.clip(rng.normal(1.05, 0.18), 0.5, 1.6)
            highway_ratio[i] = np.clip(rng.normal(0.45, 0.1), 0.2, 0.7)
            historical_delay_factor[i] = np.clip(1.15 + peak_boost * 0.45 + rng.normal(0, 0.07), 1.0, 1.7)

    weather_severity = np.clip(rng.exponential(0.15, n_samples), 0.0, 0.8)

    base_speed = 24.0 + 54.0 * highway_ratio
    effective_speed = (
        base_speed
        * (1.0 - 0.44 * congestion_index)
        * (1.0 - 0.07 * np.minimum(signal_density, 2.5))
        * (1.0 - 0.12 * weather_severity)
    )
    effective_speed = np.clip(effective_speed, 14.0, 82.0)

    signal_wait_min = np.minimum(distance_km, 45.0) * signal_density * (0.14 + 0.24 * congestion_index)
    duration_min = (distance_km / effective_speed) * 60.0 * (1.0 + (historical_delay_factor - 1.0) * 0.40) + signal_wait_min
    duration_min = np.clip(duration_min + rng.normal(0, 1.8, n_samples), 4.0, 460.0)

    pace_min_per_km = duration_min / np.maximum(distance_km, 0.5)
    time_efficiency = np.clip(100.0 - (pace_min_per_km - 1.05) * 24.0, 10.0, 98.0)
    flow_score = (1.0 - congestion_index) * 100.0
    reliability_score = np.clip(100.0 - (historical_delay_factor - 1.0) * 85.0 - signal_density * 8.0, 15.0, 99.0)
    distance_penalty = np.clip((distance_km - 15.0) * 0.35, 0.0, 12.0)

    suitability_score = (
        0.46 * time_efficiency
        + 0.30 * flow_score
        + 0.24 * reliability_score
        - 0.35 * distance_penalty
        + rng.normal(0, 1.8, n_samples)
    )
    suitability_score = np.clip(suitability_score, 8.0, 99.0)

    return pd.DataFrame(
        {
            "distance_km": distance_km,
            "hour_of_day": hour_of_day,
            "is_peak_hour": is_peak_hour,
            "congestion_index": congestion_index,
            "signal_density": signal_density,
            "highway_ratio": highway_ratio,
            "historical_delay_factor": historical_delay_factor,
            "weather_severity": weather_severity,
            "duration_min": duration_min,
            "suitability_score": suitability_score,
        }
    )


def _tune_pipeline(X_train: pd.DataFrame, y_train: pd.Series) -> tuple[Pipeline, dict[str, Any]]:
    pipe = Pipeline([
        ("scaler", StandardScaler()),
        ("gbr", GradientBoostingRegressor(random_state=42)),
    ])
    grid = GridSearchCV(
        estimator=pipe,
        param_grid={
            "gbr__n_estimators": [120, 160],
            "gbr__max_depth": [3, 4],
            "gbr__learning_rate": [0.05, 0.08],
        },
        cv=3,
        scoring="neg_mean_absolute_error",
        n_jobs=1,
    )
    grid.fit(X_train, y_train)
    return grid.best_estimator_, grid.best_params_


def train_and_save_models(force: bool = False) -> dict[str, Any]:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    if (
        not force
        and DURATION_MODEL_PATH.exists()
        and SUITABILITY_MODEL_PATH.exists()
        and METADATA_PATH.exists()
    ):
        with open(METADATA_PATH, "r", encoding="utf-8") as f:
            cached = json.load(f)
            if "is_experimental_synthetic_benchmark" in cached:
                return cached

    df = _generate_training_data(n_samples=3200, seed=42)
    validate_dataset(df)

    X = df[FEATURE_COLUMNS]
    y_dur = df["duration_min"]
    y_suit = df["suitability_score"]

    X_train, X_test, yd_train, yd_test, ys_train, ys_test = train_test_split(
        X, y_dur, y_suit, test_size=0.2, random_state=42
    )

    dur_pipe, dur_best_params = _tune_pipeline(X_train, yd_train)
    yd_pred = dur_pipe.predict(X_test)

    suit_pipe, suit_best_params = _tune_pipeline(X_train, ys_train)
    ys_pred = suit_pipe.predict(X_test)

    with open(DURATION_MODEL_PATH, "wb") as f:
        pickle.dump(dur_pipe, f)
    with open(SUITABILITY_MODEL_PATH, "wb") as f:
        pickle.dump(suit_pipe, f)

    importances = suit_pipe.named_steps["gbr"].feature_importances_
    metadata = {
        "model_family": "Pipeline(StandardScaler -> GradientBoostingRegressor) tuned via 3-fold GridSearchCV",
        "is_experimental_synthetic_benchmark": True,
        "dataset_source": "Synthetic Benchmark (Experimental): calibrated Delhi-NCR & NH-44 speed-flow simulator (3,200 corridors)",
        "training_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
        "total_samples": int(len(df)),
        "cv_folds": 3,
        "train_test_split": "80% train / 20% holdout test (seed=42, zero leakage)",
        "features": FEATURE_COLUMNS,
        "duration_best_params": dur_best_params,
        "suitability_best_params": suit_best_params,
        "duration_r2": round(float(r2_score(yd_test, yd_pred)), 4),
        "duration_mae_min": round(float(mean_absolute_error(yd_test, yd_pred)), 2),
        "duration_rmse_min": round(float(root_mean_squared_error(yd_test, yd_pred)), 2),
        "suitability_r2": round(float(r2_score(ys_test, ys_pred)), 4),
        "suitability_mae_pts": round(float(mean_absolute_error(ys_test, ys_pred)), 2),
        "feature_importances": {
            col: round(float(imp), 4)
            for col, imp in zip(FEATURE_COLUMNS, importances)
        },
    }

    with open(METADATA_PATH, "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    return metadata


def load_models() -> tuple[Any, Any, dict[str, Any]]:
    metadata = train_and_save_models(force=False)
    with open(DURATION_MODEL_PATH, "rb") as f:
        dur_model = pickle.load(f)
    with open(SUITABILITY_MODEL_PATH, "rb") as f:
        suit_model = pickle.load(f)
    return dur_model, suit_model, metadata
