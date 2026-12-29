from datetime import date
import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.core.progression import FINANCE_DAILY_XP_CAP
from app.db.session import Base, get_db
from app.main import app

TEST_JWT_SECRET = "test-arise-super-secret-jwt-key-32-chars"


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setenv("APP_ENV", "test")
    get_settings.cache_clear()

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def auth_headers(sub: str, email: str) -> dict[str, str]:
    tok = jwt.encode(
        {"sub": sub, "email": email, "aud": "authenticated", "app_metadata": {"provider": "google"}},
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {tok}"}


def test_fitness_module_logging_auto_pbs_and_xp(client: TestClient):
    h = auth_headers("uid-fit", "fit@gmail.com")
    init = client.get("/api/v1/fitness", headers=h).json()
    assert "5k" in init["run_distance_options"]
    assert len(init["routines"]) == 6
    assert any(r["name"] == "Push" for r in init["routines"])

    today = date.today().isoformat()
    run1 = client.post(
        "/api/v1/fitness/sessions",
        headers=h,
        json={
            "category": "run",
            "title": "Marina 5k Race",
            "session_date": today,
            "duration_text": "00:24:10",
            "duration_min": 25,
            "subtype": "Race",
            "environment": "Outdoor",
            "distance_label": "5k",
            "distance_km": 5.0,
            "pace": "00:04:50",
        },
    )
    assert run1.status_code == 201
    d = run1.json()
    assert any(pb["metric_label"] == "5k" and pb["value"] == "00:24:10" for pb in d["pbs"])
    assert any(r["race_name"] == "Marina 5k Race" and r["status"] == "completed" for r in d["races"])
    assert d["hydration"]["profile"]["xp"] > 0

    # Workout with auto volume calculation
    w1 = client.post(
        "/api/v1/fitness/sessions",
        headers=h,
        json={
            "category": "workout",
            "title": "Upper Push A",
            "session_date": today,
            "duration_text": "00:45:00",
            "duration_min": 45,
            "split": "Chest/Shoulders",
            "routine_name": "Upper Push A",
            "exercises": [{"name": "Bench Press", "sets": 3, "reps_list": "10,10,8", "weights_list": "50,50,55"}],
        },
    ).json()
    assert w1["sessions"][0]["total_volume_kg"] == 1440

    # Adding same PB metric_label updates existing PB instead of adding a duplicate
    pb1 = client.post("/api/v1/fitness/pbs", headers=h, json={"category": "run", "metric_label": "5k", "value": "00:21:40"}).json()
    assert sum(1 for pb in pb1["pbs"] if pb["category"] == "run" and pb["metric_label"] == "5k") == 1
    assert next(pb for pb in pb1["pbs"] if pb["category"] == "run" and pb["metric_label"] == "5k")["value"] == "00:21:40"


def test_finance_module_daily_xp_cap_balances_and_import(client: TestClient, monkeypatch):
    h = auth_headers("uid-fin", "fin@gmail.com")
    init = client.get("/api/v1/finance", headers=h).json()
    primary = init["accounts"][0]
    start_bal = primary["balance"]
    today = date.today().isoformat()

    # Log 2 expenses on same day -> first earns daily cap (25 XP), second earns 0 XP
    tx1 = client.post(
        "/api/v1/finance/transactions",
        headers=h,
        json={"tx_type": "expense", "amount": 500, "category": "Food & Dining", "account_id": primary["id"], "tx_date": today, "notes": "Lunch", "comments": "Team meal"},
    ).json()
    assert tx1["transactions"][0]["xp_awarded"] == FINANCE_DAILY_XP_CAP
    assert tx1["accounts"][0]["balance"] == start_bal - 500

    tx2 = client.post(
        "/api/v1/finance/transactions",
        headers=h,
        json={"tx_type": "expense", "amount": 200, "category": "Transport", "account_id": primary["id"], "tx_date": today, "notes": "Metro", "comments": "Evening"},
    ).json()
    assert tx2["transactions"][0]["xp_awarded"] == 0
    assert tx2["hydration"]["profile"]["xp"] == FINANCE_DAILY_XP_CAP

    # Bulk CSV/XLSX import payload
    imp = client.post(
        "/api/v1/finance/transactions/import",
        headers=h,
        json={"items": [{"tx_type": "income", "amount": 1000, "category": "Freelance", "account_id": primary["id"], "tx_date": today, "notes": "Client"}]},
    ).json()
    assert imp["accounts"][0]["balance"] == start_bal + 300

    # Investments: Equity, Debt, Commodity, Bond holdings CRUD
    inv1 = client.post(
        "/api/v1/finance/investments",
        headers=h,
        json={
            "name": "Nifty 50 Index",
            "asset_class": "equity",
            "platform": "Zerodha",
            "invested_amount": 10000,
            "current_value": 12000,
            "notes": "SIP",
        },
    )
    assert inv1.status_code == 201
    inv_id = inv1.json()["investments"][0]["id"]
    inv_upd = client.patch(
        f"/api/v1/finance/investments/{inv_id}",
        headers=h,
        json={
            "name": "Nifty 50 Index",
            "asset_class": "equity",
            "platform": "Zerodha",
            "invested_amount": 10000,
            "current_value": 12500,
            "notes": "Updated",
        },
    ).json()
    assert inv_upd["investments"][0]["current_value"] == 12500

    # Mutual Fund asset_class support
    mf1 = client.post(
        "/api/v1/finance/investments",
        headers=h,
        json={
            "name": "Parag Parikh Flexi Cap Direct",
            "asset_class": "mutual_fund",
            "platform": "Coin",
            "scheme_code": "122639",
            "units": 100.0,
            "latest_nav": 85.0,
            "invested_amount": 7500,
            "current_value": 8500,
        },
    )
    assert mf1.status_code == 201
    assert any(i["asset_class"] == "mutual_fund" for i in mf1.json()["investments"])

    # Catalog dropdown endpoint returns instruments strictly isolated per asset class including ETF
    eq_cat = client.get("/api/v1/finance/investments/catalog?asset_class=equity", headers=h)
    etf_cat = client.get("/api/v1/finance/investments/catalog?asset_class=etf", headers=h)
    bond_cat = client.get("/api/v1/finance/investments/catalog?asset_class=bond", headers=h)
    assert eq_cat.status_code == 200 and len(eq_cat.json()) >= 10
    assert all(item["source"] == "yahoo" and "ETF" not in item["name"] for item in eq_cat.json())
    assert etf_cat.status_code == 200 and any("NIFTYBEES" in item["code"] for item in etf_cat.json())
    assert bond_cat.status_code == 200 and len(bond_cat.json()) >= 4

    # Real-world price refresh scales manually entered Current Value & P&L
    eq_live = client.post(
        "/api/v1/finance/investments",
        headers=h,
        json={
            "name": "Reliance Industries",
            "asset_class": "equity",
            "platform": "NSE",
            "scheme_code": "RELIANCE.NS",
            "symbol_source": "yahoo",
            "latest_nav": 1000.0,
            "invested_amount": 8000,
            "current_value": 10000,
        },
    )
    assert eq_live.status_code == 201
    with monkeypatch.context() as mp:
        mp.setattr("app.api.routes.finance.fetch_live_price", lambda code, src: (1250.0, "20-12-2026"))
        ref = client.post("/api/v1/finance/investments/refresh-prices", headers=h).json()
        rel = next(i for i in ref["investments"] if i["scheme_code"] == "RELIANCE.NS")
        assert rel["current_value"] == 12500.0

    # Reports snapshot interlinks live investment totals & portfolio value
    # inv1: 12500 + mf1 (100 units * 1250): 125000 + RELIANCE (10000 * 1250/1000): 12500 = 150000
    rep = client.get("/api/v1/reports?period=weekly", headers=h).json()
    assert rep["finance_snapshot"]["total_invested"] == 25500.0
    assert rep["finance_snapshot"]["portfolio_value"] == 150000.0


def test_productivity_quests_and_reports_pipeline(client: TestClient):
    h = auth_headers("uid-prod", "prod@gmail.com")

    # Focus session + ToDo + Book completion
    f1 = client.post("/api/v1/productivity/focus", headers=h, json={"task_title": "FastAPI Build", "category": "Coding", "duration_min": 50}).json()
    assert f1["hydration"]["profile"]["xp"] == 24

    b1 = client.post("/api/v1/productivity/books", headers=h, json={"title": "Deep Work", "author": "Cal Newport", "total_pages": 280}).json()
    book_id = b1["books"][0]["id"]
    b_done = client.patch(f"/api/v1/productivity/books/{book_id}/page", headers=h, json={"current_page": 280}).json()
    assert b_done["books"][0]["status"] == "completed"
    assert b_done["hydration"]["profile"]["xp"] == 64

    # Quests: weekly, monthly, and seasonal timelines are auto-tracked (manual toggle blocked)
    q0 = client.get("/api/v1/quests", headers=h).json()
    assert any(q["cadence"] == "weekly" for q in q0["quests"])
    assert any(q["cadence"] == "monthly" for q in q0["quests"])
    assert len(q0["seasonal_tasks"]) == 8

    # Completing the 280-page book automatically completed the weekly book-pages quest (+115 XP)
    pages_quest = next(q for q in q0["quests"] if q["metric_key"] == "book_pages")
    assert pages_quest["completed"] is True
    xp_after_q0 = q0["hydration"]["profile"]["xp"]
    assert xp_after_q0 == 64 + pages_quest["xp_reward"]

    # Manual toggle is rejected — quests complete only automatically from real activities
    first_q = q0["quests"][0]
    assert client.post(f"/api/v1/quests/{first_q['id']}/toggle", headers=h).status_code == 400
    st_q = q0["seasonal_tasks"][0]
    assert client.post(f"/api/v1/quests/seasonal/{st_q['id']}/toggle", headers=h).status_code == 400

    # Creating a custom quest with target already met by focus session (50 mins >= 30 mins) auto-completes + awards XP
    custom_q = client.post(
        "/api/v1/quests",
        headers=h,
        json={
            "title": "Log 30 focus mins this week",
            "cadence": "weekly",
            "metric_key": "focus_minutes",
            "target_value": 30,
            "unit": "mins",
            "difficulty_rank": "B",
            "xp_reward": 100,
            "attribute_key": "focus",
        },
    ).json()
    created_q = next(q for q in custom_q["quests"] if q["title"] == "Log 30 focus mins this week")
    assert created_q["completed"] is True
    assert created_q["current_value"] >= 50
    assert custom_q["hydration"]["profile"]["xp"] == xp_after_q0 + 100

    # Systematic quests cannot be deleted manually
    assert client.delete(f"/api/v1/quests/{created_q['id']}", headers=h).status_code == 400
    assert client.delete(f"/api/v1/quests/seasonal/{st_q['id']}", headers=h).status_code == 400

    # Reports weekly & monthly
    rw = client.get("/api/v1/reports?period=weekly", headers=h).json()
    rm = client.get("/api/v1/reports?period=monthly", headers=h).json()
    assert rw["comparison_label"] == "vs previous week"
    assert rm["current"]["focus_minutes"] == 50


def test_strava_oauth_sync_and_deduplication(client: TestClient, monkeypatch):
    monkeypatch.setenv("STRAVA_CLIENT_ID", "strava-cid")
    monkeypatch.setenv("STRAVA_CLIENT_SECRET", "strava-csec")
    get_settings.cache_clear()

    h = auth_headers("uid-strava", "strava@gmail.com")
    st0 = client.get("/api/v1/integrations/strava/status", headers=h).json()
    assert st0["connected"] is False
    assert st0["configured"] is True

    cu = client.get("/api/v1/integrations/strava/connect-url", headers=h).json()
    assert "strava.com/oauth/authorize" in cu["authorize_url"]
    state_tok = cu["authorize_url"].split("state=")[1].split("&")[0]

    class MockResp:
        def __init__(self, code: int, payload):
            self.status_code = code
            self._payload = payload

        def json(self):
            return self._payload

    def mock_post(url, **_kwargs):
        if "oauth/token" in url:
            return MockResp(
                200,
                {
                    "access_token": "strava-oauth-access-123",
                    "refresh_token": "strava-oauth-refresh-123",
                    "expires_at": 2_000_000_000,
                    "athlete": {"id": 9001, "firstname": "Kavin", "lastname": "Arise"},
                },
            )
        return MockResp(404, {})

    def mock_get(url, **_kwargs):
        if url.endswith("/athlete/activities"):
            return MockResp(
                200,
                [
                    {
                        "id": 777001,
                        "name": "Marina Beach 5K",
                        "sport_type": "Run",
                        "distance": 5000.0,
                        "moving_time": 1500,
                        "average_speed": 3.33,
                        "max_speed": 4.2,
                        "start_date_local": f"{date.today().isoformat()}T06:00:00Z",
                    },
                    {
                        "id": 777002,
                        "name": "ECR Sunday Ride",
                        "sport_type": "Ride",
                        "distance": 25000.0,
                        "moving_time": 3600,
                        "average_speed": 6.94,
                        "max_speed": 10.0,
                        "start_date_local": f"{date.today().isoformat()}T07:00:00Z",
                    },
                ],
            )
        return MockResp(404, {})

    with monkeypatch.context() as mp:
        mp.setattr("app.api.routes.strava.httpx.post", mock_post)
        mp.setattr("app.api.routes.strava.httpx.get", mock_get)

        cb = client.get(f"/api/v1/integrations/strava/callback?code=authcode&state={state_tok}", follow_redirects=False)
        assert cb.status_code in (302, 307)
        assert "strava=connected" in cb.headers["location"]

        st1 = client.get("/api/v1/integrations/strava/status", headers=h).json()
        assert st1["connected"] is True
        assert st1["athlete_name"] == "Kavin Arise"
        assert st1["synced_activities_count"] == 2

        # Second sync must deduplicate same Strava activity IDs
        s2 = client.post("/api/v1/integrations/strava/sync", headers=h).json()
        assert s2["imported_count"] == 0
        assert s2["synced_activities_count"] == 2

    fit = client.get("/api/v1/fitness", headers=h).json()
    assert any(s["title"] == "Marina Beach 5K" and s["category"] == "run" for s in fit["sessions"])
    assert any(s["title"] == "ECR Sunday Ride" and s["category"] == "cycle" for s in fit["sessions"])

    disc = client.delete("/api/v1/integrations/strava", headers=h).json()
    assert disc["connected"] is False


def test_email_auth_signup_login_reset_and_friends_competitive_view(client: TestClient):
    s1 = client.post(
        "/api/v1/auth/signup",
        json={"email": "kavin.auth@gmail.com", "password": "Password123!", "full_name": "Kavin S"},
    )
    assert s1.status_code == 201
    tok1 = s1.json()["access_token"]
    h1 = {"Authorization": f"Bearer {tok1}"}

    s2 = client.post(
        "/api/v1/auth/signup",
        json={"email": "arjun.auth@gmail.com", "password": "Password123!", "full_name": "Arjun R"},
    )
    assert s2.status_code == 201
    tok2 = s2.json()["access_token"]
    h2 = {"Authorization": f"Bearer {tok2}"}

    # Password login & forgot/reset flow
    bad_login = client.post("/api/v1/auth/login", json={"email": "kavin.auth@gmail.com", "password": "wrong"})
    assert bad_login.status_code == 401
    fp = client.post("/api/v1/auth/forgot-password", json={"email": "kavin.auth@gmail.com"}).json()
    reset_code = fp["dev_reset_code"]
    rp = client.post(
        "/api/v1/auth/reset-password",
        json={"email": "kavin.auth@gmail.com", "code": reset_code, "new_password": "NewPassword123!"},
    )
    assert rp.status_code == 200
    good_login = client.post("/api/v1/auth/login", json={"email": "kavin.auth@gmail.com", "password": "NewPassword123!"})
    assert good_login.status_code == 200

    # Complete onboarding to get unique User IDs
    client.post(
        "/api/v1/users/me/onboarding",
        headers=h1,
        json={"name": "Kavin S", "user_id_tag": "kavin_pro", "dob": "2002-05-14", "city": "Chennai"},
    )
    u2_ob = client.post(
        "/api/v1/users/me/onboarding",
        headers=h2,
        json={"name": "Arjun R", "user_id_tag": "arjun_pro", "dob": "2001-08-21", "city": "Coimbatore"},
    ).json()

    # Friend request -> accept -> fetch competitive view
    req = client.post("/api/v1/friends/request", headers=h1, json={"user_id_tag": "arjun_pro"})
    assert req.status_code == 201
    fl2 = client.get("/api/v1/friends", headers=h2).json()
    assert len(fl2["incoming_requests"]) == 1
    conn_id = fl2["incoming_requests"][0]["connection_id"]

    acc = client.post(f"/api/v1/friends/{conn_id}/accept", headers=h2)
    assert acc.status_code == 200

    fp_view = client.get(f"/api/v1/friends/{u2_ob['id']}/profile", headers=h1).json()
    assert fp_view["profile"]["user_name"] == "arjun_pro"
    assert fp_view["profile"]["city"] == "Coimbatore"
    assert "daily_momentum" in fp_view
    assert "attributes" in fp_view
    assert "character" in fp_view


def test_google_oauth_url_callback_and_preview_login(client: TestClient, monkeypatch):
    # Without Google OAuth env credentials, returns local_preview_allowed in dev
    monkeypatch.setenv("ALLOW_LOCAL_DEV_AUTH", "true")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "")
    get_settings.cache_clear()

    g0 = client.get("/api/v1/auth/google/url").json()
    assert g0["configured"] is False
    assert g0["local_preview_allowed"] is True

    gp = client.post("/api/v1/auth/google-preview", json={"email": "gmail.preview@gmail.com"})
    assert gp.status_code == 200
    tok = gp.json()["access_token"]
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"})
    assert me.status_code == 200 and me.json()["email"] == "gmail.preview@gmail.com"

    # With Google OAuth client credentials set, authorizes and exchanges callback
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "google-cid")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "google-csec")
    get_settings.cache_clear()
    g1 = client.get("/api/v1/auth/google/url").json()
    assert g1["configured"] is True
    assert "accounts.google.com/o/oauth2/v2/auth" in g1["authorize_url"]

    class MockResp:
        def __init__(self, code: int, payload):
            self.status_code = code
            self._payload = payload

        def json(self):
            return self._payload

    with monkeypatch.context() as mp:
        mp.setattr("app.api.routes.auth.httpx.post", lambda *_a, **_k: MockResp(200, {"access_token": "goog-at"}))
        mp.setattr(
            "app.api.routes.auth.httpx.get",
            lambda *_a, **_k: MockResp(200, {"sub": "g-sub-1", "email": "real.user@gmail.com", "name": "Real User"}),
        )
        cb = client.get("/api/v1/auth/google/callback?code=gcode123", follow_redirects=False)
        assert cb.status_code in (302, 307)
        assert "arise_session_token=" in cb.headers.get("set-cookie", "")
