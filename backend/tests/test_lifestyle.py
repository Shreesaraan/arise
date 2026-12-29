import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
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


def make_jwt(sub: str, email: str) -> str:
    return jwt.encode(
        {"sub": sub, "email": email, "aud": "authenticated", "app_metadata": {"provider": "google"}},
        TEST_JWT_SECRET,
        algorithm="HS256",
    )


def test_lifestyle_cadences_heatmap_and_xp_reversal(client: TestClient):
    token = make_jwt("uid-life", "life@gmail.com")
    headers = {"Authorization": f"Bearer {token}"}

    s0 = client.get("/api/v1/lifestyle", headers=headers).json()
    assert len(s0["heatmap_28d"]) == 28
    assert len(s0["habits"]) >= 5

    # Create weekly habit & toggle it
    created = client.post(
        "/api/v1/lifestyle/habits",
        headers=headers,
        json={
            "title": "Weekly Deep Clean & Reset",
            "category": "Discipline",
            "difficulty": "Hard",
            "cadence": "weekly",
            "frequency": "Weekly",
            "target_value": 1,
            "unit": "session",
            "time_of_day": "Anytime",
            "attribute_key": "discipline",
        },
    )
    assert created.status_code == 201
    weekly = next(h for h in created.json()["habits"] if h["title"] == "Weekly Deep Clean & Reset")
    assert weekly["xp_reward"] == 35
    assert weekly["cadence"] == "weekly"

    done_res = client.post(f"/api/v1/lifestyle/habits/{weekly['id']}/toggle", headers=headers).json()
    assert done_res["hydration"]["profile"]["xp"] == 35

    # Skipping after done cleanly revokes today's XP
    skip_res = client.post(f"/api/v1/lifestyle/habits/{weekly['id']}/skip", headers=headers).json()
    assert skip_res["hydration"]["profile"]["xp"] == 0
    updated_weekly = next(h for h in skip_res["habits"] if h["id"] == weekly["id"])
    assert updated_weekly["status"] == "skipped"
