import json
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy.orm import Session
from app.api.deps import hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response, serialize_hydration
from app.api.routes.finance import _FINANCE_SEEDED, _ensure_finance_defaults
from app.api.routes.fitness import _FITNESS_SEEDED, _ensure_fitness_defaults
from app.api.routes.friends import _build_friends_payload, _friend_summary_card_from_row
from app.api.routes.lifestyle import HeatmapCellOut, LifestyleHabitOut, LifestyleSummaryOut, _build_lifestyle_summary
from app.api.routes.overview import _build_dashboard
from app.api.routes.productivity import _serialize_productivity
from app.api.routes.quests import _QUESTS_SEEDED, _ensure_quests, _serialize_quests
from app.core.progression import FINANCE_DAILY_XP_CAP, get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.schemas.user import OverviewDashboardOut, OverviewHabitOut, SeasonalTaskOut
from app.services.pg_fast_queries import fetch_bootstrap_json
from app.services.quest_tracker import evaluate_user_quests
from app.services.response_cache import cache_set, is_postgres

router = APIRouter(prefix="/bootstrap", tags=["Workspace Bootstrap"])


@router.get("")
def get_workspace_bootstrap(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    """Hydrates and loads all core workspace tabs in a single DB roundtrip on PostgreSQL."""
    cached = get_fast_cached_response(db, identity, x_device_id, "bootstrap")
    if cached is not None:
        return cached

    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db, require_active=False)
    now = datetime.now(timezone.utc)
    if not user.is_active:
        hydration = serialize_hydration(db, user, now, task_counts=(0, 0))
        return {
            "overview": OverviewDashboardOut(
                hydration=hydration,
                habits=[],
                seasonal_tasks=[],
                today_xp_earned=0,
                finance_daily_xp_cap=FINANCE_DAILY_XP_CAP,
            ),
        }
    today = now.date()
    today_iso = today.isoformat()
    start_day = today - timedelta(days=27)
    season = get_current_season_window(now)
    user_id = user.id
    bind_key = (str(db.get_bind().url), user_id)

    if not is_postgres(db):
        overview = _build_dashboard(db, user, now)
        lifestyle = _build_lifestyle_summary(db, user, now)
        from app.api.routes.fitness import _serialize_fitness
        from app.api.routes.finance import _serialize_finance

        return {
            "overview": overview,
            "lifestyle": lifestyle,
            "fitness": _serialize_fitness(db, user),
            "finance": _serialize_finance(db, user),
            "productivity": _serialize_productivity(db, user),
            "quests": _serialize_quests(db, user),
            "friends": _build_friends_payload(db, user_id),
        }

    raw = fetch_bootstrap_json(db, user_id, season.code, start_day, today)

    # Seed any brand-new user defaults once if still missing
    needs_refetch = False
    if not raw["fitness_routines"] or not raw["fitness_dist_opts"] or not raw["fitness_gears"]:
        if _ensure_fitness_defaults(db, user_id):
            needs_refetch = True
    else:
        _FITNESS_SEEDED.add(bind_key)

    if not raw["finance_accounts"]:
        if _ensure_finance_defaults(db, user_id):
            needs_refetch = True
    else:
        _FINANCE_SEEDED.add(bind_key)

    quests_cadences = {q.get("cadence") for q in raw["quests"]}
    if "weekly" not in quests_cadences or "monthly" not in quests_cadences:
        _ensure_quests(db, user_id)
        needs_refetch = True
    else:
        _QUESTS_SEEDED.add(bind_key)

    if needs_refetch:
        db.commit()
        raw = fetch_bootstrap_json(db, user_id, season.code, start_day, today)
        _FITNESS_SEEDED.add(bind_key)
        _FINANCE_SEEDED.add(bind_key)
        _QUESTS_SEEDED.add(bind_key)

    if evaluate_user_quests(db, user, now, commit=True):
        raw = fetch_bootstrap_json(db, user_id, season.code, start_day, today)

    raw_tasks = raw["tasks"]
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
        for t in raw_tasks
    ]
    tasks_total = len(tasks_out)
    tasks_completed = sum(1 for t in tasks_out if t.completed)
    hydration = serialize_hydration(db, user, now, task_counts=(tasks_total, tasks_completed))

    raw_habits = raw["habits"]
    overview_habits = [
        OverviewHabitOut(
            id=h["id"],
            title=h["title"],
            category=h["category"],
            xp_reward=h["xp_reward"],
            attribute_key=h["attribute_key"],
            completed_today=(str(h.get("completed_on") or "")[:10] == today_iso),
            streak_days=h["streak_days"],
        )
        for h in raw_habits
    ]
    overview = cache_set(
        db,
        "resp",
        (user_id, "overview"),
        OverviewDashboardOut(
            hydration=hydration,
            habits=overview_habits,
            seasonal_tasks=tasks_out,
            today_xp_earned=max(0, int(raw.get("today_xp") or 0)),
            finance_daily_xp_cap=FINANCE_DAILY_XP_CAP,
        ),
    )

    life_habits: list[LifestyleHabitOut] = []
    daily_count = 0
    for h in raw_habits:
        if h["cadence"] == "daily":
            daily_count += 1
        st: Literal["todo", "done", "skipped"] = "todo"
        if str(h.get("completed_on") or "")[:10] == today_iso:
            st = "done"
        elif str(h.get("skipped_on") or "")[:10] == today_iso:
            st = "skipped"
        life_habits.append(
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
    denom = max(1, daily_count or len(life_habits))
    heatmap = []
    for offset in range(28):
        d = start_day + timedelta(days=offset)
        done_n = by_day.get(d, 0)
        heatmap.append(HeatmapCellOut(date=d, completed=done_n, total=denom, ratio=round(min(1.0, done_n / denom), 2)))
    avg_pct = int(round((sum(c.ratio for c in heatmap) / len(heatmap)) * 100)) if heatmap else 0
    lifestyle = cache_set(
        db,
        "resp",
        (user_id, "lifestyle"),
        LifestyleSummaryOut(
            hydration=hydration,
            habits=life_habits,
            heatmap_28d=heatmap,
            avg_consistency_pct=avg_pct,
        ),
    )

    fitness = cache_set(
        db,
        "resp",
        (user_id, "fitness"),
        {
            "hydration": hydration,
            "sessions": [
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
                for s in raw["fitness_sessions"]
            ],
            "routines": [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "split": r["split"],
                    "target_minutes": r["target_minutes"],
                    "exercises": json.loads(r.get("exercises_json") or "[]"),
                }
                for r in raw["fitness_routines"]
            ],
            "pbs": raw["fitness_pbs"],
            "goals": raw["fitness_goals"],
            "gears": raw["fitness_gears"],
            "races": [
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
                for rc in raw["fitness_races"]
            ],
            "run_distance_options": [o["label"] for o in raw["fitness_dist_opts"] if o["category"] == "run"],
            "swim_distance_options": [o["label"] for o in raw["fitness_dist_opts"] if o["category"] == "swim"],
        },
    )

    finance = cache_set(
        db,
        "resp",
        (user_id, "finance"),
        {
            "hydration": hydration,
            "daily_xp_cap": FINANCE_DAILY_XP_CAP,
            "accounts": raw["finance_accounts"],
            "transactions": [
                {
                    "id": t["id"],
                    "tx_type": t["tx_type"],
                    "amount": t["amount"],
                    "category": t["category"],
                    "account_id": t["account_id"],
                    "to_account_id": t["to_account_id"],
                    "tx_date": str(t["tx_date"])[:10],
                    "notes": t["notes"],
                    "comments": t["comments"],
                    "is_recurring": t["is_recurring"],
                    "xp_awarded": t["xp_awarded"],
                }
                for t in raw["finance_transactions"]
            ],
            "budgets": raw["finance_budgets"],
            "savings_goals": [
                {
                    "id": g["id"],
                    "title": g["title"],
                    "target_amount": g["target_amount"],
                    "current_amount": g["current_amount"],
                    "target_date": str(g["target_date"])[:10] if g.get("target_date") else None,
                }
                for g in raw["finance_goals"]
            ],
            "investments": [
                {
                    "id": inv["id"],
                    "name": inv["name"],
                    "asset_class": inv["asset_class"],
                    "platform": inv["platform"],
                    "scheme_code": inv["scheme_code"],
                    "symbol_source": inv["symbol_source"],
                    "units": inv["units"],
                    "baseline_price": inv["baseline_price"],
                    "latest_nav": inv["latest_nav"],
                    "nav_date": inv["nav_date"],
                    "invested_amount": inv["invested_amount"],
                    "current_value": inv["current_value"],
                    "notes": inv["notes"],
                }
                for inv in raw["finance_investments"]
            ],
        },
    )

    productivity = cache_set(
        db,
        "resp",
        (user_id, "productivity"),
        {
            "hydration": hydration,
            "sessions": [
                {
                    "id": s["id"],
                    "task_title": s["task_title"],
                    "category": s["category"],
                    "duration_min": s["duration_min"],
                    "xp_earned": s["xp_earned"],
                    "completed_at": str(s["completed_at"]),
                }
                for s in raw["focus_sessions"]
            ],
            "todos": [
                {
                    "id": t["id"],
                    "title": t["title"],
                    "priority": t["priority"],
                    "due_label": t["due_label"],
                    "status": t["status"],
                }
                for t in raw["todo_tasks"]
            ],
            "books": [
                {
                    "id": b["id"],
                    "title": b["title"],
                    "author": b["author"],
                    "total_pages": b["total_pages"],
                    "current_page": b["current_page"],
                    "status": b["status"],
                }
                for b in raw["books"]
            ],
        },
    )

    quests = cache_set(
        db,
        "resp",
        (user_id, "quests"),
        {
            "hydration": hydration,
            "quests": [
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
            ],
            "seasonal_tasks": tasks_out,
        },
    )

    friends_list = []
    incoming = []
    outgoing = []
    for row in raw["friends"]:
        card = _friend_summary_card_from_row(row)
        if row["status"] == "accepted":
            friends_list.append(card)
        elif row["addressee_id"] == user_id:
            incoming.append(card)
        else:
            outgoing.append(card)
    friends = cache_set(
        db,
        "resp",
        (user_id, "friends"),
        {
            "friends": friends_list,
            "incoming_requests": incoming,
            "outgoing_requests": outgoing,
        },
    )

    return cache_set(
        db,
        "resp",
        (user_id, "bootstrap"),
        {
            "overview": overview,
            "lifestyle": lifestyle,
            "fitness": fitness,
            "finance": finance,
            "productivity": productivity,
            "quests": quests,
            "friends": friends,
        },
    )
