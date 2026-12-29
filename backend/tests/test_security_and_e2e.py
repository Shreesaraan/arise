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
