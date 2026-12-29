import json
import uuid
from datetime import date, datetime, timezone
from typing import Literal, Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.api.deps import get_current_hydrated_user, hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response, serialize_hydration
from app.core.progression import get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.modules import (
    FitnessDistanceOption,
    FitnessGear,
    FitnessGoal,
    FitnessPB,
    FitnessRace,
    FitnessRoutine,
    FitnessSession,
)
from app.models.user import User
from app.schemas.user import AuthHydrationOut
from app.services.pg_fast_queries import fetch_fitness_json
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres, run_parallel_queries
from app.services.season_xp import grant_xp_with_guardrails, revoke_xp_event

router = APIRouter(prefix="/fitness", tags=["Fitness"])
_FITNESS_SEEDED: set[tuple[str, str]] = set()


class ExerciseIn(BaseModel):
    name: str
    sets: int = 3
    reps_list: str = "10,10,10"
    weights_list: str = "20,20,20"
    volume_kg: int = 0


class FitnessSessionIn(BaseModel):
    category: Literal["workout", "run", "swim", "cycle"]
    title: str = Field(min_length=1, max_length=140)
    session_date: date
    duration_text: str = "00:45:00"
    duration_min: int = Field(default=45, ge=1, le=600)
    subtype: Optional[str] = None
    environment: Optional[str] = None
    swim_style: Optional[str] = None
    distance_label: Optional[str] = None
    distance_km: float = Field(default=0.0, ge=0.0)
    pace: Optional[str] = None
    avg_speed_kmh: Optional[float] = None
    max_speed_kmh: Optional[float] = None
    split: Optional[str] = None
    routine_name: Optional[str] = None
    gear_name: Optional[str] = None
    exercises: list[ExerciseIn] = []
    total_volume_kg: int = Field(default=0, ge=0)


class FitnessRoutineIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    split: str = Field(min_length=1, max_length=60)
    target_minutes: int = Field(default=45, ge=5, le=300)
    exercises: list[ExerciseIn] = []


class CategoryMetricIn(BaseModel):
    category: Literal["workout", "run", "swim", "cycle"]
    metric_label: str = Field(min_length=1, max_length=64)
    value: str = Field(min_length=1, max_length=64)


class GearIn(BaseModel):
    category: Literal["workout", "run", "swim", "cycle"]
    name: str = Field(min_length=1, max_length=100)
    usage: float = Field(default=0.0, ge=0.0)
    max_usage: float = Field(default=600.0, ge=1.0)
    unit: str = Field(default="km", max_length=16)


class RaceIn(BaseModel):
    category: Literal["run", "swim", "cycle"]
    status: Literal["completed", "upcoming"] = "completed"
    race_date: date
    race_name: str = Field(min_length=1, max_length=120)
    location: str = Field(min_length=1, max_length=120)
    distance: str = Field(min_length=1, max_length=40)
    pace: str = ""
    timing: str = ""


class DistanceOptionIn(BaseModel):
    category: Literal["run", "swim"]
    label: str = Field(min_length=1, max_length=40)


def _compute_volume(exercises: list[ExerciseIn], fallback_volume: int) -> int:
    total = 0
    for ex in exercises:
        reps = [float(x.strip() or 0) for x in ex.reps_list.split(",") if x.strip()]
        weights = [float(x.strip() or 0) for x in ex.weights_list.split(",") if x.strip()]
        for i in range(max(ex.sets, len(reps))):
            r = reps[i] if i < len(reps) else (reps[-1] if reps else 0)
            w = weights[i] if i < len(weights) else (weights[-1] if weights else 0)
            total += int(round(r * w))
    return total if total > 0 else fallback_volume


def _upsert_pb_record(db: Session, user_id: str, category: str, metric_label: str, value: str, *, auto_calculated: bool) -> None:
    clean_label = metric_label.strip()
    existing = (
        db.query(FitnessPB)
        .filter(
            FitnessPB.user_id == user_id,
            FitnessPB.category == category,
            FitnessPB.metric_label.ilike(clean_label),
        )
        .first()
    )
    if existing:
        existing.metric_label = clean_label
        existing.value = value.strip()
        existing.auto_calculated = auto_calculated
    else:
        db.add(
            FitnessPB(
                user_id=user_id,
                category=category,
                metric_label=clean_label,
                value=value.strip(),
                auto_calculated=auto_calculated,
            )
        )


def _recompute_auto_pbs(db: Session, user_id: str, category: str) -> None:
    sessions = (
        db.query(FitnessSession)
        .filter(FitnessSession.user_id == user_id, FitnessSession.category == category)
        .all()
    )
    if not sessions:
        return

    if category in ("run", "swim"):
        by_label: dict[str, FitnessSession] = {}
        for s in sessions:
            lbl = (s.distance_label or "").strip()
            if not lbl:
                continue
            prev = by_label.get(lbl)
            if prev is None or (s.duration_text and s.duration_text < prev.duration_text):
                by_label[lbl] = s
        for lbl, best in list(by_label.items())[:6]:
            _upsert_pb_record(db, user_id, category, lbl, best.duration_text, auto_calculated=True)
    elif category == "cycle":
        longest = max((s.distance_km for s in sessions), default=0.0)
        fastest = max((s.max_speed_kmh or 0.0 for s in sessions), default=0.0)
        if longest > 0:
            _upsert_pb_record(db, user_id, "cycle", "Longest Ride", f"{longest:.1f} km", auto_calculated=True)
        if fastest > 0:
            _upsert_pb_record(db, user_id, "cycle", "Top Speed", f"{fastest:.1f} km/h", auto_calculated=True)
    elif category == "workout":
        max_vol = max((s.total_volume_kg for s in sessions), default=0)
        max_dur = max((s.duration_min for s in sessions), default=0)
        if max_vol > 0:
            _upsert_pb_record(db, user_id, "workout", "Peak Session Volume", f"{max_vol:,} kg", auto_calculated=True)
        if max_dur > 0:
            _upsert_pb_record(db, user_id, "workout", "Longest Session", f"{max_dur} min", auto_calculated=True)


PREBUILT_ROUTINES = [
    (
        "Push",
        "Chest · Shoulders · Triceps",
        50,
        [
            {"name": "Incline Dumbbell Press", "sets": 4, "reps_list": "10,10,8,8", "weights_list": "22,22,24,24"},
            {"name": "Barbell Bench Press", "sets": 3, "reps_list": "8,8,6", "weights_list": "50,55,60"},
            {"name": "Overhead Dumbbell Press", "sets": 3, "reps_list": "10,10,10", "weights_list": "16,16,16"},
            {"name": "Lateral Raises", "sets": 3, "reps_list": "15,15,12", "weights_list": "8,8,10"},
            {"name": "Rope Tricep Pushdown", "sets": 3, "reps_list": "12,12,10", "weights_list": "25,25,30"},
        ],
    ),
    (
        "Pull",
        "Back · Biceps · Rear Delts",
        50,
        [
            {"name": "Pull-Ups / Lat Pulldown", "sets": 4, "reps_list": "10,10,8,8", "weights_list": "55,55,60,60"},
            {"name": "Seated Cable Row", "sets": 3, "reps_list": "12,10,10", "weights_list": "45,50,50"},
            {"name": "Chest-Supported Dumbbell Row", "sets": 3, "reps_list": "10,10,10", "weights_list": "20,20,22"},
            {"name": "Face Pulls", "sets": 3, "reps_list": "15,15,15", "weights_list": "20,20,20"},
            {"name": "Incline Dumbbell Curl", "sets": 3, "reps_list": "12,10,10", "weights_list": "12,12,14"},
        ],
    ),
    (
        "Legs",
        "Quads · Hamstrings · Glutes · Calves",
        55,
        [
            {"name": "Barbell Back Squat", "sets": 4, "reps_list": "8,8,6,6", "weights_list": "60,70,75,80"},
            {"name": "Romanian Deadlift", "sets": 3, "reps_list": "10,10,8", "weights_list": "60,65,70"},
            {"name": "Walking Lunges", "sets": 3, "reps_list": "12,12,12", "weights_list": "16,16,16"},
            {"name": "Leg Curl", "sets": 3, "reps_list": "12,12,10", "weights_list": "40,40,45"},
            {"name": "Standing Calf Raises", "sets": 4, "reps_list": "15,15,15,15", "weights_list": "40,40,45,45"},
        ],
    ),
    (
        "Upper",
        "Chest · Back · Shoulders · Arms",
        55,
        [
            {"name": "Bench Press", "sets": 3, "reps_list": "8,8,8", "weights_list": "55,55,60"},
            {"name": "Bent-Over Barbell Row", "sets": 3, "reps_list": "10,10,8", "weights_list": "50,50,55"},
            {"name": "Seated Shoulder Press", "sets": 3, "reps_list": "10,10,10", "weights_list": "16,16,18"},
            {"name": "Lat Pulldown", "sets": 3, "reps_list": "10,10,10", "weights_list": "55,55,55"},
            {"name": "Cable Curl + Tricep Superset", "sets": 3, "reps_list": "12,12,12", "weights_list": "25,25,25"},
        ],
    ),
    (
        "Lower",
        "Quads · Posterior Chain · Core",
        50,
        [
            {"name": "Front Squat / Goblet Squat", "sets": 4, "reps_list": "10,8,8,8", "weights_list": "40,45,50,50"},
            {"name": "Deadlift / RDL", "sets": 3, "reps_list": "8,6,6", "weights_list": "70,80,85"},
            {"name": "Bulgarian Split Squat", "sets": 3, "reps_list": "10,10,10", "weights_list": "14,14,16"},
            {"name": "Leg Extension", "sets": 3, "reps_list": "12,12,12", "weights_list": "45,45,50"},
            {"name": "Hanging Leg Raises", "sets": 3, "reps_list": "12,12,12", "weights_list": "0,0,0"},
        ],
    ),
    (
        "Full Body",
        "Chest · Back · Legs · Shoulders · Core",
        55,
        [
            {"name": "Barbell Squat", "sets": 3, "reps_list": "8,8,8", "weights_list": "60,65,70"},
            {"name": "Incline Press", "sets": 3, "reps_list": "10,10,8", "weights_list": "20,22,22"},
            {"name": "Pull-Ups / Row", "sets": 3, "reps_list": "10,10,8", "weights_list": "50,55,55"},
            {"name": "Dumbbell Overhead Press", "sets": 3, "reps_list": "10,10,10", "weights_list": "14,14,16"},
            {"name": "Plank & Ab Wheel", "sets": 3, "reps_list": "12,12,12", "weights_list": "0,0,0"},
        ],
    ),
]


def _ensure_fitness_defaults(db: Session, user_id: str) -> bool:
    key = (str(db.get_bind().url), user_id)
    if key in _FITNESS_SEEDED:
        return False
    has_dist, has_gear, has_routine = run_parallel_queries(
        db,
        lambda s: s.query(FitnessDistanceOption.id).filter(FitnessDistanceOption.user_id == user_id).first() is not None,
        lambda s: s.query(FitnessGear.id).filter(FitnessGear.user_id == user_id).first() is not None,
        lambda s: s.query(FitnessRoutine.id).filter(FitnessRoutine.user_id == user_id).first() is not None,
    )
    inserted = False
    if not has_dist:
        for lbl in ("5k", "10k", "21.1k", "42.2k"):
            db.add(FitnessDistanceOption(user_id=user_id, category="run", label=lbl))
        for lbl in ("500m", "1000m", "1500m", "2000m"):
            db.add(FitnessDistanceOption(user_id=user_id, category="swim", label=lbl))
        inserted = True

    if not has_gear:
        db.add(FitnessGear(user_id=user_id, category="run", name="Daily Running Shoes", usage=0.0, max_usage=600.0, unit="km"))
        inserted = True

    if not has_routine:
        for name, split, mins, exs in PREBUILT_ROUTINES:
            db.add(
                FitnessRoutine(
                    user_id=user_id,
                    name=name,
                    split=split,
                    target_minutes=mins,
                    exercises_json=json.dumps(exs),
                )
            )
        inserted = True
    if inserted:
        db.flush()
    _FITNESS_SEEDED.add(key)
    return inserted


def _serialize_fitness(db: Session, user: User) -> dict:
    user_id = user.id
    bind_key = (str(db.get_bind().url), user_id)

    if is_postgres(db):
        season = get_current_season_window(datetime.now(timezone.utc))
        raw = fetch_fitness_json(db, user_id, season.code)
        if not raw["routines"] or not raw["dist_opts"] or not raw["gears"]:
            if _ensure_fitness_defaults(db, user_id):
                db.commit()
                raw = fetch_fitness_json(db, user_id, season.code)
        else:
            _FITNESS_SEEDED.add(bind_key)

        tc = raw.get("task_counts")
        task_counts = (int(tc[0] or 0), int(tc[1] or 0)) if isinstance(tc, list) and len(tc) == 2 else None
        sessions_out = [
            {
                "id": s["id"],
                "category": s["category"],
                "title": s["title"],
                "session_date": str(s["session_date"])[:10],
                "duration_text": s["duration_text"],
                "duration_min": s["duration_min"],
                "subtype": s["subtype"],
                "environment": s["environment"],
                "swim_style": s["swim_style"],
                "distance_label": s["distance_label"],
                "distance_km": s["distance_km"],
                "pace": s["pace"],
                "avg_speed_kmh": s["avg_speed_kmh"],
                "max_speed_kmh": s["max_speed_kmh"],
                "split": s["split"],
                "routine_name": s["routine_name"],
                "gear_name": s["gear_name"],
                "exercises": json.loads(s.get("exercises_json") or "[]"),
                "total_volume_kg": s["total_volume_kg"],
                "xp_earned": s["xp_earned"],
            }
            for s in raw["sessions"]
        ]
        routines_out = [
            {
                "id": r["id"],
                "name": r["name"],
                "split": r["split"],
                "target_minutes": r["target_minutes"],
                "exercises": json.loads(r.get("exercises_json") or "[]"),
            }
            for r in raw["routines"]
        ]
        pbs_out = raw["pbs"]
        goals_out = raw["goals"]
        gears_out = raw["gears"]
        races_out = [
            {
                "id": rc["id"],
                "category": rc["category"],
                "status": rc["status"],
                "race_date": str(rc["race_date"])[:10],
                "race_name": rc["race_name"],
                "location": rc["location"],
                "distance": rc["distance"],
                "pace": rc["pace"],
                "timing": rc["timing"],
            }
            for rc in raw["races"]
        ]
        run_opts = [o["label"] for o in raw["dist_opts"] if o["category"] == "run"]
        swim_opts = [o["label"] for o in raw["dist_opts"] if o["category"] == "swim"]
    else:
        if _ensure_fitness_defaults(db, user_id):
            db.commit()
        task_counts = None

        def _load_sessions(s: Session):
            return [
                {
                    "id": row.id,
                    "category": row.category,
                    "title": row.title,
                    "session_date": row.session_date.isoformat(),
                    "duration_text": row.duration_text,
                    "duration_min": row.duration_min,
                    "subtype": row.subtype,
                    "environment": row.environment,
                    "swim_style": row.swim_style,
                    "distance_label": row.distance_label,
                    "distance_km": row.distance_km,
                    "pace": row.pace,
                    "avg_speed_kmh": row.avg_speed_kmh,
                    "max_speed_kmh": row.max_speed_kmh,
                    "split": row.split,
                    "routine_name": row.routine_name,
                    "gear_name": row.gear_name,
                    "exercises": json.loads(row.exercises_json or "[]"),
                    "total_volume_kg": row.total_volume_kg,
                    "xp_earned": row.xp_earned,
                }
                for row in s.query(FitnessSession)
                .filter(FitnessSession.user_id == user_id)
                .order_by(FitnessSession.session_date.desc(), FitnessSession.created_at.desc())
                .all()
            ]

        def _load_routines(s: Session):
            return [
                {
                    "id": r.id,
                    "name": r.name,
                    "split": r.split,
                    "target_minutes": r.target_minutes,
                    "exercises": json.loads(r.exercises_json or "[]"),
                }
                for r in s.query(FitnessRoutine).filter(FitnessRoutine.user_id == user_id).all()
            ]

        def _load_pbs(s: Session):
            return [
                {
                    "id": p.id,
                    "category": p.category,
                    "metric_label": p.metric_label,
                    "value": p.value,
                    "auto_calculated": p.auto_calculated,
                }
                for p in s.query(FitnessPB).filter(FitnessPB.user_id == user_id).all()
            ]

        def _load_goals(s: Session):
            return [
                {"id": g.id, "category": g.category, "metric_label": g.metric_label, "target_value": g.target_value}
                for g in s.query(FitnessGoal).filter(FitnessGoal.user_id == user_id).all()
            ]

        def _load_gears(s: Session):
            return [
                {"id": g.id, "category": g.category, "name": g.name, "usage": g.usage, "max_usage": g.max_usage, "unit": g.unit}
                for g in s.query(FitnessGear).filter(FitnessGear.user_id == user_id).all()
            ]

        def _load_races(s: Session):
            return [
                {
                    "id": rc.id,
                    "category": rc.category,
                    "status": rc.status,
                    "race_date": rc.race_date.isoformat(),
                    "race_name": rc.race_name,
                    "location": rc.location,
                    "distance": rc.distance,
                    "pace": rc.pace,
                    "timing": rc.timing,
                }
                for rc in s.query(FitnessRace)
                .filter(FitnessRace.user_id == user_id)
                .order_by(FitnessRace.race_date.desc())
                .all()
            ]

        def _load_dist_opts(s: Session):
            rows = s.query(FitnessDistanceOption).filter(FitnessDistanceOption.user_id == user_id).all()
            return (
                [o.label for o in rows if o.category == "run"],
                [o.label for o in rows if o.category == "swim"],
            )

        sessions_out, routines_out, pbs_out, goals_out, gears_out, races_out, (run_opts, swim_opts) = run_parallel_queries(
            db,
            _load_sessions,
            _load_routines,
            _load_pbs,
            _load_goals,
            _load_gears,
            _load_races,
            _load_dist_opts,
        )

    result = {
        "hydration": serialize_hydration(db, user, task_counts=task_counts),
        "sessions": sessions_out,
        "routines": routines_out,
        "pbs": pbs_out,
        "goals": goals_out,
        "gears": gears_out,
        "races": races_out,
        "run_distance_options": run_opts,
        "swim_distance_options": swim_opts,
    }
    return cache_set(db, "resp", (user_id, "fitness"), result)


@router.get("")
def get_fitness_overview(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "fitness")
    if cached is not None:
        return cached
    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)
    return _serialize_fitness(db, user)


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
def log_fitness_session(
    body: FitnessSessionIn,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    vol = _compute_volume(body.exercises, body.total_volume_kg)
    xp = min(45, max(15, round(body.duration_min * 0.75)))
    row = FitnessSession(
        id=str(uuid.uuid4()),
        user_id=user.id,
        category=body.category,
        title=body.title.strip(),
        session_date=body.session_date,
        duration_text=body.duration_text,
        duration_min=body.duration_min,
        subtype=body.subtype,
        environment=body.environment,
        swim_style=body.swim_style,
        distance_label=body.distance_label,
        distance_km=body.distance_km,
        pace=body.pace,
        avg_speed_kmh=body.avg_speed_kmh,
        max_speed_kmh=body.max_speed_kmh,
        split=body.split,
        routine_name=body.routine_name,
        gear_name=body.gear_name,
        exercises_json=json.dumps([e.model_dump() for e in body.exercises]),
        total_volume_kg=vol,
        xp_earned=xp,
    )
    db.add(row)

    if body.category in ("run", "swim") and body.distance_label:
        exists = (
            db.query(FitnessDistanceOption)
            .filter(
                FitnessDistanceOption.user_id == user.id,
                FitnessDistanceOption.category == body.category,
                FitnessDistanceOption.label == body.distance_label,
            )
            .first()
        )
        if not exists:
            db.add(FitnessDistanceOption(user_id=user.id, category=body.category, label=body.distance_label))

    if body.gear_name and body.gear_name.strip():
        g_name = body.gear_name.strip()
        gear = (
            db.query(FitnessGear)
            .filter(
                FitnessGear.user_id == user.id,
                FitnessGear.category == body.category,
                FitnessGear.name == g_name,
            )
            .first()
        )
        inc = body.distance_km if body.distance_km > 0 else 1.0
        if gear:
            gear.usage = round(gear.usage + inc, 2)
        else:
            db.add(
                FitnessGear(
                    user_id=user.id,
                    category=body.category,
                    name=g_name,
                    usage=round(inc, 2),
                    max_usage=600.0,
                    unit="sessions" if body.category == "workout" else "km",
                )
            )

    db.flush()
    _recompute_auto_pbs(db, user.id, body.category)

    # Selecting "Race" subtype on Run/Swim/Cycle automatically creates a Completed Race record
    if (
        body.category in ("run", "swim", "cycle")
        and body.subtype
        and body.subtype.strip().lower() == "race"
    ):
        race_dist = body.distance_label or (f"{body.distance_km:.1f} km" if body.distance_km > 0 else "Race")
        db.add(
            FitnessRace(
                user_id=user.id,
                category=body.category,
                status="completed",
                race_date=body.session_date,
                race_name=body.title.strip(),
                location=body.environment or user.profile.city or "Event",
                distance=race_dist,
                pace=body.pace or "",
                timing=body.duration_text,
            )
        )

    grant_xp_with_guardrails(
        db,
        user,
        source_type="fitness",
        source_ref_id=row.id,
        requested_xp=xp,
        attribute_key="strength",
        attribute_delta=2,
        event_date=body.session_date,
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.patch("/sessions/{session_id}")
def update_fitness_session(
    session_id: str,
    body: FitnessSessionIn,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    row = db.query(FitnessSession).filter(FitnessSession.id == session_id, FitnessSession.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Fitness session not found.")
    row.category = body.category
    row.title = body.title.strip()
    row.session_date = body.session_date
    row.duration_text = body.duration_text
    row.duration_min = body.duration_min
    row.subtype = body.subtype
    row.environment = body.environment
    row.swim_style = body.swim_style
    row.distance_label = body.distance_label
    row.distance_km = body.distance_km
    row.pace = body.pace
    row.avg_speed_kmh = body.avg_speed_kmh
    row.max_speed_kmh = body.max_speed_kmh
    row.split = body.split
    row.routine_name = body.routine_name
    row.gear_name = body.gear_name
    row.exercises_json = json.dumps([e.model_dump() for e in body.exercises])
    row.total_volume_kg = _compute_volume(body.exercises, body.total_volume_kg)
    db.flush()
    _recompute_auto_pbs(db, user.id, body.category)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.delete("/sessions/{session_id}")
def delete_fitness_session(
    session_id: str,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    row = db.query(FitnessSession).filter(FitnessSession.id == session_id, FitnessSession.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Fitness session not found.")
    cat = row.category
    xp = row.xp_earned
    db.delete(row)
    revoke_xp_event(db, user, xp_amount=xp, attribute_key="strength", attribute_delta=2, source_type="fitness", source_ref_id=session_id)
    db.flush()
    _recompute_auto_pbs(db, user.id, cat)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.post("/routines", status_code=status.HTTP_201_CREATED)
def save_routine(body: FitnessRoutineIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(
        FitnessRoutine(
            user_id=user.id,
            name=body.name.strip(),
            split=body.split.strip(),
            target_minutes=body.target_minutes,
            exercises_json=json.dumps([e.model_dump() for e in body.exercises]),
        )
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.patch("/routines/{routine_id}")
def update_routine(routine_id: str, body: FitnessRoutineIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessRoutine).filter(FitnessRoutine.id == routine_id, FitnessRoutine.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Routine not found.")
    row.name = body.name.strip()
    row.split = body.split.strip()
    row.target_minutes = body.target_minutes
    row.exercises_json = json.dumps([e.model_dump() for e in body.exercises])
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.delete("/routines/{routine_id}")
def delete_routine(routine_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessRoutine).filter(FitnessRoutine.id == routine_id, FitnessRoutine.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Routine not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.post("/pbs", status_code=status.HTTP_201_CREATED)
def add_pb(body: CategoryMetricIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    _upsert_pb_record(db, user.id, body.category, body.metric_label, body.value, auto_calculated=False)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.patch("/pbs/{pb_id}")
def edit_pb(pb_id: str, body: CategoryMetricIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessPB).filter(FitnessPB.id == pb_id, FitnessPB.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="PB not found.")
    row.metric_label = body.metric_label.strip()
    row.value = body.value.strip()
    row.auto_calculated = False
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.delete("/pbs/{pb_id}")
def delete_pb(pb_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessPB).filter(FitnessPB.id == pb_id, FitnessPB.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="PB not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.post("/goals", status_code=status.HTTP_201_CREATED)
def add_goal(body: CategoryMetricIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(FitnessGoal(user_id=user.id, category=body.category, metric_label=body.metric_label.strip(), target_value=body.value.strip()))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.patch("/goals/{goal_id}")
def edit_goal(goal_id: str, body: CategoryMetricIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessGoal).filter(FitnessGoal.id == goal_id, FitnessGoal.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Goal not found.")
    row.metric_label = body.metric_label.strip()
    row.target_value = body.value.strip()
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.delete("/goals/{goal_id}")
def delete_goal(goal_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessGoal).filter(FitnessGoal.id == goal_id, FitnessGoal.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Goal not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.post("/gears", status_code=status.HTTP_201_CREATED)
def add_gear(body: GearIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(FitnessGear(user_id=user.id, category=body.category, name=body.name.strip(), usage=body.usage, max_usage=body.max_usage, unit=body.unit.strip()))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.delete("/gears/{gear_id}")
def delete_gear(gear_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessGear).filter(FitnessGear.id == gear_id, FitnessGear.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Gear not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.post("/races", status_code=status.HTTP_201_CREATED)
def add_race(body: RaceIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(
        FitnessRace(
            user_id=user.id,
            category=body.category,
            status=body.status,
            race_date=body.race_date,
            race_name=body.race_name.strip(),
            location=body.location.strip(),
            distance=body.distance.strip(),
            pace=body.pace.strip(),
            timing=body.timing.strip(),
        )
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.delete("/races/{race_id}")
def delete_race(race_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FitnessRace).filter(FitnessRace.id == race_id, FitnessRace.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Race not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)


@router.post("/distance-options", status_code=status.HTTP_201_CREATED)
def add_distance_option(body: DistanceOptionIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    lbl = body.label.strip()
    exists = (
        db.query(FitnessDistanceOption)
        .filter(
            FitnessDistanceOption.user_id == user.id,
            FitnessDistanceOption.category == body.category,
            FitnessDistanceOption.label == lbl,
        )
        .first()
    )
    if not exists:
        db.add(FitnessDistanceOption(user_id=user.id, category=body.category, label=lbl))
        db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_fitness(db, user)
