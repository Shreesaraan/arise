import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.core.progression import resolve_level_from_xp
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


def make_supabase_jwt(sub: str, email: str, name: str) -> str:
    payload = {
        "sub": sub,
        "email": email,
        "aud": "authenticated",
        "app_metadata": {"provider": "google"},
        "user_metadata": {
            "full_name": name,
            "avatar_url": "https://example.com/avatar.png",
        },
    }
    return jwt.encode(payload, TEST_JWT_SECRET, algorithm="HS256")


def test_requires_auth_token(client: TestClient):
    res = client.get("/api/v1/auth/me")
    assert res.status_code == 401


def test_gmail_login_creates_user_and_syncs_across_devices(client: TestClient):
    token = make_supabase_jwt("uid-kavin-001", "kavin@gmail.com", "Kavin Sundaram")

    # Device 1 (Laptop) signs in via Gmail OAuth token
    r1 = client.post(
        "/api/v1/auth/session",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Device-Id": "laptop-chrome-win",
            "X-Device-Name": "Windows Chrome Laptop",
        },
        json={"device_key": "laptop-chrome-win", "device_name": "Windows Chrome Laptop", "platform": "Desktop"},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["email"] == "kavin@gmail.com"
    assert d1["profile"]["name"] == "Kavin Sundaram"
    assert d1["profile"]["level"] == 1
    assert len(d1["devices"]) == 1

    # Update profile & theme on Device 1
    r_patch = client.patch(
        "/api/v1/users/me/profile",
        headers={"Authorization": f"Bearer {token}", "X-Device-Id": "laptop-chrome-win"},
        json={"city": "Salem, TN", "name": "Kavin S"},
    )
    assert r_patch.status_code == 200

    r_pref = client.patch(
        "/api/v1/users/me/preferences",
        headers={"Authorization": f"Bearer {token}", "X-Device-Id": "laptop-chrome-win"},
        json={"theme": "light", "reduced_motion": True},
    )
    assert r_pref.status_code == 200

    # Device 2 (Mobile) signs in with the SAME Gmail user -> preserves updated profile & preferences!
    r2 = client.post(
        "/api/v1/auth/session",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Device-Id": "pixel-mobile-pwa",
            "X-Device-Name": "Pixel Mobile PWA",
        },
        json={"device_key": "pixel-mobile-pwa", "device_name": "Pixel Mobile PWA", "platform": "Mobile"},
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["profile"]["name"] == "Kavin S"
    assert d2["profile"]["city"] == "Salem, TN"
    assert d2["preferences"]["theme"] == "light"
    assert d2["preferences"]["reduced_motion"] is True
    assert len(d2["devices"]) == 2

    # Revoke Device 1
    laptop_id = next(d["id"] for d in d2["devices"] if d["device_key"] == "laptop-chrome-win")
    r_del = client.delete(
        f"/api/v1/users/me/devices/{laptop_id}",
        headers={"Authorization": f"Bearer {token}", "X-Device-Id": "pixel-mobile-pwa"},
    )
    assert r_del.status_code == 204


def test_progression_curve_unlimited_level():
    lvl1, into1, nxt1 = resolve_level_from_xp(0)
    assert (lvl1, into1, nxt1) == (1, 0, 100)
    lvl_high, _, nxt_high = resolve_level_from_xp(1_000_000)
    assert lvl_high > 100
    assert nxt_high > 0
