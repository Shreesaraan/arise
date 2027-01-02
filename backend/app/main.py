from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.api.routes import auth, bootstrap, finance, fitness, friends, lifestyle, overview, productivity, quests, reports, strava, users
from app.core.config import get_settings
from app.db.session import Base, SessionLocal, engine
from app.services.account_lifecycle import purge_expired_deleted_accounts
import app.models.modules  # noqa: F401
import app.models.season  # noqa: F401
import app.models.user  # noqa: F401


_INDEX_DDL = (
    "ALTER TABLE users ALTER COLUMN reset_code TYPE VARCHAR(64)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS scheduled_purge_at TIMESTAMPTZ",
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS attr_vitality INTEGER NOT NULL DEFAULT 10",
    "ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS attr_wealth INTEGER NOT NULL DEFAULT 10",
    "ALTER TABLE quests ADD COLUMN IF NOT EXISTS metric_key VARCHAR(40) NOT NULL DEFAULT 'fitness_sessions'",
    "ALTER TABLE quests ADD COLUMN IF NOT EXISTS target_value INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE quests ADD COLUMN IF NOT EXISTS current_value INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE quests ADD COLUMN IF NOT EXISTS unit VARCHAR(24) NOT NULL DEFAULT 'sessions'",
    "ALTER TABLE seasonal_tasks ADD COLUMN IF NOT EXISTS metric_key VARCHAR(40) NOT NULL DEFAULT 'fitness_sessions'",
    "CREATE INDEX IF NOT EXISTS ix_seasonal_tasks_user_season_created ON seasonal_tasks (user_id, season_code, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_season_history_user_start ON season_history (user_id, start_date)",
    "CREATE INDEX IF NOT EXISTS ix_overview_habits_user_created ON overview_habits (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_habit_logs_user_status_date ON habit_daily_logs (user_id, status, log_date)",
    "CREATE INDEX IF NOT EXISTS ix_xp_ledger_user_date_source ON xp_ledger_events (user_id, event_date, source_type)",
    "CREATE INDEX IF NOT EXISTS ix_fitness_sessions_user_date_created ON fitness_sessions (user_id, session_date, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_fitness_sessions_user_cat ON fitness_sessions (user_id, category)",
    "CREATE INDEX IF NOT EXISTS ix_fitness_races_user_date ON fitness_races (user_id, race_date)",
    "CREATE INDEX IF NOT EXISTS ix_finance_tx_user_date_created ON finance_transactions (user_id, tx_date, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_finance_inv_user_created ON finance_investments (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_focus_sessions_user_completed ON focus_sessions (user_id, completed_at)",
    "CREATE INDEX IF NOT EXISTS ix_todo_tasks_user_created ON todo_tasks (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_books_user_created ON books (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_quests_user_created ON quests (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS ix_friends_req_addr_status ON friend_connections (requester_id, addressee_id, status, updated_at)",
)


def _warm_pg_pool(target_conns: int = 4) -> None:
    with engine.begin() as conn:
        for ddl in _INDEX_DDL:
            conn.execute(text(ddl))

    def _open_one(_i: int):
        conn = engine.connect()
        conn.close()

    with ThreadPoolExecutor(max_workers=target_conns) as pool:
        list(pool.map(_open_one, range(target_conns)))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    cfg = get_settings()
    if cfg.app_env != "test":
        Base.metadata.create_all(bind=engine)
        if not str(engine.url).startswith("sqlite"):
            try:
                _warm_pg_pool(4)
            except Exception:
                pass
        try:
            with SessionLocal() as cleanup_db:
                purge_expired_deleted_accounts(cleanup_db)
        except Exception:
            pass
    yield


settings = get_settings()
app = FastAPI(title=settings.app_name, version="0.3.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    return response


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "arise-api", "env": settings.app_env}


app.include_router(auth.router, prefix="/api/v1")
app.include_router(bootstrap.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(overview.router, prefix="/api/v1")
app.include_router(lifestyle.router, prefix="/api/v1")
app.include_router(fitness.router, prefix="/api/v1")
app.include_router(finance.router, prefix="/api/v1")
app.include_router(productivity.router, prefix="/api/v1")
app.include_router(quests.router, prefix="/api/v1")
app.include_router(reports.router, prefix="/api/v1")
app.include_router(strava.router, prefix="/api/v1")
app.include_router(friends.router, prefix="/api/v1")
