from datetime import date, datetime, timedelta, timezone
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.progression import (
    BONUS_MEMBERSHIP_DAYS,
    CONSECUTIVE_SEASONS_FOR_BONUS,
    FINANCE_DAILY_XP_CAP,
    SEASON_TASK_QUALIFY_PCT,
    get_current_season_window,
    get_season_window_by_code,
    resolve_level_from_xp,
    resolve_seasonal_rank,
)
from app.models.season import OverviewHabit, SeasonHistory, SeasonalTask, XpLedgerEvent
from app.models.user import User

ATTRIBUTE_COLUMN_MAP = {
    "strength": "attr_strength",
    "vitality": "attr_vitality",
    "discipline": "attr_discipline",
    "focus": "attr_focus",
    "wisdom": "attr_wisdom",
    "wealth": "attr_wealth",
    "confidence": "attr_wealth",
}

DEFAULT_SEASONAL_TASKS = [
    ("Complete 36 strength or cardio workouts", "Fitness", "fitness_sessions", 36, "workouts", 160, "strength"),
    ("Run, swim, or cycle 120 km total", "Fitness", "cardio_km", 120, "km", 180, "strength"),
    ("Maintain a 45-day daily habit streak", "Lifestyle", "habit_streak", 45, "days", 160, "discipline"),
    ("Finish 40 deep work focus sessions", "Productivity", "focus_sessions", 40, "sessions", 150, "focus"),
    ("Complete 3 non-fiction or skill books", "Learning", "books_completed", 3, "books", 150, "wisdom"),
    ("Log expenses consistently on 60 days", "Finance", "finance_days", 60, "days", 140, "wealth"),
    ("Accumulate ₹50,000 across Savings Goals", "Finance", "savings_amount", 50000, "INR", 180, "wealth"),
    ("Stay active across 12 weeks this season", "Consistency", "active_weeks", 12, "weeks", 140, "vitality"),
]

DEFAULT_OVERVIEW_HABITS = [
    ("Morning hydration & sunlight", "Health", 20, "vitality"),
    ("45m strength or cardio training", "Fitness", 40, "strength"),
    ("60m distraction-free deep work", "Discipline", 35, "focus"),
    ("Read 20 pages before sleep", "Learning", 25, "wisdom"),
    ("Nightly expense log & plan tomorrow", "Finance", 20, "wealth"),
]


def _ensure_tz(dt: datetime | None, fallback_now: datetime) -> datetime:
    if dt is None:
        return fallback_now
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def evaluate_and_rollover_season(db: Session, user: User, target_season_code: str, now: datetime) -> None:
    """
    Evaluates the prior 3-month season before resetting Rank to 1 for the new season.
    If >= 80% tasks were completed across 3 consecutive seasons, grants +30 free membership days.
    """
    profile = user.profile
    old_code = profile.active_season_code
    if old_code == target_season_code:
        return

    prior_tasks = (
        db.query(SeasonalTask)
        .filter(SeasonalTask.user_id == user.id, SeasonalTask.season_code == old_code)
        .all()
    )
    tasks_total = len(prior_tasks)
    completed_count = sum(1 for t in prior_tasks if t.completed)
    completion_pct = int(round((completed_count / tasks_total) * 100)) if tasks_total > 0 else 0

    if prior_tasks or profile.season_xp > 0:
        old_win = get_season_window_by_code(old_code) or get_current_season_window(now - timedelta(days=1))
        rank_meta = resolve_seasonal_rank(profile.season_xp)
        existing_hist = (
            db.query(SeasonHistory)
            .filter(SeasonHistory.user_id == user.id, SeasonHistory.season_code == old_win.code)
            .first()
        )
        if existing_hist:
            existing_hist.final_season_xp = max(existing_hist.final_season_xp, int(profile.season_xp or 0))
            existing_hist.rank_number = rank_meta["rank_number"]
            existing_hist.rank_code = rank_meta["rank_code"]
            existing_hist.rank_title = rank_meta["rank_title"]
            existing_hist.sub_level = rank_meta["sub_level"]
            existing_hist.season_step = rank_meta["season_step"]
            existing_hist.image_path = rank_meta["image_path"]
            existing_hist.accent_hex = rank_meta["accent_hex"]
            existing_hist.tasks_completed = completed_count
            existing_hist.tasks_total = tasks_total
            existing_hist.completion_pct = completion_pct
            existing_hist.archived_at = now
        else:
            db.add(
                SeasonHistory(
                    user_id=user.id,
                    season_code=old_win.code,
                    season_label=old_win.label,
                    start_date=old_win.start_date,
                    end_date=old_win.end_date,
                    final_season_xp=int(profile.season_xp or 0),
                    rank_number=rank_meta["rank_number"],
                    rank_code=rank_meta["rank_code"],
                    rank_title=rank_meta["rank_title"],
                    sub_level=rank_meta["sub_level"],
                    season_step=rank_meta["season_step"],
                    image_path=rank_meta["image_path"],
                    accent_hex=rank_meta["accent_hex"],
                    tasks_completed=completed_count,
                    tasks_total=tasks_total,
                    completion_pct=completion_pct,
                    archived_at=now,
                )
            )

    if prior_tasks:
        pct = (completed_count / len(prior_tasks)) * 100.0
        if pct >= SEASON_TASK_QUALIFY_PCT:
            profile.consecutive_80pct_seasons += 1
            if profile.consecutive_80pct_seasons >= CONSECUTIVE_SEASONS_FOR_BONUS:
                base_expiry = max(_ensure_tz(profile.membership_expires_at, now), now)
                profile.membership_expires_at = base_expiry + timedelta(days=BONUS_MEMBERSHIP_DAYS)
                profile.bonus_months_earned += 1
                profile.consecutive_80pct_seasons = 0
        else:
            profile.consecutive_80pct_seasons = 0

    profile.active_season_code = target_season_code
    profile.season_xp = 0


def ensure_season_and_starters(db: Session, user: User, now: datetime | None = None) -> None:
    ref_now = now or datetime.now(timezone.utc)
    season = get_current_season_window(ref_now)

    if user.profile.active_season_code != season.code:
        evaluate_and_rollover_season(db, user, season.code, ref_now)

    existing_tasks = (
        db.query(SeasonalTask)
        .filter(SeasonalTask.user_id == user.id, SeasonalTask.season_code == season.code)
        .count()
    )
    if existing_tasks == 0:
        for title, cat, metric_key, target, unit, xp_reward, attr in DEFAULT_SEASONAL_TASKS:
            db.add(
                SeasonalTask(
                    user_id=user.id,
                    season_code=season.code,
                    title=title,
                    category=cat,
                    metric_key=metric_key,
                    target_value=target,
                    current_value=0,
                    unit=unit,
                    xp_reward=xp_reward,
                    attribute_key=attr,
                )
            )

    existing_habits = db.query(OverviewHabit).filter(OverviewHabit.user_id == user.id).count()
    if existing_habits == 0:
        for title, cat, xp_reward, attr in DEFAULT_OVERVIEW_HABITS:
            db.add(
                OverviewHabit(
                    user_id=user.id,
                    title=title,
                    category=cat,
                    xp_reward=xp_reward,
                    attribute_key=attr,
                )
            )


def grant_xp_with_guardrails(
    db: Session,
    user: User,
    *,
    source_type: str,
    source_ref_id: str,
    requested_xp: int,
    attribute_key: str,
    attribute_delta: int = 1,
    event_date: date | None = None,
) -> int:
    """
    Grants XP to both lifetime XP (Lv 1-100) and seasonal XP (Ranks 1-6 x Lv 1-5),
    enforcing daily XP caps on capped categories (e.g. finance) while leaving habits unrestricted.
    Returns actual XP granted.
    """
    day = event_date or datetime.now(timezone.utc).date()
    xp_to_grant = max(0, int(requested_xp))

    if source_type == "finance" and xp_to_grant > 0:
        already_today = (
            db.query(func.coalesce(func.sum(XpLedgerEvent.xp_delta), 0))
            .filter(
                XpLedgerEvent.user_id == user.id,
                XpLedgerEvent.source_type == "finance",
                XpLedgerEvent.event_date == day,
            )
            .scalar()
        )
        remaining_cap = max(0, FINANCE_DAILY_XP_CAP - int(already_today or 0))
        xp_to_grant = min(xp_to_grant, remaining_cap)

    actual_attr_delta = attribute_delta if xp_to_grant > 0 else 0

    if xp_to_grant > 0:
        user.profile.xp = max(0, user.profile.xp + xp_to_grant)
        user.profile.season_xp = max(0, user.profile.season_xp + xp_to_grant)
        new_level, _, _ = resolve_level_from_xp(user.profile.xp)
        user.profile.level = new_level

        col = ATTRIBUTE_COLUMN_MAP.get(attribute_key)
        if col:
            setattr(user.profile, col, max(1, getattr(user.profile, col) + actual_attr_delta))

    db.add(
        XpLedgerEvent(
            user_id=user.id,
            source_type=source_type,
            source_ref_id=source_ref_id,
            event_date=day,
            xp_delta=xp_to_grant,
            attribute_key=attribute_key,
            attribute_delta=actual_attr_delta,
        )
    )
    return xp_to_grant


def revoke_xp_event(
    db: Session,
    user: User,
    *,
    xp_amount: int,
    attribute_key: str,
    attribute_delta: int = 1,
    source_type: str,
    source_ref_id: str,
) -> int:
    xp_deduct = max(0, int(xp_amount))
    user.profile.xp = max(0, user.profile.xp - xp_deduct)
    user.profile.season_xp = max(0, user.profile.season_xp - xp_deduct)
    new_level, _, _ = resolve_level_from_xp(user.profile.xp)
    user.profile.level = new_level

    col = ATTRIBUTE_COLUMN_MAP.get(attribute_key)
    if col and xp_deduct > 0:
        setattr(user.profile, col, max(1, getattr(user.profile, col) - attribute_delta))

    db.add(
        XpLedgerEvent(
            user_id=user.id,
            source_type=source_type,
            source_ref_id=source_ref_id,
            event_date=datetime.now(timezone.utc).date(),
            xp_delta=-xp_deduct,
            attribute_key=attribute_key,
            attribute_delta=-attribute_delta if xp_deduct > 0 else 0,
        )
    )
    return xp_deduct
