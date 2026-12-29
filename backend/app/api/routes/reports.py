from datetime import date, datetime, timedelta, timezone
from typing import Literal
from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy.orm import Session
from app.api.deps import hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response, serialize_hydration
from app.core.progression import get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.modules import (
    FinanceAccount,
    FinanceInvestment,
    FinanceTransaction,
    FitnessSession,
    FocusSession,
)
from app.models.season import HabitDailyLog, XpLedgerEvent
from app.services.pg_fast_queries import fetch_reports_json
from app.services.response_cache import cache_set, is_postgres, run_parallel_queries

router = APIRouter(prefix="/reports", tags=["Reports & Self-Comparison"])


def _fetch_all_report_data(db: Session, user_id: str, min_start: date, max_end: date):
    """Loads all 7 reporting queries in a single parallel wave."""
    start_dt = datetime.combine(min_start, datetime.min.time(), tzinfo=timezone.utc)
    end_dt = datetime.combine(max_end, datetime.max.time(), tzinfo=timezone.utc)

    results = run_parallel_queries(
        db,
        lambda s: s.query(XpLedgerEvent.event_date, XpLedgerEvent.xp_delta)
        .filter(
            XpLedgerEvent.user_id == user_id,
            XpLedgerEvent.event_date >= min_start,
            XpLedgerEvent.event_date <= max_end,
        )
        .all(),
        lambda s: s.query(HabitDailyLog.log_date)
        .filter(
            HabitDailyLog.user_id == user_id,
            HabitDailyLog.log_date >= min_start,
            HabitDailyLog.log_date <= max_end,
            HabitDailyLog.status == "done",
        )
        .all(),
        lambda s: s.query(FitnessSession.session_date, FitnessSession.total_volume_kg, FitnessSession.distance_km)
        .filter(
            FitnessSession.user_id == user_id,
            FitnessSession.session_date >= min_start,
            FitnessSession.session_date <= max_end,
        )
        .all(),
        lambda s: s.query(FocusSession.completed_at, FocusSession.duration_min)
        .filter(
            FocusSession.user_id == user_id,
            FocusSession.completed_at >= start_dt,
            FocusSession.completed_at <= end_dt,
        )
        .all(),
        lambda s: s.query(FinanceTransaction.tx_date, FinanceTransaction.tx_type, FinanceTransaction.amount)
        .filter(
            FinanceTransaction.user_id == user_id,
            FinanceTransaction.tx_date >= min_start,
            FinanceTransaction.tx_date <= max_end,
        )
        .all(),
        lambda s: s.query(FinanceInvestment.invested_amount, FinanceInvestment.current_value)
        .filter(FinanceInvestment.user_id == user_id)
        .all(),
        lambda s: s.query(FinanceAccount.group_type, FinanceAccount.balance)
        .filter(FinanceAccount.user_id == user_id)
        .all(),
    )
    return tuple(results[:5]), results[5], results[6]


def _aggregate_range(window_data, start_d: date, end_d: date) -> dict:
    xp_rows, habit_rows, fit_rows, focus_rows, tx_rows = window_data
    total_xp = sum(xp for d, xp in xp_rows if start_d <= d <= end_d)
    habit_done = sum(1 for (d,) in habit_rows if start_d <= d <= end_d)

    fit_slice = [(vol, dist) for d, vol, dist in fit_rows if start_d <= d <= end_d]
    workout_volume_kg = sum(vol for vol, _ in fit_slice)
    distance_km = round(sum(dist for _, dist in fit_slice), 1)
    fitness_count = len(fit_slice)

    focus_minutes = sum(
        dur
        for dt, dur in focus_rows
        if start_d <= dt.date() <= end_d
    )
    inflow = sum(amt for d, ttype, amt in tx_rows if start_d <= d <= end_d and ttype == "income")
    outflow = sum(amt for d, ttype, amt in tx_rows if start_d <= d <= end_d and ttype == "expense")

    return {
        "xp": max(0, total_xp),
        "habits_completed": habit_done,
        "focus_minutes": focus_minutes,
        "fitness_sessions": fitness_count,
        "workout_volume_kg": workout_volume_kg,
        "distance_km": distance_km,
        "inflow": round(inflow, 2),
        "outflow": round(outflow, 2),
        "net_saved": round(inflow - outflow, 2),
    }


@router.get("")
def get_self_comparison_report(
    request: Request,
    period: Literal["weekly", "monthly"] = Query(default="weekly"),
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    """Self-comparison strictly vs previous week or previous month (no multi-user ranking)."""
    slot = f"reports:{period}"
    cached = get_fast_cached_response(db, identity, x_device_id, slot)
    if cached is not None:
        return cached
    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)

    today = datetime.now(timezone.utc).date()
    ranges: list[tuple[str, date, date]] = []
    if period == "weekly":
        cur_start = today - timedelta(days=6)
        cur_end = today
        prev_start = cur_start - timedelta(days=7)
        prev_end = cur_start - timedelta(days=1)
        prev_label = "previous week"
        for i in range(7):
            d = cur_start + timedelta(days=i)
            ranges.append((d.strftime("%a"), d, d))
    else:
        cur_start = today.replace(day=1)
        cur_end = today
        prev_end = cur_start - timedelta(days=1)
        prev_start = prev_end.replace(day=1)
        prev_label = prev_start.strftime("%b %Y")
        cursor = cur_start
        wk = 1
        while cursor <= cur_end:
            wk_end = min(cur_end, cursor + timedelta(days=6))
            ranges.append((f"W{wk}", cursor, wk_end))
            cursor = wk_end + timedelta(days=1)
            wk += 1

    task_counts: tuple[int, int] | None = None
    if is_postgres(db):
        season = get_current_season_window(datetime.now(timezone.utc))
        raw = fetch_reports_json(db, user.id, season.code, min(prev_start, cur_start), cur_end)
        xp_rows = [(date.fromisoformat(r[0][:10]), int(r[1])) for r in raw["xp_rows"]]
        habit_rows = [(date.fromisoformat(r[:10]),) for r in raw["habit_rows"]]
        fit_rows = [(date.fromisoformat(r[0][:10]), int(r[1]), float(r[2])) for r in raw["fit_rows"]]
        focus_rows = [(datetime.fromisoformat(str(r[0]).replace("Z", "+00:00")), int(r[1])) for r in raw["focus_rows"]]
        tx_rows = [(date.fromisoformat(r[0][:10]), r[1], float(r[2])) for r in raw["tx_rows"]]
        investments = [(float(r[0]), float(r[1])) for r in raw["investments"]]
        accounts = [(r[0], float(r[1])) for r in raw["accounts"]]
        tc = raw.get("task_counts")
        if isinstance(tc, list) and len(tc) == 2:
            task_counts = (int(tc[0] or 0), int(tc[1] or 0))
        window_data = (xp_rows, habit_rows, fit_rows, focus_rows, tx_rows)
    else:
        window_data, investments, accounts = _fetch_all_report_data(
            db, user.id, min(prev_start, cur_start), cur_end
        )

    buckets = []
    for label, b_start, b_end in ranges:
        m = _aggregate_range(window_data, b_start, b_end)
        buckets.append({
            "label": label,
            "xp": m["xp"],
            "inflow": m["inflow"],
            "outflow": m["outflow"],
        })

    current_metrics = _aggregate_range(window_data, cur_start, cur_end)
    previous_metrics = _aggregate_range(window_data, prev_start, prev_end)

    inv_invested = round(sum(inv for inv, _ in investments), 2)
    inv_value = round(sum(cur for _, cur in investments), 2)
    inv_pnl = round(inv_value - inv_invested, 2)
    inv_pnl_pct = round((inv_pnl / inv_invested * 100.0) if inv_invested > 0 else 0.0, 2)
    liquid_balance = round(sum(bal for g, bal in accounts if g == "bank"), 2)
    debt_balance = round(sum(bal for g, bal in accounts if g in ("credit_card", "loan")), 2)

    result = {
        "hydration": serialize_hydration(db, user, task_counts=task_counts),
        "period": period,
        "comparison_label": f"vs {prev_label}",
        "current": current_metrics,
        "previous": previous_metrics,
        "series": buckets,
        "finance_snapshot": {
            "total_invested": inv_invested,
            "portfolio_value": inv_value,
            "portfolio_pnl": inv_pnl,
            "portfolio_pnl_pct": inv_pnl_pct,
            "liquid_balance": liquid_balance,
            "net_worth": round(liquid_balance + inv_value - debt_balance, 2),
            "holdings_count": len(investments),
        },
    }
    return cache_set(db, "resp", (user.id, slot), result)
