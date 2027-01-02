from datetime import datetime, timedelta, timezone
import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.core.progression import (
    BONUS_MEMBERSHIP_DAYS,
    FINANCE_DAILY_XP_CAP,
    resolve_seasonal_rank,
)
from app.db.session import Base, get_db
from app.main import app
from app.models.season import SeasonalTask
from app.models.user import User
from app.services.season_xp import evaluate_and_rollover_season

TEST_JWT_SECRET = "test-arise-super-secret-jwt-key-32-chars"


@pytest.fixture()
def test_ctx(monkeypatch):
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
        yield tc, TestingSessionLocal
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def make_jwt(sub: str, email: str, name: str) -> str:
    return jwt.encode(
        {
            "sub": sub,
            "email": email,
            "aud": "authenticated",
            "app_metadata": {"provider": "google"},
            "user_metadata": {"full_name": name},
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )


def test_onboarding_unique_user_id_and_free_trial(test_ctx):
    client, _ = test_ctx
    t1 = make_jwt("uid-1", "kavin@gmail.com", "Kavin")
    t2 = make_jwt("uid-2", "arjun@gmail.com", "Arjun")

    # New Gmail login -> onboarding_completed=False
    s1 = client.post("/api/v1/auth/session", headers={"Authorization": f"Bearer {t1}"}).json()
    assert s1["is_returning_user"] is False
    assert s1["profile"]["onboarding_completed"] is False

    # Claim unique user_id + dob + city -> grants 30-day free trial
    ob = client.post(
        "/api/v1/users/me/onboarding",
        headers={"Authorization": f"Bearer {t1}"},
        json={
            "name": "Kavin Sundaram",
            "user_id_tag": "kavin_01",
            "dob": "2002-05-14",
            "city": "Chennai",
        },
    )
    assert ob.status_code == 200
    data = ob.json()
    assert data["is_returning_user"] is True
    assert data["profile"]["user_id_tag"] == "kavin_01"
    assert data["profile"]["membership"]["subscription_plan"] == "Free"

    # Same Gmail cannot claim a second user_id
    dup_same = client.post(
        "/api/v1/users/me/onboarding",
        headers={"Authorization": f"Bearer {t1}"},
        json={"name": "Kavin", "user_id_tag": "kavin_02", "dob": "2002-05-14", "city": "Chennai"},
    )
    assert dup_same.status_code == 409

    # Second Gmail cannot claim kavin_01
    dup_other = client.post(
        "/api/v1/users/me/onboarding",
        headers={"Authorization": f"Bearer {t2}"},
        json={"name": "Arjun", "user_id_tag": "kavin_01", "dob": "2001-01-01", "city": "Madurai"},
    )
    assert dup_other.status_code == 409


def test_finance_xp_daily_cap_vs_unrestricted_habits_and_reversal(test_ctx):
    client, _ = test_ctx
    t1 = make_jwt("uid-xp", "xp@gmail.com", "XP Tester")

    dash = client.get("/api/v1/overview", headers={"Authorization": f"Bearer {t1}"}).json()
    assert len(dash["seasonal_tasks"]) == 8
    assert len(dash["habits"]) == 5

    # Finance allows first entry up to daily cap, blocks extra XP on same day
    f1 = client.post(
        "/api/v1/overview/xp/finance-award",
        headers={"Authorization": f"Bearer {t1}"},
        json={"entry_ref": "tx-1", "xp_amount": 25},
    ).json()
    f2 = client.post(
        "/api/v1/overview/xp/finance-award",
        headers={"Authorization": f"Bearer {t1}"},
        json={"entry_ref": "tx-2", "xp_amount": 25},
    ).json()
    assert f1["granted_xp"] == FINANCE_DAILY_XP_CAP
    assert f2["granted_xp"] == 0
    assert f2["capped"] is True

    # Adding unlimited habits + toggling grants XP and cleanly reverses on uncheck
    for idx in range(3):
        res = client.post(
            "/api/v1/overview/habits",
            headers={"Authorization": f"Bearer {t1}"},
            json={"title": f"Extra Habit {idx}", "category": "Mind", "xp_reward": 30, "attribute_key": "focus"},
        )
        assert res.status_code == 201
        habits = res.json()["habits"]
        new_h = habits[-1]
        toggled = client.post(
            f"/api/v1/overview/habits/{new_h['id']}/toggle",
            headers={"Authorization": f"Bearer {t1}"},
        ).json()
        assert toggled["hydration"]["profile"]["xp"] > dash["hydration"]["profile"]["xp"]

    # Uncheck first habit restores XP back cleanly
    last_habit = toggled["habits"][-1]
    xp_before_uncheck = toggled["hydration"]["profile"]["xp"]
    after_uncheck = client.post(
        f"/api/v1/overview/habits/{last_habit['id']}/toggle",
        headers={"Authorization": f"Bearer {t1}"},
    ).json()
    assert after_uncheck["hydration"]["profile"]["xp"] == xp_before_uncheck - 30
    attrs = after_uncheck["hydration"]["profile"]["attributes"]
    assert set(attrs.keys()) == {"strength", "vitality", "discipline", "focus", "wisdom", "wealth"}


def test_season_rank_resets_and_three_consecutive_80pct_grants_30_days(test_ctx):
    client, SessionLocal = test_ctx
    t1 = make_jwt("uid-season", "season@gmail.com", "Season Player")
    client.post(
        "/api/v1/users/me/onboarding",
        headers={"Authorization": f"Bearer {t1}"},
        json={"name": "Season Player", "user_id_tag": "season_hero", "dob": "2000-08-10", "city": "Coimbatore"},
    )

    # Verify 6 ranks x 5 levels resolution (all 30 portraits across E, D, C, B, A, S)
    r1 = resolve_seasonal_rank(0)
    r2 = resolve_seasonal_rank(150)
    r3 = resolve_seasonal_rank(150 + 185)
    r4 = resolve_seasonal_rank(150 + 185 + 220)
    r5 = resolve_seasonal_rank(150 + 185 + 220 + 255)
    d1 = resolve_seasonal_rank(1100)
    d2 = resolve_seasonal_rank(1425)
    d3 = resolve_seasonal_rank(1785)
    d4 = resolve_seasonal_rank(2180)
    d5 = resolve_seasonal_rank(2610)
    c1 = resolve_seasonal_rank(3075)
    c2 = resolve_seasonal_rank(3575)
    c3 = resolve_seasonal_rank(4110)
    c4 = resolve_seasonal_rank(4680)
    c5 = resolve_seasonal_rank(5285)
    b1 = resolve_seasonal_rank(5925)
    b2 = resolve_seasonal_rank(6600)
    b3 = resolve_seasonal_rank(7310)
    b4 = resolve_seasonal_rank(8055)
    b5 = resolve_seasonal_rank(8835)
    a1 = resolve_seasonal_rank(9650)
    a2 = resolve_seasonal_rank(10500)
    a3 = resolve_seasonal_rank(11385)
    a4 = resolve_seasonal_rank(12305)
    a5 = resolve_seasonal_rank(13260)
    s1 = resolve_seasonal_rank(14250)
    s2 = resolve_seasonal_rank(15275)
    s3 = resolve_seasonal_rank(16335)
    s4 = resolve_seasonal_rank(17430)
    r6 = resolve_seasonal_rank(100_000)
    assert (r1["rank_number"], r1["sub_level"], r1["image_path"]) == (1, 1, "/art/rank-e-1.jpg")
    assert (r2["rank_number"], r2["sub_level"], r2["image_path"]) == (1, 2, "/art/rank-e-2.jpg")
    assert (r3["rank_number"], r3["sub_level"], r3["image_path"]) == (1, 3, "/art/rank-e-3.jpg")
    assert (r4["rank_number"], r4["sub_level"], r4["image_path"]) == (1, 4, "/art/rank-e-4.jpg")
    assert (r5["rank_number"], r5["sub_level"], r5["image_path"]) == (1, 5, "/art/rank-e-5.jpg")
    assert (d1["rank_number"], d1["sub_level"], d1["image_path"]) == (2, 1, "/art/rank-d-1.jpg")
    assert (d2["rank_number"], d2["sub_level"], d2["image_path"]) == (2, 2, "/art/rank-d-2.jpg")
    assert (d3["rank_number"], d3["sub_level"], d3["image_path"]) == (2, 3, "/art/rank-d-3.jpg")
    assert (d4["rank_number"], d4["sub_level"], d4["image_path"]) == (2, 4, "/art/rank-d-4.jpg")
    assert (d5["rank_number"], d5["sub_level"], d5["image_path"]) == (2, 5, "/art/rank-d-5.jpg")
    assert (c1["rank_number"], c1["sub_level"], c1["image_path"]) == (3, 1, "/art/rank-c-1.jpg")
    assert (c2["rank_number"], c2["sub_level"], c2["image_path"]) == (3, 2, "/art/rank-c-2.jpg")
    assert (c3["rank_number"], c3["sub_level"], c3["image_path"]) == (3, 3, "/art/rank-c-3.jpg")
    assert (c4["rank_number"], c4["sub_level"], c4["image_path"]) == (3, 4, "/art/rank-c-4.jpg")
    assert (c5["rank_number"], c5["sub_level"], c5["image_path"]) == (3, 5, "/art/rank-c-5.jpg")
    assert (b1["rank_number"], b1["rank_code"], b1["sub_level"], b1["image_path"]) == (4, "B", 1, "/art/rank-b-1.jpg")
    assert (b2["rank_number"], b2["rank_code"], b2["sub_level"], b2["image_path"]) == (4, "B", 2, "/art/rank-b-2.jpg")
    assert (b3["rank_number"], b3["rank_code"], b3["sub_level"], b3["image_path"]) == (4, "B", 3, "/art/rank-b-3.jpg")
    assert (b4["rank_number"], b4["rank_code"], b4["sub_level"], b4["image_path"]) == (4, "B", 4, "/art/rank-b-4.jpg")
    assert (b5["rank_number"], b5["rank_code"], b5["sub_level"], b5["image_path"]) == (4, "B", 5, "/art/rank-b-5.jpg")
    assert (a1["rank_number"], a1["rank_code"], a1["sub_level"], a1["image_path"]) == (5, "A", 1, "/art/rank-a-1.jpg")
    assert (a2["rank_number"], a2["rank_code"], a2["sub_level"], a2["image_path"]) == (5, "A", 2, "/art/rank-a-2.jpg")
    assert (a3["rank_number"], a3["rank_code"], a3["sub_level"], a3["image_path"]) == (5, "A", 3, "/art/rank-a-3.jpg")
    assert (a4["rank_number"], a4["rank_code"], a4["sub_level"], a4["image_path"]) == (5, "A", 4, "/art/rank-a-4.jpg")
    assert (a5["rank_number"], a5["rank_code"], a5["sub_level"], a5["image_path"]) == (5, "A", 5, "/art/rank-a-5.jpg")
    assert (s1["rank_number"], s1["rank_code"], s1["sub_level"], s1["image_path"]) == (6, "S", 1, "/art/rank-s-1.jpg")
    assert (s2["rank_number"], s2["rank_code"], s2["sub_level"], s2["image_path"]) == (6, "S", 2, "/art/rank-s-2.jpg")
    assert (s3["rank_number"], s3["rank_code"], s3["sub_level"], s3["image_path"]) == (6, "S", 3, "/art/rank-s-3.jpg")
    assert (s4["rank_number"], s4["rank_code"], s4["sub_level"], s4["image_path"]) == (6, "S", 4, "/art/rank-s-4.jpg")
    assert (r6["rank_number"], r6["rank_code"], r6["sub_level"], r6["image_path"]) == (6, "S", 5, "/art/rank-s-5.jpg")

    # Simulate 3 consecutive seasons with >=80% tasks (7/8 tasks)
    with SessionLocal() as db:
        user = db.query(User).filter(User.email == "season@gmail.com").first()
        user.profile.xp = 2500
        user.profile.season_xp = 1200
        initial_expiry = user.profile.membership_expires_at or datetime.now(timezone.utc)
        if initial_expiry.tzinfo is None:
            initial_expiry = initial_expiry.replace(tzinfo=timezone.utc)

        for idx, next_code in enumerate(["2027-S1", "2027-S2", "2027-S3"]):
            cur_code = user.profile.active_season_code
            tasks = (
                db.query(SeasonalTask)
                .filter(SeasonalTask.user_id == user.id, SeasonalTask.season_code == cur_code)
                .all()
            )
            if not tasks:
                for n in range(8):
                    t = SeasonalTask(
                        user_id=user.id,
                        season_code=cur_code,
                        title=f"T{n}",
                        category="Fitness",
                        completed=(n < 7),
                    )
                    db.add(t)
                db.flush()
            else:
                for n, t in enumerate(tasks):
                    t.completed = n < 7

            evaluate_and_rollover_season(db, user, next_code, datetime.now(timezone.utc))
            # Seasonal rank resets to 1 each season, lifetime XP stays 2500
            assert user.profile.season_xp == 0
            assert user.profile.xp == 2500

        db.commit()
        db.refresh(user)
        new_expiry = user.profile.membership_expires_at
        if new_expiry.tzinfo is None:
            new_expiry = new_expiry.replace(tzinfo=timezone.utc)
        assert user.profile.bonus_months_earned == 1
        assert user.profile.consecutive_80pct_seasons == 0
        assert (new_expiry - initial_expiry).days >= BONUS_MEMBERSHIP_DAYS - 1

    # Season History endpoint includes current season + archived prior seasons with achieved ranks
    hist = client.get("/api/v1/users/me/season-history", headers={"Authorization": f"Bearer {t1}"})
    assert hist.status_code == 200
    hdata = hist.json()
    assert len(hdata["seasons"]) >= 2
    assert hdata["seasons"][0]["is_current"] is True
    archived_only = [s for s in hdata["seasons"] if not s["is_current"]]
    assert len(archived_only) >= 1
    assert archived_only[0]["rank_number"] >= 1
