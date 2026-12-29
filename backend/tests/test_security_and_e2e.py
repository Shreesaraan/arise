import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.db.session import Base, get_db
from app.main import app
from app.services.market_prices import fetch_live_price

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


def make_headers(sub: str, email: str) -> dict[str, str]:
    tok = jwt.encode(
        {"sub": sub, "email": email, "aud": "authenticated", "app_metadata": {"provider": "google"}},
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {tok}"}


def test_security_headers_and_oauth_account_takeover_blocked(client: TestClient):
    # Security headers are present on API responses
    h_resp = client.get("/health")
    assert h_resp.status_code == 200
    assert h_resp.headers["x-content-type-options"] == "nosniff"
    assert h_resp.headers["x-frame-options"] == "DENY"

    # Victim signs in with Google OAuth (password_hash is None)
    vh = make_headers("google-victim", "victim@gmail.com")
    assert client.post("/api/v1/auth/session", headers=vh).status_code == 200

    # Attacker tries to claim victim's email via /auth/signup with a password -> MUST return 409
    takeover = client.post(
        "/api/v1/auth/signup",
        json={"email": "victim@gmail.com", "password": "AttackPassword123!", "full_name": "Attacker"},
    )
    assert takeover.status_code == 409


def test_cross_user_finance_idor_and_resource_isolation(client: TestClient):
    h_alice = make_headers("uid-alice", "alice@gmail.com")
    h_bob = make_headers("uid-bob", "bob@gmail.com")

    alice_fin = client.get("/api/v1/finance", headers=h_alice).json()
    alice_acc = alice_fin["accounts"][0]
    alice_start_bal = alice_acc["balance"]

    # Bob tries to debit Alice's account via transaction referencing Alice's account_id -> MUST be rejected (404)
    client.get("/api/v1/finance", headers=h_bob)
    bad_tx = client.post(
        "/api/v1/finance/transactions",
        headers=h_bob,
        json={
            "tx_type": "expense",
            "amount": 5000,
            "category": "Food & Dining",
            "account_id": alice_acc["id"],
            "tx_date": "2026-12-29",
            "notes": "IDOR attempt",
        },
    )
    assert bad_tx.status_code == 404

    # Alice's balance remains untouched
    alice_fin_after = client.get("/api/v1/finance", headers=h_alice).json()
    assert alice_fin_after["accounts"][0]["balance"] == alice_start_bal

    # Bob cannot delete Alice's habit or quest or device
    alice_habits = client.get("/api/v1/lifestyle", headers=h_alice).json()["habits"]
    assert client.delete(f"/api/v1/lifestyle/habits/{alice_habits[0]['id']}", headers=h_bob).status_code == 404

    alice_devs = client.get("/api/v1/users/me/devices", headers=h_alice).json()
    assert client.delete(f"/api/v1/users/me/devices/{alice_devs[0]['id']}", headers=h_bob).status_code == 404


def test_avatar_xss_blocked_and_market_code_validation(client: TestClient):
    h = make_headers("uid-xss", "xss@gmail.com")
    assert client.post("/api/v1/auth/session", headers=h).status_code == 200

    # Reject javascript: URI and SVG/XSS payload in avatar_url
    assert client.patch("/api/v1/users/me/profile", headers=h, json={"avatar_url": "javascript:alert(1)"}).status_code == 422
    assert (
        client.patch(
            "/api/v1/users/me/profile",
            headers=h,
            json={"avatar_url": "data:image/svg+xml;base64,PHN2Zz4="},
        ).status_code
        == 422
    )
    # Valid PNG base64 upload succeeds
    ok = client.patch(
        "/api/v1/users/me/profile",
        headers=h,
        json={"avatar_url": "data:image/png;base64,iVBORw0KGgo="},
    )
    assert ok.status_code == 200

    # Market lookup rejects path traversal / query injection
    assert fetch_live_price("../../etc/passwd", "mfapi") == (None, None)
    assert fetch_live_price("RELIANCE.NS?foo=bar", "yahoo") == (None, None)


def test_strava_state_purpose_enforcement_and_reset_code_hashing(client: TestClient, monkeypatch):
    monkeypatch.setenv("STRAVA_CLIENT_ID", "cid-test")
    monkeypatch.setenv("STRAVA_CLIENT_SECRET", "csec-test-32-chars-minimum-secret")
    get_settings.cache_clear()

    # Forged JWT without purpose="strava_oauth_state" is rejected cleanly
    bad_state = jwt.encode({"user_id": "fake"}, "csec-test-32-chars-minimum-secret", algorithm="HS256")
    cb = client.get(f"/api/v1/integrations/strava/callback?code=abc&state={bad_state}", follow_redirects=False)
    assert cb.status_code in (302, 307)
    assert "strava_error=invalid_state" in cb.headers["location"]

    # Password reset issues code & clears after single successful use
    s = client.post("/api/v1/auth/signup", json={"email": "resetsec@gmail.com", "password": "Password123!"})
    assert s.status_code == 201
    fp = client.post("/api/v1/auth/forgot-password", json={"email": "resetsec@gmail.com"}).json()
    code = fp["dev_reset_code"]

    # Wrong code fails
    assert client.post(
        "/api/v1/auth/reset-password",
        json={"email": "resetsec@gmail.com", "code": "000000", "new_password": "NewPassword123!"},
    ).status_code == 400

    # Correct code works once, then replays fail
    assert client.post(
        "/api/v1/auth/reset-password",
        json={"email": "resetsec@gmail.com", "code": code, "new_password": "NewPassword123!"},
    ).status_code == 200
    assert client.post(
        "/api/v1/auth/reset-password",
        json={"email": "resetsec@gmail.com", "code": code, "new_password": "AnotherPassword123!"},
    ).status_code == 400


def test_account_deletion_14_day_recovery_and_permanent_db_purge(client: TestClient):
    from datetime import datetime, timedelta, timezone
    from app.models.modules import FitnessSession
    from app.models.user import User, UserProfile
    from app.services.account_lifecycle import purge_expired_deleted_accounts

    # Sign up user and create fitness activity + profile data
    s = client.post(
        "/api/v1/auth/signup",
        json={"email": "deluser@gmail.com", "password": "Password123!", "full_name": "Delete Tester"},
    )
    assert s.status_code == 201
    tok = s.json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}

    assert client.post(
        "/api/v1/fitness/sessions",
        headers=h,
        json={"category": "run", "title": "Recovery Run", "session_date": "2026-12-29", "duration_text": "00:30:00", "distance_km": 5.0},
    ).status_code == 201

    # Delete account -> schedules 14-day deletion timer, blocks normal modules with 403
    del_resp = client.delete("/api/v1/users/me", headers=h)
    assert del_resp.status_code == 200
    del_data = del_resp.json()
    assert del_data["account_deletion"]["pending"] is True
    assert del_data["account_deletion"]["days_remaining"] == 14
    assert client.get("/api/v1/fitness", headers=h).status_code == 403

    # Bootstrap still returns account_deletion.pending=True so UI can show recovery screen
    boot = client.get("/api/v1/bootstrap", headers=h).json()
    assert boot["overview"]["hydration"]["account_deletion"]["pending"] is True

    # Recover within 14 days -> restores active access & all data intact
    rec = client.post("/api/v1/users/me/recover", headers=h)
    assert rec.status_code == 200
    assert rec.json()["account_deletion"]["pending"] is False
    fit = client.get("/api/v1/fitness", headers=h)
    assert fit.status_code == 200
    assert any(sess["title"] == "Recovery Run" for sess in fit.json()["sessions"])

    # Delete again and simulate 14 days elapsed -> permanently deletes user + DB rows
    assert client.delete("/api/v1/users/me", headers=h).status_code == 200
    db = next(app.dependency_overrides[get_db]())
    try:
        u = db.query(User).filter(User.email == "deluser@gmail.com").first()
        assert u is not None
        uid = u.id
        u.scheduled_purge_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        db.commit()

        purged_count = purge_expired_deleted_accounts(db)
        assert purged_count == 1
        assert db.query(User).filter(User.email == "deluser@gmail.com").first() is None
        assert db.query(UserProfile).filter(UserProfile.user_id == uid).first() is None
        assert db.query(FitnessSession).filter(FitnessSession.user_id == uid).first() is None
    finally:
        db.close()

    # Old credentials can no longer sign in or recover after 14-day purge
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "deluser@gmail.com", "password": "Password123!"},
        ).status_code
        == 401
    )
    assert client.post("/api/v1/users/me/recover", headers=h).status_code == 410
