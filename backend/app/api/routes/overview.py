import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Header, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.api.routes.auth import _ensure_user_hydrated, get_fast_cached_response, serialize_hydration
from app.core.progression import FINANCE_DAILY_XP_CAP, get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.season import HabitDailyLog, OverviewHabit, SeasonalTask, XpLedgerEvent
from app.schemas.user import (
    OverviewDashboardOut,
    OverviewHabitCreateIn,
    OverviewHabitOut,
    SeasonalTaskOut,
    SimulateFinanceXpIn,
)
from app.services.pg_fast_queries import fetch_overview_json
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres, run_parallel_queries
from app.services.season_xp import grant_xp_with_guardrails, revoke_xp_event

router = APIRouter(prefix="/overview", tags=["Overview & Season"])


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
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is scheduled for deletion. Recover your account within the 14-day grace period to continue.",
        )
    return user


def _build_dashboard(db: Session, user, now: datetime | None = None) -> OverviewDashboardOut:
    ref_now = now or datetime.now(timezone.utc)
    today = ref_now.date()
    today_iso = today.isoformat()
    season = get_current_season_window(ref_now)
    user_id = user.id

    if is_postgres(db):
        raw = fetch_overview_json(db, user_id, season.code, today)
        habits_out = [
            OverviewHabitOut(
                id=h["id"],
                title=h["title"],
                category=h["category"],
                xp_reward=h["xp_reward"],
                attribute_key=h["attribute_key"],
                completed_today=(str(h.get("completed_on") or "")[:10] == today_iso),
                streak_days=h["streak_days"],
            )
            for h in raw["habits"]
        ]
        tasks_out = [
            SeasonalTaskOut(
                id=t["id"],
                season_code=t["season_code"],
                title=t["title"],
                category=t["category"],
                target_value=t["target_value"],
                current_value=t["current_value"],
                unit=t["unit"],
                xp_reward=t["xp_reward"],
                attribute_key=t["attribute_key"],
                completed=bool(t["completed"]),
            )
            for t in raw["tasks"]
        ]
        today_xp = int(raw.get("today_xp") or 0)
    else:
        def _load_habits(s: Session):
            return [
                OverviewHabitOut(
                    id=h.id,
                    title=h.title,
                    category=h.category,
                    xp_reward=h.xp_reward,
                    attribute_key=h.attribute_key,
                    completed_today=(h.completed_on == today),
                    streak_days=h.streak_days,
                )
                for h in s.query(OverviewHabit)
                .filter(OverviewHabit.user_id == user_id)
                .order_by(OverviewHabit.created_at.asc())
                .all()
            ]

        def _load_tasks(s: Session):
            return [
                SeasonalTaskOut(
                    id=t.id,
                    season_code=t.season_code,
                    title=t.title,
                    category=t.category,
                    target_value=t.target_value,
                    current_value=t.current_value,
                    unit=t.unit,
                    xp_reward=t.xp_reward,
                    attribute_key=t.attribute_key,
                    completed=t.completed,
                )
                for t in s.query(SeasonalTask)
                .filter(SeasonalTask.user_id == user_id, SeasonalTask.season_code == season.code)
                .order_by(SeasonalTask.created_at.asc())
                .all()
            ]

        def _load_today_xp(s: Session):
            return int(
                s.query(func.coalesce(func.sum(XpLedgerEvent.xp_delta), 0))
                .filter(XpLedgerEvent.user_id == user_id, XpLedgerEvent.event_date == today)
                .scalar()
                or 0
            )

        habits_out, tasks_out, today_xp = run_parallel_queries(db, _load_habits, _load_tasks, _load_today_xp)

    tasks_total = len(tasks_out)
    tasks_completed = sum(1 for t in tasks_out if t.completed)

    result = OverviewDashboardOut(
        hydration=serialize_hydration(db, user, ref_now, task_counts=(tasks_total, tasks_completed)),
        habits=habits_out,
        seasonal_tasks=tasks_out,
        today_xp_earned=max(0, today_xp),
        finance_daily_xp_cap=FINANCE_DAILY_XP_CAP,
    )
    return cache_set(db, "resp", (user_id, "overview"), result)


@router.get("", response_model=OverviewDashboardOut)
def get_overview_dashboard(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "overview")
    if cached is not None:
        return cached
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    return _build_dashboard(db, user)


@router.post("/habits", response_model=OverviewDashboardOut, status_code=status.HTTP_201_CREATED)
def add_overview_habit(
    body: OverviewHabitCreateIn,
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
            xp_reward=body.xp_reward,
            attribute_key=body.attribute_key,
        )
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("overview", "lifestyle", "quests", "reports:weekly", "reports:monthly"),
    )
    return _build_dashboard(db, user)


@router.post("/habits/{habit_id}/toggle", response_model=OverviewDashboardOut)
def toggle_overview_habit(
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
    return _build_dashboard(db, user)


@router.post("/seasonal-tasks/{task_id}/toggle", response_model=OverviewDashboardOut)
def toggle_seasonal_task(
    task_id: str,
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
):
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Seasonal quests are tracked and completed automatically from your logged activities.",
    )


@router.post("/xp/finance-award")
def award_finance_xp_guarded(
    body: SimulateFinanceXpIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _hydrated_user(request, db, identity, x_device_id, x_device_name)
    granted = grant_xp_with_guardrails(
        db,
        user,
        source_type="finance",
        source_ref_id=body.entry_ref,
        requested_xp=body.xp_amount,
        attribute_key="discipline",
    )
    db.commit()
    invalidate_user_cache(db, user.id)
    return {
        "granted_xp": granted,
        "daily_cap": FINANCE_DAILY_XP_CAP,
        "capped": granted == 0,
    }
