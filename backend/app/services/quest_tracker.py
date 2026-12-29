from datetime import date, datetime, timedelta, timezone
from sqlalchemy import text
from sqlalchemy.orm import Session
from app.core.progression import get_current_season_window
from app.models.modules import (
    BookEntry,
    FinanceBudget,
    FinanceSavingsGoal,
    FinanceTransaction,
    FitnessSession,
    FocusSession,
    QuestItem,
)
from app.models.season import HabitDailyLog, OverviewHabit, SeasonalTask
from app.models.user import User
from app.services.response_cache import invalidate_user_cache, is_postgres
from app.services.season_xp import grant_xp_with_guardrails, revoke_xp_event


_AGG_PG_SQL = text("""
SELECT json_build_object(
  'fit_dates', COALESCE((
    SELECT json_agg(json_build_array(session_date::text, distance_km))
    FROM fitness_sessions
    WHERE user_id = :uid AND session_date >= :min_start AND session_date <= :max_end
  ), '[]'::json),
  'focus_rows', COALESCE((
    SELECT json_agg(json_build_array(completed_at::date::text, duration_min))
    FROM focus_sessions
    WHERE user_id = :uid AND completed_at >= :min_start_dt AND completed_at <= :max_end_dt
  ), '[]'::json),
  'habit_logs', COALESCE((
    SELECT json_agg(log_date::text)
    FROM habit_daily_logs
    WHERE user_id = :uid AND status = 'done' AND log_date >= :min_start AND log_date <= :max_end
  ), '[]'::json),
  'daily_habits_count', (
    SELECT COUNT(*)::int FROM overview_habits WHERE user_id = :uid AND cadence = 'daily'
  ),
  'max_habit_streak', COALESCE((
    SELECT MAX(streak_days)::int FROM overview_habits WHERE user_id = :uid
  ), 0),
  'books_completed', (
    SELECT COUNT(*)::int FROM books WHERE user_id = :uid AND status = 'completed'
  ),
  'book_pages_sum', COALESCE((
    SELECT SUM(current_page)::int FROM books WHERE user_id = :uid
  ), 0),
  'tx_rows', COALESCE((
    SELECT json_agg(json_build_array(tx_date::text, tx_type, category, amount))
    FROM finance_transactions
    WHERE user_id = :uid AND tx_date >= :min_start AND tx_date <= :max_end
  ), '[]'::json),
  'budgets', COALESCE((
    SELECT json_agg(json_build_array(category, limit_amount))
    FROM finance_budgets WHERE user_id = :uid
  ), '[]'::json),
  'savings_total', COALESCE((
    SELECT SUM(current_amount)::float FROM finance_savings_goals WHERE user_id = :uid
  ), 0.0)
)
""")


def infer_metric_spec(
    title: str,
    metric_key: str | None,
    target_value: int | None,
    unit: str | None,
) -> tuple[str, int, str]:
    t = title.lower()
    mk = metric_key or ""
    tv = int(target_value or 1)
    u = unit or "sessions"

    if "km" in t or "distance" in t or "run, swim, or cycle" in t:
        return "cardio_km", (tv if mk == "cardio_km" and tv > 1 else 120), "km"
    if "1,200 minutes" in t or "20 hours" in t:
        return "focus_minutes", 1200, "mins"
    if "180 minutes" in t:
        return "focus_minutes", 180, "mins"
    if "deep work" in t and "session" in t:
        return "focus_sessions", (tv if tv > 1 else 40), "sessions"
    if "focus" in t and ("minute" in t or "hour" in t):
        return "focus_minutes", (tv if mk == "focus_minutes" and tv > 1 else 180), "mins"
    if "consistency" in t or "%" in t:
        return "habit_consistency_pct", (tv if mk == "habit_consistency_pct" and tv > 1 else 85), "%"
    if "45-day" in t or ("streak" in t and "21-day" not in t):
        return "habit_streak", (tv if tv > 1 else 45), "days"
    if "21 days" in t or ("habit" in t and "days" in t):
        return "habit_active_days", (tv if tv > 1 else 21), "days"
    if "page" in t:
        return "book_pages", (tv if tv > 1 else 75), "pages"
    if "book" in t:
        return "books_completed", (tv if tv > 1 else (3 if "3" in t else 2)), "books"
    if "budget" in t:
        return "budgets_within_limit", 100, "%"
    if "saving" in t or "₹" in t:
        return "savings_amount", (tv if tv > 1 else 50000), "INR"
    if "expense" in t:
        return "finance_days", (tv if tv > 1 else (60 if "60" in t else 6)), "days"
    if "12 weeks" in t or "active_weeks" == mk:
        return "active_weeks", 12, "weeks"
    if "16 workouts" in t or ("16" in t and "session" in t):
        return "fitness_sessions", 16, "sessions"
    if "36" in t and ("workout" in t or "cardio" in t):
        return "fitness_sessions", 36, "workouts"
    if "4 workout" in t or "4 strength" in t:
        return "fitness_sessions", 4, "sessions"
    if mk in (
        "fitness_sessions",
        "cardio_km",
        "focus_minutes",
        "focus_sessions",
        "habit_active_days",
        "habit_consistency_pct",
        "habit_streak",
        "book_pages",
        "books_completed",
        "finance_days",
        "budgets_within_limit",
        "savings_amount",
        "active_weeks",
    ):
        return mk, max(1, tv), u
    return "fitness_sessions", max(1, tv), u


def _collect_metrics(db: Session, user: User, now: datetime) -> dict:
    today = now.date()
    season = get_current_season_window(now)
    week_start = today - timedelta(days=today.weekday())
    month_start = today.replace(day=1)
    min_start = min(season.start_date, week_start, month_start)
    max_end = max(today, season.end_date)

    if is_postgres(db):
        min_dt = datetime.combine(min_start, datetime.min.time(), tzinfo=timezone.utc)
        max_dt = datetime.combine(max_end, datetime.max.time(), tzinfo=timezone.utc)
        raw = db.execute(
            _AGG_PG_SQL,
            {
                "uid": user.id,
                "min_start": min_start,
                "max_end": max_end,
                "min_start_dt": min_dt,
                "max_end_dt": max_dt,
            },
        ).scalar_one()
        fit_dates = [(date.fromisoformat(r[0][:10]), float(r[1] or 0.0)) for r in raw["fit_dates"]]
        focus_rows = [(date.fromisoformat(r[0][:10]), int(r[1] or 0)) for r in raw["focus_rows"]]
        habit_logs = [date.fromisoformat(d[:10]) for d in raw["habit_logs"]]
        daily_habits_count = int(raw["daily_habits_count"] or 0)
        max_habit_streak = int(raw["max_habit_streak"] or 0)
        books_completed = int(raw["books_completed"] or 0)
        book_pages_sum = int(raw["book_pages_sum"] or 0)
        tx_rows = [(date.fromisoformat(r[0][:10]), r[1], r[2], float(r[3] or 0.0)) for r in raw["tx_rows"]]
        budgets = [(r[0], float(r[1] or 0.0)) for r in raw["budgets"]]
        savings_total = float(raw["savings_total"] or 0.0)
    else:
        min_dt = datetime.combine(min_start, datetime.min.time(), tzinfo=timezone.utc)
        max_dt = datetime.combine(max_end, datetime.max.time(), tzinfo=timezone.utc)
        fit_dates = [
            (r[0], float(r[1] or 0.0))
            for r in db.query(FitnessSession.session_date, FitnessSession.distance_km)
            .filter(
                FitnessSession.user_id == user.id,
                FitnessSession.session_date >= min_start,
                FitnessSession.session_date <= max_end,
            )
            .all()
        ]
        focus_rows = [
            (r[0].date(), int(r[1] or 0))
            for r in db.query(FocusSession.completed_at, FocusSession.duration_min)
            .filter(
                FocusSession.user_id == user.id,
                FocusSession.completed_at >= min_dt,
                FocusSession.completed_at <= max_dt,
            )
            .all()
        ]
        habit_logs = [
            r[0]
            for r in db.query(HabitDailyLog.log_date)
            .filter(
                HabitDailyLog.user_id == user.id,
                HabitDailyLog.status == "done",
                HabitDailyLog.log_date >= min_start,
                HabitDailyLog.log_date <= max_end,
            )
            .all()
        ]
        daily_habits = db.query(OverviewHabit.cadence, OverviewHabit.streak_days).filter(OverviewHabit.user_id == user.id).all()
        daily_habits_count = sum(1 for c, _ in daily_habits if c == "daily")
        max_habit_streak = max([s for _, s in daily_habits] or [0])
        books = db.query(BookEntry.status, BookEntry.current_page).filter(BookEntry.user_id == user.id).all()
        books_completed = sum(1 for st, _ in books if st == "completed")
        book_pages_sum = sum(int(p or 0) for _, p in books)
        tx_rows = [
            (r[0], r[1], r[2], float(r[3] or 0.0))
            for r in db.query(
                FinanceTransaction.tx_date,
                FinanceTransaction.tx_type,
                FinanceTransaction.category,
                FinanceTransaction.amount,
            )
            .filter(
                FinanceTransaction.user_id == user.id,
                FinanceTransaction.tx_date >= min_start,
                FinanceTransaction.tx_date <= max_end,
            )
            .all()
        ]
        budgets = [
            (b[0], float(b[1] or 0.0))
            for b in db.query(FinanceBudget.category, FinanceBudget.limit_amount)
            .filter(FinanceBudget.user_id == user.id)
            .all()
        ]
        savings_total = sum(
            float(g[0] or 0.0)
            for g in db.query(FinanceSavingsGoal.current_amount).filter(FinanceSavingsGoal.user_id == user.id).all()
        )

    return {
        "today": today,
        "week_start": week_start,
        "month_start": month_start,
        "season": season,
        "fit_dates": fit_dates,
        "focus_rows": focus_rows,
        "habit_logs": habit_logs,
        "daily_habits_count": max(1, daily_habits_count),
        "habit_streak": max(int(user.profile.streak_days or 0), max_habit_streak),
        "books_completed": books_completed,
        "book_pages_sum": book_pages_sum,
        "tx_rows": tx_rows,
        "budgets": budgets,
        "savings_total": savings_total,
    }


def _compute_metric_value(metrics: dict, metric_key: str, win_start: date, win_end: date) -> int:
    today = metrics["today"]
    if metric_key == "fitness_sessions":
        return sum(1 for d, _ in metrics["fit_dates"] if win_start <= d <= win_end)
    if metric_key == "cardio_km":
        return int(round(sum(dist for d, dist in metrics["fit_dates"] if win_start <= d <= win_end)))
    if metric_key == "focus_minutes":
        return sum(dur for d, dur in metrics["focus_rows"] if win_start <= d <= win_end)
    if metric_key == "focus_sessions":
        return sum(1 for d, _ in metrics["focus_rows"] if win_start <= d <= win_end)
    if metric_key == "habit_active_days":
        return len({d for d in metrics["habit_logs"] if win_start <= d <= win_end})
    if metric_key == "habit_consistency_pct":
        done_in_win = sum(1 for d in metrics["habit_logs"] if win_start <= d <= win_end)
        if done_in_win == 0:
            return 0
        elapsed_days = max(1, min(7, (today - win_start).days + 1))
        denom = max(1, metrics["daily_habits_count"] * elapsed_days)
        return min(100, int(round((done_in_win / denom) * 100)))
    if metric_key == "habit_streak":
        return metrics["habit_streak"]
    if metric_key == "book_pages":
        return metrics["book_pages_sum"]
    if metric_key == "books_completed":
        return metrics["books_completed"]
    if metric_key == "finance_days":
        return len({d for d, _, _, _ in metrics["tx_rows"] if win_start <= d <= win_end})
    if metric_key == "budgets_within_limit":
        budgets = metrics["budgets"]
        month_expenses = [
            (cat, amt)
            for d, tt, cat, amt in metrics["tx_rows"]
            if win_start <= d <= win_end and tt == "expense"
        ]
        if not budgets or not month_expenses:
            return 0
        spent_by_cat: dict[str, float] = {}
        for cat, amt in month_expenses:
            spent_by_cat[cat.lower()] = spent_by_cat.get(cat.lower(), 0.0) + amt
        within = sum(1 for cat, lim in budgets if spent_by_cat.get(cat.lower(), 0.0) <= lim)
        return int(round((within / len(budgets)) * 100))
    if metric_key == "savings_amount":
        return int(round(metrics["savings_total"]))
    if metric_key == "active_weeks":
        active_dates = (
            [d for d, _ in metrics["fit_dates"] if win_start <= d <= win_end]
            + [d for d, _ in metrics["focus_rows"] if win_start <= d <= win_end]
            + [d for d in metrics["habit_logs"] if win_start <= d <= win_end]
        )
        return len({(d.isocalendar()[0], d.isocalendar()[1]) for d in active_dates})
    return 0


def evaluate_user_quests(
    db: Session,
    user: User,
    now: datetime | None = None,
    *,
    commit: bool = True,
) -> bool:
    """
    Automatically recalculates Weekly, Monthly, and Seasonal quest progress
    from real logged activities, granting or revoking XP cleanly on transitions.
    """
    ref_now = now or datetime.now(timezone.utc)
    season = get_current_season_window(ref_now)
    metrics = _collect_metrics(db, user, ref_now)
    changed = False

    quests = db.query(QuestItem).filter(QuestItem.user_id == user.id).all()
    seasonal_tasks = (
        db.query(SeasonalTask)
        .filter(SeasonalTask.user_id == user.id, SeasonalTask.season_code == season.code)
        .all()
    )

    for q in quests:
        mk, tv, unit = infer_metric_spec(q.title, q.metric_key, q.target_value, q.unit)
        if q.metric_key != mk or q.target_value != tv or q.unit != unit:
            q.metric_key = mk
            q.target_value = tv
            q.unit = unit
            changed = True

        if q.cadence == "monthly":
            w_start, w_end = metrics["month_start"], metrics["today"]
        else:
            w_start, w_end = metrics["week_start"], metrics["today"]

        cur_val = _compute_metric_value(metrics, mk, w_start, w_end)
        should_complete = cur_val >= tv
        if q.current_value != cur_val:
            q.current_value = cur_val
            changed = True
        if should_complete != q.completed:
            q.completed = should_complete
            q.completed_at = ref_now if should_complete else None
            if should_complete:
                grant_xp_with_guardrails(
                    db,
                    user,
                    source_type="quest",
                    source_ref_id=q.id,
                    requested_xp=q.xp_reward,
                    attribute_key=q.attribute_key,
                    attribute_delta=2,
                    event_date=metrics["today"],
                )
            else:
                revoke_xp_event(
                    db,
                    user,
                    xp_amount=q.xp_reward,
                    attribute_key=q.attribute_key,
                    attribute_delta=2,
                    source_type="quest",
                    source_ref_id=q.id,
                )
            changed = True

    for t in seasonal_tasks:
        mk, tv, unit = infer_metric_spec(t.title, getattr(t, "metric_key", None), t.target_value, t.unit)
        if t.metric_key != mk or t.target_value != tv or t.unit != unit:
            t.metric_key = mk
            t.target_value = tv
            t.unit = unit
            changed = True

        cur_val = _compute_metric_value(metrics, mk, season.start_date, season.end_date)
        should_complete = cur_val >= tv
        if t.current_value != cur_val:
            t.current_value = cur_val
            changed = True
        if should_complete != t.completed:
            t.completed = should_complete
            t.completed_at = ref_now if should_complete else None
            if should_complete:
                grant_xp_with_guardrails(
                    db,
                    user,
                    source_type="seasonal_task",
                    source_ref_id=t.id,
                    requested_xp=t.xp_reward,
                    attribute_key=t.attribute_key,
                    attribute_delta=3,
                    event_date=metrics["today"],
                )
            else:
                revoke_xp_event(
                    db,
                    user,
                    xp_amount=t.xp_reward,
                    attribute_key=t.attribute_key,
                    attribute_delta=3,
                    source_type="seasonal_task",
                    source_ref_id=t.id,
                )
            changed = True

    if changed and commit:
        db.commit()
        invalidate_user_cache(
            db,
            user.id,
            include_tasks=True,
            slots=("quests", "overview", "reports:weekly", "reports:monthly"),
        )
    return changed
