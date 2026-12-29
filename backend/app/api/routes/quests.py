import uuid
from datetime import datetime, timezone
from typing import Literal
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.api.deps import get_current_hydrated_user, hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response, serialize_hydration
from app.core.progression import get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.modules import QuestItem
from app.models.season import SeasonalTask
from app.models.user import User
from app.services.pg_fast_queries import fetch_quests_json
from app.services.quest_tracker import evaluate_user_quests
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres
from app.services.season_xp import ensure_season_and_starters, revoke_xp_event

router = APIRouter(prefix="/quests", tags=["Quests"])
_QUESTS_SEEDED: set[tuple[str, str]] = set()

WEEKLY_STARTER_QUESTS = [
    ("Complete 4 Workout, Run, or Cardio Sessions This Week", "weekly", "fitness_sessions", 4, "sessions", "B", 110, "strength"),
    ("Log 180 Minutes of Deep Work Focus This Week", "weekly", "focus_minutes", 180, "mins", "B", 120, "focus"),
    ("Achieve 85% Habit Consistency Across This Week", "weekly", "habit_consistency_pct", 85, "%", "A", 160, "discipline"),
    ("Log Expenses on 6 Days This Week", "weekly", "finance_days", 6, "days", "C", 90, "confidence"),
    ("Read 75 Pages Across Your Active Books", "weekly", "book_pages", 75, "pages", "B", 115, "wisdom"),
]

MONTHLY_STARTER_QUESTS = [
    ("Complete 16 Workouts or Endurance Sessions This Month", "monthly", "fitness_sessions", 16, "sessions", "A", 220, "strength"),
    ("Finish 2 Books This Month", "monthly", "books_completed", 2, "books", "A", 240, "wisdom"),
    ("Stay Within All Monthly Category Budgets", "monthly", "budgets_within_limit", 100, "%", "A", 210, "discipline"),
    ("Accumulate 1,200 Minutes (20h) of Deep Work This Month", "monthly", "focus_minutes", 1200, "mins", "S", 300, "focus"),
    ("Complete Habits on 21 Days This Month", "monthly", "habit_active_days", 21, "days", "S", 280, "confidence"),
]


class QuestCreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    cadence: Literal["daily", "weekly", "monthly", "seasonal"] = "weekly"
    metric_key: str = Field(default="fitness_sessions", max_length=40)
    target_value: int = Field(default=1, ge=1, le=500000)
    unit: str = Field(default="sessions", max_length=24)
    difficulty_rank: Literal["C", "B", "A", "S"] = "B"
    xp_reward: int = Field(default=120, ge=10, le=500)
    attribute_key: Literal["strength", "focus", "discipline", "wisdom", "confidence"] = "discipline"


def _ensure_quests(db: Session, user_id: str) -> None:
    key = (str(db.get_bind().url), user_id)
    if key in _QUESTS_SEEDED:
        return
    existing = db.query(QuestItem.id, QuestItem.cadence).filter(QuestItem.user_id == user_id).all()
    existing_cadences = {c for _, c in existing}
    changed = False
    if "weekly" not in existing_cadences:
        for title, cadence, metric_key, target, unit, rank, xp, attr in WEEKLY_STARTER_QUESTS:
            db.add(
                QuestItem(
                    user_id=user_id,
                    title=title,
                    cadence=cadence,
                    metric_key=metric_key,
                    target_value=target,
                    unit=unit,
                    difficulty_rank=rank,
                    xp_reward=xp,
                    attribute_key=attr,
                )
            )
        changed = True
    if "monthly" not in existing_cadences:
        for title, cadence, metric_key, target, unit, rank, xp, attr in MONTHLY_STARTER_QUESTS:
            db.add(
                QuestItem(
                    user_id=user_id,
                    title=title,
                    cadence=cadence,
                    metric_key=metric_key,
                    target_value=target,
                    unit=unit,
                    difficulty_rank=rank,
                    xp_reward=xp,
                    attribute_key=attr,
                )
            )
        changed = True
    if changed:
        db.commit()
    _QUESTS_SEEDED.add(key)


def _serialize_quests(db: Session, user: User) -> dict:
    user_id = user.id
    bind_key = (str(db.get_bind().url), user_id)
    season = get_current_season_window(datetime.now(timezone.utc))
    task_counts: tuple[int, int] | None = None

    _ensure_quests(db, user_id)
    if not is_postgres(db):
        ensure_season_and_starters(db, user)
        evaluate_user_quests(db, user, commit=True)
    else:
        raw_check = fetch_quests_json(db, user_id, season.code)
        if not raw_check.get("seasonal_tasks"):
            ensure_season_and_starters(db, user)
            db.commit()
        evaluate_user_quests(db, user, commit=True)

    if is_postgres(db):
        raw = fetch_quests_json(db, user_id, season.code)
        _QUESTS_SEEDED.add(bind_key)

        tc = raw.get("task_counts")
        if isinstance(tc, list) and len(tc) == 2:
            task_counts = (int(tc[0] or 0), int(tc[1] or 0))
        quests_out = [
            {
                "id": q["id"],
                "title": q["title"],
                "cadence": q["cadence"],
                "metric_key": q.get("metric_key") or "fitness_sessions",
                "target_value": int(q.get("target_value") or 1),
                "current_value": int(q.get("current_value") or 0),
                "unit": q.get("unit") or "sessions",
                "difficulty_rank": q["difficulty_rank"],
                "xp_reward": q["xp_reward"],
                "attribute_key": q["attribute_key"],
                "completed": bool(q["completed"]),
            }
            for q in raw["quests"]
        ]
        seasonal_out = [
            {
                "id": t["id"],
                "season_code": t["season_code"],
                "title": t["title"],
                "category": t["category"],
                "metric_key": t.get("metric_key") or "fitness_sessions",
                "target_value": t["target_value"],
                "current_value": t["current_value"],
                "unit": t["unit"],
                "xp_reward": t["xp_reward"],
                "attribute_key": t["attribute_key"],
                "completed": bool(t["completed"]),
            }
            for t in raw.get("seasonal_tasks", [])
        ]
    else:
        rows = db.query(QuestItem).filter(QuestItem.user_id == user_id).order_by(QuestItem.created_at.asc()).all()
        s_rows = (
            db.query(SeasonalTask)
            .filter(SeasonalTask.user_id == user_id, SeasonalTask.season_code == season.code)
            .order_by(SeasonalTask.created_at.asc())
            .all()
        )
        quests_out = [
            {
                "id": q.id,
                "title": q.title,
                "cadence": q.cadence,
                "metric_key": q.metric_key,
                "target_value": q.target_value,
                "current_value": q.current_value,
                "unit": q.unit,
                "difficulty_rank": q.difficulty_rank,
                "xp_reward": q.xp_reward,
                "attribute_key": q.attribute_key,
                "completed": q.completed,
            }
            for q in rows
        ]
        seasonal_out = [
            {
                "id": t.id,
                "season_code": t.season_code,
                "title": t.title,
                "category": t.category,
                "metric_key": t.metric_key,
                "target_value": t.target_value,
                "current_value": t.current_value,
                "unit": t.unit,
                "xp_reward": t.xp_reward,
                "attribute_key": t.attribute_key,
                "completed": t.completed,
            }
            for t in s_rows
        ]
        task_counts = (len(seasonal_out), sum(1 for t in seasonal_out if t["completed"]))

    result = {
        "hydration": serialize_hydration(db, user, task_counts=task_counts),
        "quests": quests_out,
        "seasonal_tasks": seasonal_out,
    }
    return cache_set(db, "resp", (user_id, "quests"), result)


@router.get("")
def get_quests(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "quests")
    if cached is not None:
        return cached
    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)
    return _serialize_quests(db, user)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_quest(body: QuestCreateIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    if body.cadence == "seasonal":
        season = get_current_season_window(datetime.now(timezone.utc))
        db.add(
            SeasonalTask(
                id=str(uuid.uuid4()),
                user_id=user.id,
                season_code=season.code,
                title=body.title.strip(),
                category="Seasonal",
                metric_key=body.metric_key,
                target_value=body.target_value,
                current_value=0,
                unit=body.unit.strip() or "sessions",
                xp_reward=body.xp_reward,
                attribute_key=body.attribute_key,
            )
        )
        db.commit()
        invalidate_user_cache(
            db,
            user.id,
            include_tasks=True,
            slots=("quests", "overview", "reports:weekly", "reports:monthly"),
        )
        return _serialize_quests(db, user)

    db.add(
        QuestItem(
            id=str(uuid.uuid4()),
            user_id=user.id,
            title=body.title.strip(),
            cadence=body.cadence,
            metric_key=body.metric_key,
            target_value=body.target_value,
            current_value=0,
            unit=body.unit.strip() or "sessions",
            difficulty_rank=body.difficulty_rank,
            xp_reward=body.xp_reward,
            attribute_key=body.attribute_key,
        )
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("quests", "overview", "reports:weekly", "reports:monthly"),
    )
    return _serialize_quests(db, user)


@router.post("/seasonal/{task_id}/toggle")
def toggle_seasonal_quest(task_id: str, user: User = Depends(get_current_hydrated_user)):
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Quests are tracked and completed automatically from your logged activities.",
    )


@router.delete("/seasonal/{task_id}")
def delete_seasonal_quest(task_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    task = db.query(SeasonalTask).filter(SeasonalTask.id == task_id, SeasonalTask.user_id == user.id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Seasonal quest not found.")
    if task.completed:
        revoke_xp_event(
            db,
            user,
            xp_amount=task.xp_reward,
            attribute_key=task.attribute_key,
            attribute_delta=3,
            source_type="seasonal_task",
            source_ref_id=task.id,
        )
    db.delete(task)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        include_tasks=True,
        slots=("quests", "overview", "reports:weekly", "reports:monthly"),
    )
    return _serialize_quests(db, user)


@router.delete("/{quest_id}")
def delete_quest(quest_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(QuestItem).filter(QuestItem.id == quest_id, QuestItem.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Quest not found.")
    if row.completed:
        revoke_xp_event(db, user, xp_amount=row.xp_reward, attribute_key=row.attribute_key, attribute_delta=2, source_type="quest", source_ref_id=row.id)
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("quests", "overview", "reports:weekly", "reports:monthly"),
    )
    return _serialize_quests(db, user)


@router.post("/{quest_id}/toggle")
def toggle_quest(quest_id: str, user: User = Depends(get_current_hydrated_user)):
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Quests are tracked and completed automatically from your logged activities.",
    )
