from datetime import date, datetime, timedelta, timezone
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Header, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.api.routes.auth import _ensure_user_hydrated, get_fast_cached_response, serialize_hydration
from app.core.progression import get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.season import HabitDailyLog, OverviewHabit
from app.schemas.user import AuthHydrationOut
from app.services.pg_fast_queries import fetch_lifestyle_json
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres, run_parallel_queries
from app.services.season_xp import grant_xp_with_guardrails, revoke_xp_event

router = APIRouter(prefix="/lifestyle", tags=["Lifestyle & Habits"])

DIFFICULTY_XP = {"Easy": 15, "Medium": 25, "Hard": 35, "Boss": 45}


class LifestyleHabitOut(BaseModel):
    id: str
    title: str
    category: str
    difficulty: str
    cadence: Literal["daily", "weekly", "monthly"]
    frequency: str
    target_value: int
    unit: str
    time_of_day: str
    xp_reward: int
    attribute_key: str
    status: Literal["todo", "done", "skipped"]
    streak_days: int


class HabitSaveIn(BaseModel):
    title: str = Field(min_length=1, max_length=140)
    category: str = Field(default="Discipline", max_length=40)
    difficulty: Literal["Easy", "Medium", "Hard", "Boss"] = "Medium"
    cadence: Literal["daily", "weekly", "monthly"] = "daily"
    frequency: str = Field(default="Daily", max_length=32)
    target_value: int = Field(default=1, ge=1, le=500)
    unit: str = Field(default="session", max_length=32)
    time_of_day: Literal["Morning", "Afternoon", "Evening", "Anytime"] = "Morning"
    attribute_key: Literal["strength", "vitality", "discipline", "focus", "wisdom", "wealth"] = "discipline"


class HeatmapCellOut(BaseModel):
    date: date
    completed: int
    total: int
    ratio: float


class LifestyleSummaryOut(BaseModel):
    hydration: AuthHydrationOut
    habits: list[LifestyleHabitOut]
    heatmap_28d: list[HeatmapCellOut]
    avg_consistency_pct: int


def _hydrated_user(
    request: Request,
    db: Session,
    identity: AuthenticatedIdentity,
    device_key: str | None,
    device_name: str | None,
):
    ua = request.headers.get("user-agent", "Web Browser")
    client_ip = request.client.host if request.client else None
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        device_key or "web-browser",
        device_name or (ua[:60] if ua else "Web Browser"),
        "Web",
        client_ip,
    )
    return user


def _build_lifestyle_summary(db: Session, user, now: datetime | None = None) -> LifestyleSummaryOut:
    ref_now = now or datetime.now(timezone.utc)
    today = ref_now.date()
    today_iso = today.isoformat()
    start_day = today - timedelta(days=27)
    user_id = user.id
    task_counts: tuple[int, int] | None = None

    if is_postgres(db):
        season = get_current_season_window(ref_now)
        raw = fetch_lifestyle_json(db, user_id, season.code, start_day, today)
        out_habits: list[LifestyleHabitOut] = []
        daily_count = 0
        for h in raw["habits"]:
            if h["cadence"] == "daily":
                daily_count += 1
            st: Literal["todo", "done", "skipped"] = "todo"
            if str(h.get("completed_on") or "")[:10] == today_iso:
                st = "done"
            elif str(h.get("skipped_on") or "")[:10] == today_iso:
                st = "skipped"
            out_habits.append(
                LifestyleHabitOut(
                    id=h["id"],
                    title=h["title"],
                    category=h["category"],
                    difficulty=h["difficulty"],
                    cadence=h["cadence"] if h["cadence"] in ("daily", "weekly", "monthly") else "daily",
                    frequency=h["frequency"],
                    target_value=h["target_value"],
                    unit=h["unit"],
                    time_of_day=h["time_of_day"],
                    xp_reward=h["xp_reward"],
                    attribute_key=h["attribute_key"],
                    status=st,
                    streak_days=h["streak_days"],
                )
            )
        by_day = {
            date.fromisoformat(str(row["log_date"])[:10]): int(row["cnt"])
            for row in raw["log_counts"]
        }
        tc = raw.get("task_counts")
        if isinstance(tc, list) and len(tc) == 2:
            task_counts = (int(tc[0] or 0), int(tc[1] or 0))
    else:
        def _load_habits(s: Session):
            items: list[LifestyleHabitOut] = []
            d_count = 0
            for h in (
                s.query(OverviewHabit)
                .filter(OverviewHabit.user_id == user_id)
                .order_by(OverviewHabit.created_at.asc())
                .all()
            ):
                if h.cadence == "daily":
                    d_count += 1
                st: Literal["todo", "done", "skipped"] = "todo"
                if h.completed_on == today:
                    st = "done"
                elif h.skipped_on == today:
                    st = "skipped"
                items.append(
                    LifestyleHabitOut(
                        id=h.id,
                        title=h.title,
                        category=h.category,
                        difficulty=h.difficulty,
                        cadence=h.cadence if h.cadence in ("daily", "weekly", "monthly") else "daily",
                        frequency=h.frequency,
                        target_value=h.target_value,
                        unit=h.unit,
                        time_of_day=h.time_of_day,
                        xp_reward=h.xp_reward,
                        attribute_key=h.attribute_key,
                        status=st,
                        streak_days=h.streak_days,
                    )
                )
            return items, d_count

        def _load_logs(s: Session):
            counts: dict[date, int] = {}
            for (d,) in (
                s.query(HabitDailyLog.log_date)
                .filter(
                    HabitDailyLog.user_id == user_id,
                    HabitDailyLog.log_date >= start_day,
                    HabitDailyLog.log_date <= today,
                    HabitDailyLog.status == "done",
                )
                .all()
            ):
                counts[d] = counts.get(d, 0) + 1
            return counts

        (out_habits, daily_count), by_day = run_parallel_queries(db, _load_habits, _load_logs)

    denom = max(1, daily_count or len(out_habits))
    heatmap: list[HeatmapCellOut] = []
    for offset in range(28):
        d = start_day + timedelta(days=offset)
        done_n = by_day.get(d, 0)
        ratio = min(1.0, done_n / denom)
        heatmap.append(HeatmapCellOut(date=d, completed=done_n, total=denom, ratio=round(ratio, 2)))

    avg_pct = int(round((sum(c.ratio for c in heatmap) / len(heatmap)) * 100)) if heatmap else 0

    result = LifestyleSummaryOut(
        hydration=serialize_hydration(db, user, ref_now, task_counts=task_counts),
        habits=out_habits,
        heatmap_28d=heatmap,
        avg_consistency_pct=avg_pct,
    )
    return cache_set(db, "resp", (user_id, "lifestyle"), result)


@router.get("", response_model=LifestyleSummaryOut)
def get_lifestyle(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "lifestyle")
    if cached is not None:
        return cached
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    return _build_lifestyle_summary(db, user)


@router.post("/habits", response_model=LifestyleSummaryOut, status_code=status.HTTP_201_CREATED)
def create_habit(
    body: HabitSaveIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    db.add(
        OverviewHabit(
            user_id=user.id,
            title=body.title.strip(),
            category=body.category.strip(),
            difficulty=body.difficulty,
            cadence=body.cadence,
            frequency=body.frequency.strip(),
            target_value=body.target_value,
            unit=body.unit.strip() or "session",
            time_of_day=body.time_of_day,
            xp_reward=DIFFICULTY_XP.get(body.difficulty, 25),
            attribute_key=body.attribute_key,
        )
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("overview", "lifestyle", "quests", "reports:weekly", "reports:monthly"),
    )
    return _build_lifestyle_summary(db, user)


@router.patch("/habits/{habit_id}", response_model=LifestyleSummaryOut)
def update_habit(
    habit_id: str,
    body: HabitSaveIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    habit = (
        db.query(OverviewHabit)
        .filter(OverviewHabit.id == habit_id, OverviewHabit.user_id == user.id)
        .first()
    )
    if not habit:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Habit not found.")

    habit.title = body.title.strip()
    habit.category = body.category.strip()
    habit.difficulty = body.difficulty
    habit.cadence = body.cadence
    habit.frequency = body.frequency.strip()
    habit.target_value = body.target_value
    habit.unit = body.unit.strip() or "session"
    habit.time_of_day = body.time_of_day
    habit.xp_reward = DIFFICULTY_XP.get(body.difficulty, 25)
    habit.attribute_key = body.attribute_key
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("overview", "lifestyle", "quests", "reports:weekly", "reports:monthly"),
    )
    return _build_lifestyle_summary(db, user)


@router.delete("/habits/{habit_id}", response_model=LifestyleSummaryOut)
def delete_habit(
    habit_id: str,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    habit = (
        db.query(OverviewHabit)
        .filter(OverviewHabit.id == habit_id, OverviewHabit.user_id == user.id)
        .first()
    )
    if not habit:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Habit not found.")

    db.delete(habit)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("overview", "lifestyle", "quests", "reports:weekly", "reports:monthly"),
    )
    return _build_lifestyle_summary(db, user)


@router.post("/habits/{habit_id}/toggle", response_model=LifestyleSummaryOut)
def toggle_habit(
    habit_id: str,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    habit = (
        db.query(OverviewHabit)
        .filter(OverviewHabit.id == habit_id, OverviewHabit.user_id == user.id)
        .first()
    )
    if not habit:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Habit not found.")

    today = datetime.now(timezone.utc).date()
    existing_log = (
        db.query(HabitDailyLog)
        .filter(HabitDailyLog.habit_id == habit.id, HabitDailyLog.log_date == today)
        .first()
    )

    if habit.completed_on == today:
        habit.completed_on = None
        habit.streak_days = max(0, habit.streak_days - 1)
        if existing_log:
            db.delete(existing_log)
        revoke_xp_event(
            db,
            user,
            xp_amount=habit.xp_reward,
            attribute_key=habit.attribute_key,
            source_type="habit",
            source_ref_id=habit.id,
        )
    else:
        habit.completed_on = today
        habit.skipped_on = None
        habit.streak_days = min(365, habit.streak_days + 1)
        if existing_log:
            existing_log.status = "done"
        else:
            db.add(HabitDailyLog(user_id=user.id, habit_id=habit.id, log_date=today, status="done"))
        grant_xp_with_guardrails(
            db,
            user,
            source_type="habit",
            source_ref_id=habit.id,
            requested_xp=habit.xp_reward,
            attribute_key=habit.attribute_key,
            event_date=today,
        )

    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("overview", "lifestyle", "quests", "reports:weekly", "reports:monthly"),
    )
    return _build_lifestyle_summary(db, user)


@router.post("/habits/{habit_id}/skip", response_model=LifestyleSummaryOut)
def skip_habit(
    habit_id: str,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    habit = (
        db.query(OverviewHabit)
        .filter(OverviewHabit.id == habit_id, OverviewHabit.user_id == user.id)
        .first()
    )
    if not habit:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Habit not found.")

    today = datetime.now(timezone.utc).date()
    existing_log = (
        db.query(HabitDailyLog)
        .filter(HabitDailyLog.habit_id == habit.id, HabitDailyLog.log_date == today)
        .first()
    )

    if habit.completed_on == today:
        habit.completed_on = None
        habit.streak_days = max(0, habit.streak_days - 1)
        revoke_xp_event(
            db,
            user,
            xp_amount=habit.xp_reward,
            attribute_key=habit.attribute_key,
            source_type="habit",
            source_ref_id=habit.id,
        )

    if habit.skipped_on == today:
        habit.skipped_on = None
        if existing_log:
            db.delete(existing_log)
    else:
        habit.skipped_on = today
        if existing_log:
            existing_log.status = "skipped"
        else:
            db.add(
                HabitDailyLog(user_id=user.id, habit_id=habit.id, log_date=today, status="skipped")
            )

    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("overview", "lifestyle", "quests", "reports:weekly", "reports:monthly"),
    )
    return _build_lifestyle_summary(db, user)
