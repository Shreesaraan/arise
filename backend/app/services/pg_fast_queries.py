from datetime import date, datetime, timedelta, timezone
from sqlalchemy import text
from sqlalchemy.orm import Session


_OVERVIEW_SQL = text("""
SELECT json_build_object(
  'habits', COALESCE((
    SELECT json_agg(row_to_json(h) ORDER BY h.created_at ASC)
    FROM (
      SELECT id, title, category, xp_reward, attribute_key, completed_on, streak_days, created_at
      FROM overview_habits WHERE user_id = :uid
    ) h
  ), '[]'::json),
  'tasks', COALESCE((
    SELECT json_agg(row_to_json(t) ORDER BY t.created_at ASC)
    FROM (
      SELECT id, season_code, title, category, metric_key, target_value, current_value, unit, xp_reward, attribute_key, completed, created_at
      FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
    ) t
  ), '[]'::json),
  'today_xp', COALESCE((
    SELECT SUM(xp_delta)::int FROM xp_ledger_events WHERE user_id = :uid AND event_date = :today
  ), 0)
)
""")


_LIFESTYLE_SQL = text("""
SELECT json_build_object(
  'habits', COALESCE((
    SELECT json_agg(row_to_json(h) ORDER BY h.created_at ASC)
    FROM (
      SELECT id, title, category, difficulty, cadence, frequency, target_value, unit, time_of_day, xp_reward, attribute_key, completed_on, skipped_on, streak_days, created_at
      FROM overview_habits WHERE user_id = :uid
    ) h
  ), '[]'::json),
  'log_counts', COALESCE((
    SELECT json_agg(row_to_json(l))
    FROM (
      SELECT log_date::text AS log_date, COUNT(*)::int AS cnt
      FROM habit_daily_logs
      WHERE user_id = :uid AND status = 'done' AND log_date >= :start_day AND log_date <= :today
      GROUP BY log_date
    ) l
  ), '[]'::json),
  'task_counts', (
    SELECT json_build_array(
      COUNT(*)::int,
      COALESCE(SUM(CASE WHEN completed THEN 1 ELSE 0 END), 0)::int
    )
    FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
  )
)
""")


_FITNESS_SQL = text("""
SELECT json_build_object(
  'sessions', COALESCE((
    SELECT json_agg(row_to_json(s) ORDER BY s.session_date DESC, s.created_at DESC)
    FROM (
      SELECT id, category, title, session_date::text AS session_date, duration_text, duration_min,
             subtype, environment, swim_style, distance_label, distance_km, pace,
             avg_speed_kmh, max_speed_kmh, split, routine_name, gear_name,
             exercises_json, total_volume_kg, xp_earned, created_at
      FROM fitness_sessions WHERE user_id = :uid
    ) s
  ), '[]'::json),
  'routines', COALESCE((
    SELECT json_agg(row_to_json(r))
    FROM (
      SELECT id, name, split, target_minutes, exercises_json
      FROM fitness_routines WHERE user_id = :uid
    ) r
  ), '[]'::json),
  'pbs', COALESCE((
    SELECT json_agg(row_to_json(p))
    FROM (
      SELECT id, category, metric_label, value, auto_calculated
      FROM fitness_pbs WHERE user_id = :uid
    ) p
  ), '[]'::json),
  'goals', COALESCE((
    SELECT json_agg(row_to_json(g))
    FROM (
      SELECT id, category, metric_label, target_value
      FROM fitness_goals WHERE user_id = :uid
    ) g
  ), '[]'::json),
  'gears', COALESCE((
    SELECT json_agg(row_to_json(gr))
    FROM (
      SELECT id, category, name, usage, max_usage, unit
      FROM fitness_gears WHERE user_id = :uid
    ) gr
  ), '[]'::json),
  'races', COALESCE((
    SELECT json_agg(row_to_json(rc) ORDER BY rc.race_date DESC)
    FROM (
      SELECT id, category, status, race_date::text AS race_date, race_name, location, distance, pace, timing
      FROM fitness_races WHERE user_id = :uid
    ) rc
  ), '[]'::json),
  'dist_opts', COALESCE((
    SELECT json_agg(row_to_json(d))
    FROM (
      SELECT category, label FROM fitness_distance_options WHERE user_id = :uid
    ) d
  ), '[]'::json),
  'task_counts', (
    SELECT json_build_array(
      COUNT(*)::int,
      COALESCE(SUM(CASE WHEN completed THEN 1 ELSE 0 END), 0)::int
    )
    FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
  )
)
""")


_FINANCE_SQL = text("""
SELECT json_build_object(
  'accounts', COALESCE((
    SELECT json_agg(row_to_json(a))
    FROM (
      SELECT id, name, group_type, institution, last4, balance, credit_limit, is_primary
      FROM finance_accounts WHERE user_id = :uid
    ) a
  ), '[]'::json),
  'transactions', COALESCE((
    SELECT json_agg(row_to_json(t) ORDER BY t.tx_date DESC, t.created_at DESC)
    FROM (
      SELECT id, tx_type, amount, category, account_id, to_account_id, tx_date::text AS tx_date,
             notes, comments, is_recurring, xp_awarded, created_at
      FROM finance_transactions WHERE user_id = :uid
    ) t
  ), '[]'::json),
  'budgets', COALESCE((
    SELECT json_agg(row_to_json(b))
    FROM (
      SELECT id, category, limit_amount FROM finance_budgets WHERE user_id = :uid
    ) b
  ), '[]'::json),
  'goals', COALESCE((
    SELECT json_agg(row_to_json(g))
    FROM (
      SELECT id, title, target_amount, current_amount, target_date::text AS target_date
      FROM finance_savings_goals WHERE user_id = :uid
    ) g
  ), '[]'::json),
  'investments', COALESCE((
    SELECT json_agg(row_to_json(i) ORDER BY i.created_at DESC)
    FROM (
      SELECT id, name, asset_class, platform, scheme_code, symbol_source, units,
             baseline_price, latest_nav, nav_date, invested_amount, current_value, notes, created_at
      FROM finance_investments WHERE user_id = :uid
    ) i
  ), '[]'::json),
  'task_counts', (
    SELECT json_build_array(
      COUNT(*)::int,
      COALESCE(SUM(CASE WHEN completed THEN 1 ELSE 0 END), 0)::int
    )
    FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
  )
)
""")


_PRODUCTIVITY_SQL = text("""
SELECT json_build_object(
  'sessions', COALESCE((
    SELECT json_agg(row_to_json(s) ORDER BY s.completed_at DESC)
    FROM (
      SELECT id, task_title, category, duration_min, xp_earned, completed_at
      FROM focus_sessions WHERE user_id = :uid
    ) s
  ), '[]'::json),
  'todos', COALESCE((
    SELECT json_agg(row_to_json(t) ORDER BY t.created_at DESC)
    FROM (
      SELECT id, title, priority, due_label, status, created_at
      FROM todo_tasks WHERE user_id = :uid
    ) t
  ), '[]'::json),
  'books', COALESCE((
    SELECT json_agg(row_to_json(b) ORDER BY b.created_at DESC)
    FROM (
      SELECT id, title, author, total_pages, current_page, status, created_at
      FROM books WHERE user_id = :uid
    ) b
  ), '[]'::json),
  'task_counts', (
    SELECT json_build_array(
      COUNT(*)::int,
      COALESCE(SUM(CASE WHEN completed THEN 1 ELSE 0 END), 0)::int
    )
    FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
  )
)
""")


_QUESTS_SQL = text("""
SELECT json_build_object(
  'quests', COALESCE((
    SELECT json_agg(row_to_json(q) ORDER BY q.created_at ASC)
    FROM (
      SELECT id, title, cadence, metric_key, target_value, current_value, unit, difficulty_rank, xp_reward, attribute_key, completed, created_at
      FROM quests WHERE user_id = :uid
    ) q
  ), '[]'::json),
  'seasonal_tasks', COALESCE((
    SELECT json_agg(row_to_json(t) ORDER BY t.created_at ASC)
    FROM (
      SELECT id, season_code, title, category, metric_key, target_value, current_value, unit, xp_reward, attribute_key, completed, created_at
      FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
    ) t
  ), '[]'::json),
  'task_counts', (
    SELECT json_build_array(
      COUNT(*)::int,
      COALESCE(SUM(CASE WHEN completed THEN 1 ELSE 0 END), 0)::int
    )
    FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
  )
)
""")


_REPORTS_SQL = text("""
SELECT json_build_object(
  'xp_rows', COALESCE((
    SELECT json_agg(json_build_array(event_date::text, xp_delta))
    FROM xp_ledger_events
    WHERE user_id = :uid AND event_date >= :min_start AND event_date <= :max_end
  ), '[]'::json),
  'habit_rows', COALESCE((
    SELECT json_agg(log_date::text)
    FROM habit_daily_logs
    WHERE user_id = :uid AND status = 'done' AND log_date >= :min_start AND log_date <= :max_end
  ), '[]'::json),
  'fit_rows', COALESCE((
    SELECT json_agg(json_build_array(session_date::text, total_volume_kg, distance_km))
    FROM fitness_sessions
    WHERE user_id = :uid AND session_date >= :min_start AND session_date <= :max_end
  ), '[]'::json),
  'focus_rows', COALESCE((
    SELECT json_agg(json_build_array(completed_at::text, duration_min))
    FROM focus_sessions
    WHERE user_id = :uid AND completed_at >= :start_dt AND completed_at <= :end_dt
  ), '[]'::json),
  'tx_rows', COALESCE((
    SELECT json_agg(json_build_array(tx_date::text, tx_type, amount))
    FROM finance_transactions
    WHERE user_id = :uid AND tx_date >= :min_start AND tx_date <= :max_end
  ), '[]'::json),
  'investments', COALESCE((
    SELECT json_agg(json_build_array(invested_amount, current_value))
    FROM finance_investments WHERE user_id = :uid
  ), '[]'::json),
  'accounts', COALESCE((
    SELECT json_agg(json_build_array(group_type, balance))
    FROM finance_accounts WHERE user_id = :uid
  ), '[]'::json),
  'task_counts', (
    SELECT json_build_array(
      COUNT(*)::int,
      COALESCE(SUM(CASE WHEN completed THEN 1 ELSE 0 END), 0)::int
    )
    FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
  )
)
""")


_FRIENDS_SQL = text("""
SELECT COALESCE(json_agg(row_to_json(c) ORDER BY c.updated_at DESC), '[]'::json)
FROM (
  SELECT fc.id AS connection_id, fc.requester_id, fc.addressee_id, fc.status, fc.updated_at,
         p.user_id, p.name, p.user_id_tag, p.handle, p.city, p.dob::text AS dob,
         p.avatar_url, p.class_archetype, p.xp, p.season_xp, p.streak_days
  FROM friend_connections fc
  JOIN user_profiles p
    ON p.user_id = CASE WHEN fc.requester_id = :uid THEN fc.addressee_id ELSE fc.requester_id END
  JOIN users u ON u.id = p.user_id AND u.is_active = TRUE
  WHERE fc.requester_id = :uid OR fc.addressee_id = :uid
) c
""")


def fetch_overview_json(db: Session, user_id: str, season_code: str, today: date) -> dict:
    return db.execute(
        _OVERVIEW_SQL, {"uid": user_id, "scode": season_code, "today": today}
    ).scalar_one()


def fetch_lifestyle_json(db: Session, user_id: str, season_code: str, start_day: date, today: date) -> dict:
    return db.execute(
        _LIFESTYLE_SQL,
        {"uid": user_id, "scode": season_code, "start_day": start_day, "today": today},
    ).scalar_one()


def fetch_fitness_json(db: Session, user_id: str, season_code: str) -> dict:
    return db.execute(
        _FITNESS_SQL, {"uid": user_id, "scode": season_code}
    ).scalar_one()


def fetch_finance_json(db: Session, user_id: str, season_code: str) -> dict:
    return db.execute(
        _FINANCE_SQL, {"uid": user_id, "scode": season_code}
    ).scalar_one()


def fetch_productivity_json(db: Session, user_id: str, season_code: str) -> dict:
    return db.execute(
        _PRODUCTIVITY_SQL, {"uid": user_id, "scode": season_code}
    ).scalar_one()


def fetch_quests_json(db: Session, user_id: str, season_code: str) -> dict:
    return db.execute(
        _QUESTS_SQL, {"uid": user_id, "scode": season_code}
    ).scalar_one()


def fetch_reports_json(
    db: Session,
    user_id: str,
    season_code: str,
    min_start: date,
    max_end: date,
) -> dict:
    start_dt = datetime.combine(min_start, datetime.min.time(), tzinfo=timezone.utc)
    end_dt = datetime.combine(max_end, datetime.max.time(), tzinfo=timezone.utc)
    return db.execute(
        _REPORTS_SQL,
        {
            "uid": user_id,
            "scode": season_code,
            "min_start": min_start,
            "max_end": max_end,
            "start_dt": start_dt,
            "end_dt": end_dt,
        },
    ).scalar_one()


def fetch_friends_json(db: Session, user_id: str) -> list[dict]:
    return db.execute(_FRIENDS_SQL, {"uid": user_id}).scalar_one()


_BOOTSTRAP_SQL = text("""
SELECT json_build_object(
  'today_xp', COALESCE((
    SELECT SUM(xp_delta)::int FROM xp_ledger_events WHERE user_id = :uid AND event_date = :today
  ), 0),
  'tasks', COALESCE((
    SELECT json_agg(row_to_json(t) ORDER BY t.created_at ASC)
    FROM (
      SELECT id, season_code, title, category, metric_key, target_value, current_value, unit, xp_reward, attribute_key, completed, created_at
      FROM seasonal_tasks WHERE user_id = :uid AND season_code = :scode
    ) t
  ), '[]'::json),
  'habits', COALESCE((
    SELECT json_agg(row_to_json(h) ORDER BY h.created_at ASC)
    FROM (
      SELECT id, title, category, difficulty, cadence, frequency, target_value, unit, time_of_day, xp_reward, attribute_key, completed_on::text AS completed_on, skipped_on::text AS skipped_on, streak_days, created_at
      FROM overview_habits WHERE user_id = :uid
    ) h
  ), '[]'::json),
  'log_counts', COALESCE((
    SELECT json_agg(row_to_json(l))
    FROM (
      SELECT log_date::text AS log_date, COUNT(*)::int AS cnt
      FROM habit_daily_logs
      WHERE user_id = :uid AND status = 'done' AND log_date >= :start_day AND log_date <= :today
      GROUP BY log_date
    ) l
  ), '[]'::json),
  'fitness_sessions', COALESCE((
    SELECT json_agg(row_to_json(s) ORDER BY s.session_date DESC, s.created_at DESC)
    FROM (
      SELECT id, category, title, session_date::text AS session_date, duration_text, duration_min,
             subtype, environment, swim_style, distance_label, distance_km, pace,
             avg_speed_kmh, max_speed_kmh, split, routine_name, gear_name,
             exercises_json, total_volume_kg, xp_earned, created_at
      FROM fitness_sessions WHERE user_id = :uid
    ) s
  ), '[]'::json),
  'fitness_routines', COALESCE((
    SELECT json_agg(row_to_json(r))
    FROM (
      SELECT id, name, split, target_minutes, exercises_json
      FROM fitness_routines WHERE user_id = :uid
    ) r
  ), '[]'::json),
  'fitness_pbs', COALESCE((
    SELECT json_agg(row_to_json(p))
    FROM (
      SELECT id, category, metric_label, value, auto_calculated
      FROM fitness_pbs WHERE user_id = :uid
    ) p
  ), '[]'::json),
  'fitness_goals', COALESCE((
    SELECT json_agg(row_to_json(g))
    FROM (
      SELECT id, category, metric_label, target_value
      FROM fitness_goals WHERE user_id = :uid
    ) g
  ), '[]'::json),
  'fitness_gears', COALESCE((
    SELECT json_agg(row_to_json(gr))
    FROM (
      SELECT id, category, name, usage, max_usage, unit
      FROM fitness_gears WHERE user_id = :uid
    ) gr
  ), '[]'::json),
  'fitness_races', COALESCE((
    SELECT json_agg(row_to_json(rc) ORDER BY rc.race_date DESC)
    FROM (
      SELECT id, category, status, race_date::text AS race_date, race_name, location, distance, pace, timing
      FROM fitness_races WHERE user_id = :uid
    ) rc
  ), '[]'::json),
  'fitness_dist_opts', COALESCE((
    SELECT json_agg(row_to_json(d))
    FROM (
      SELECT category, label FROM fitness_distance_options WHERE user_id = :uid
    ) d
  ), '[]'::json),
  'finance_accounts', COALESCE((
    SELECT json_agg(row_to_json(a))
    FROM (
      SELECT id, name, group_type, institution, last4, balance, credit_limit, is_primary
      FROM finance_accounts WHERE user_id = :uid
    ) a
  ), '[]'::json),
  'finance_transactions', COALESCE((
    SELECT json_agg(row_to_json(tx) ORDER BY tx.tx_date DESC, tx.created_at DESC)
    FROM (
      SELECT id, tx_type, amount, category, account_id, to_account_id, tx_date::text AS tx_date,
             notes, comments, is_recurring, xp_awarded, created_at
      FROM finance_transactions WHERE user_id = :uid
    ) tx
  ), '[]'::json),
  'finance_budgets', COALESCE((
    SELECT json_agg(row_to_json(b))
    FROM (
      SELECT id, category, limit_amount FROM finance_budgets WHERE user_id = :uid
    ) b
  ), '[]'::json),
  'finance_goals', COALESCE((
    SELECT json_agg(row_to_json(fg))
    FROM (
      SELECT id, title, target_amount, current_amount, target_date::text AS target_date
      FROM finance_savings_goals WHERE user_id = :uid
    ) fg
  ), '[]'::json),
  'finance_investments', COALESCE((
    SELECT json_agg(row_to_json(fi) ORDER BY fi.created_at DESC)
    FROM (
      SELECT id, name, asset_class, platform, scheme_code, symbol_source, units,
             baseline_price, latest_nav, nav_date, invested_amount, current_value, notes, created_at
      FROM finance_investments WHERE user_id = :uid
    ) fi
  ), '[]'::json),
  'focus_sessions', COALESCE((
    SELECT json_agg(row_to_json(fs) ORDER BY fs.completed_at DESC)
    FROM (
      SELECT id, task_title, category, duration_min, xp_earned, completed_at
      FROM focus_sessions WHERE user_id = :uid
    ) fs
  ), '[]'::json),
  'todo_tasks', COALESCE((
    SELECT json_agg(row_to_json(tt) ORDER BY tt.created_at DESC)
    FROM (
      SELECT id, title, priority, due_label, status, created_at
      FROM todo_tasks WHERE user_id = :uid
    ) tt
  ), '[]'::json),
  'books', COALESCE((
    SELECT json_agg(row_to_json(bk) ORDER BY bk.created_at DESC)
    FROM (
      SELECT id, title, author, total_pages, current_page, status, created_at
      FROM books WHERE user_id = :uid
    ) bk
  ), '[]'::json),
  'quests', COALESCE((
    SELECT json_agg(row_to_json(q) ORDER BY q.created_at ASC)
    FROM (
      SELECT id, title, cadence, metric_key, target_value, current_value, unit, difficulty_rank, xp_reward, attribute_key, completed, created_at
      FROM quests WHERE user_id = :uid
    ) q
  ), '[]'::json),
  'friends', COALESCE((
    SELECT json_agg(row_to_json(c) ORDER BY c.updated_at DESC)
    FROM (
      SELECT fc.id AS connection_id, fc.requester_id, fc.addressee_id, fc.status, fc.updated_at,
             p.user_id, p.name, p.user_id_tag, p.handle, p.city, p.dob::text AS dob,
             p.avatar_url, p.class_archetype, p.xp, p.season_xp, p.streak_days
      FROM friend_connections fc
      JOIN user_profiles p
        ON p.user_id = CASE WHEN fc.requester_id = :uid THEN fc.addressee_id ELSE fc.requester_id END
      JOIN users u ON u.id = p.user_id AND u.is_active = TRUE
      WHERE fc.requester_id = :uid OR fc.addressee_id = :uid
    ) c
  ), '[]'::json)
)
""")


def fetch_bootstrap_json(db: Session, user_id: str, season_code: str, start_day: date, today: date) -> dict:
    return db.execute(
        _BOOTSTRAP_SQL,
        {"uid": user_id, "scode": season_code, "start_day": start_day, "today": today},
    ).scalar_one()
