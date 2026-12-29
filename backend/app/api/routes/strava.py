from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode
import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from app.api.deps import get_current_hydrated_user
from app.api.routes.auth import serialize_hydration
from app.api.routes.fitness import _recompute_auto_pbs
from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.models.modules import FitnessGear, FitnessSession, StravaConnection
from app.models.user import User
from app.services.response_cache import invalidate_user_cache
from app.services.season_xp import grant_xp_with_guardrails

router = APIRouter(prefix="/integrations/strava", tags=["Strava Integration"])

STRAVA_AUTH_URL = "https://www.strava.com/oauth/authorize"
STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token"
STRAVA_API_BASE = "https://www.strava.com/api/v3"


def _format_hms(total_seconds: int) -> str:
    secs = max(0, int(total_seconds))
    hrs = secs // 3600
    mins = (secs % 3600) // 60
    rem = secs % 60
    return f"{hrs:02d}:{mins:02d}:{rem:02d}"


def _format_pace(seconds_per_km: float) -> str:
    if seconds_per_km <= 0:
        return "00:05:30"
    total = int(round(seconds_per_km))
    mins = total // 60
    rem = total % 60
    return f"00:{mins:02d}:{rem:02d}"


def _map_strava_category(sport_type: str) -> str | None:
    st = (sport_type or "").lower()
    if "run" in st:
        return "run"
    if "ride" in st or "cycl" in st:
        return "cycle"
    if "swim" in st:
        return "swim"
    return None


def _serialize_strava_status(
    db: Session, user: User, settings: Settings, conn: StravaConnection | None = None
) -> dict:
    row = conn or db.query(StravaConnection).filter(StravaConnection.user_id == user.id).first()
    synced_count = (
        db.query(FitnessSession)
        .filter(FitnessSession.user_id == user.id, FitnessSession.external_ref.like("strava:%"))
        .count()
    )
    oauth_configured = bool(settings.strava_client_id.strip() and settings.strava_client_secret.strip())
    return {
        "configured": oauth_configured,
        "connected": bool(row and row.connected),
        "athlete_id": row.athlete_id if row and row.connected else None,
        "athlete_name": row.athlete_name if row and row.connected else None,
        "last_synced_at": row.last_synced_at.isoformat() if row and row.last_synced_at else None,
        "synced_activities_count": synced_count,
        "redirect_uri": settings.strava_redirect_uri,
    }


def _upsert_connection(
    db: Session,
    user_id: str,
    *,
    athlete_id: str,
    athlete_name: str,
    access_token: str,
    refresh_token: str = "",
    expires_at: int = 0,
    scope: str = "read,activity:read_all",
) -> StravaConnection:
    conn = db.query(StravaConnection).filter(StravaConnection.user_id == user_id).first()
    if not conn:
        conn = StravaConnection(
            user_id=user_id,
            athlete_id=athlete_id,
            athlete_name=athlete_name,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=expires_at,
            scope=scope,
            connected=True,
        )
        db.add(conn)
    else:
        conn.athlete_id = athlete_id
        conn.athlete_name = athlete_name
        conn.access_token = access_token
        if refresh_token:
            conn.refresh_token = refresh_token
        conn.expires_at = expires_at
        conn.scope = scope
        conn.connected = True
    db.commit()
    db.refresh(conn)
    return conn


def _sync_activities_for_connection(
    db: Session, user: User, conn: StravaConnection, settings: Settings
) -> int:
    """Fetches Run, Swim, and Cycle activities from Strava and deduplicates against existing sessions."""
    now_ts = int(datetime.now(timezone.utc).timestamp())
    if (
        conn.expires_at
        and conn.expires_at <= now_ts + 60
        and conn.refresh_token
        and settings.strava_client_id
        and settings.strava_client_secret
    ):
        ref_resp = httpx.post(
            STRAVA_TOKEN_URL,
            data={
                "client_id": settings.strava_client_id.strip(),
                "client_secret": settings.strava_client_secret.strip(),
                "grant_type": "refresh_token",
                "refresh_token": conn.refresh_token,
            },
            timeout=10.0,
        )
        if ref_resp.status_code == 200:
            ref_data = ref_resp.json()
            conn.access_token = str(ref_data["access_token"])
            conn.refresh_token = str(ref_data.get("refresh_token") or conn.refresh_token)
            conn.expires_at = int(ref_data.get("expires_at") or 0)
            db.flush()

    act_resp = httpx.get(
        f"{STRAVA_API_BASE}/athlete/activities",
        params={"per_page": 30},
        headers={"Authorization": f"Bearer {conn.access_token}"},
        timeout=12.0,
    )
    if act_resp.status_code == 401:
        raise HTTPException(
            status_code=401,
            detail="Strava authorization expired. Please reconnect Strava.",
        )
    if act_resp.status_code != 200:
        raise HTTPException(status_code=502, detail="Failed to fetch Strava activities.")

    activities = act_resp.json() or []
    existing_refs = {
        r[0]
        for r in db.query(FitnessSession.external_ref)
        .filter(FitnessSession.user_id == user.id, FitnessSession.external_ref.isnot(None))
        .all()
    }

    imported_count = 0
    touched_categories: set[str] = set()

    for act in activities:
        sport = str(act.get("sport_type") or act.get("type") or "")
        category = _map_strava_category(sport)
        if category is None:
            continue

        ext_ref = f"strava:{act['id']}"
        if ext_ref in existing_refs:
            continue

        moving_sec = int(act.get("moving_time") or act.get("elapsed_time") or 0)
        dur_min = max(1, round(moving_sec / 60)) if moving_sec else 30
        dur_text = _format_hms(moving_sec or dur_min * 60)
        dist_km = round(float(act.get("distance") or 0.0) / 1000.0, 2)
        avg_spd_kmh = round(float(act.get("average_speed") or 0.0) * 3.6, 1)
        max_spd_kmh = round(float(act.get("max_speed") or 0.0) * 3.6, 1)
        pace = _format_pace(moving_sec / dist_km) if dist_km > 0 and category in ("run", "swim") else None

        start_local = str(act.get("start_date_local") or act.get("start_date") or "")[:10]
        try:
            session_date = datetime.strptime(start_local, "%Y-%m-%d").date()
        except Exception:
            session_date = datetime.now(timezone.utc).date()

        xp = min(48, max(20, round(dur_min * 0.65) + round(dist_km * 1.5)))
        row = FitnessSession(
            user_id=user.id,
            category=category,
            title=str(act.get("name") or f"Strava {sport}")[:140],
            session_date=session_date,
            duration_text=dur_text,
            duration_min=dur_min,
            subtype="Strava Sync",
            environment="Outdoor" if not act.get("trainer") else "Indoor",
            distance_label=f"{dist_km:g}k" if dist_km > 0 and category in ("run", "swim") else None,
            distance_km=dist_km,
            pace=pace,
            avg_speed_kmh=avg_spd_kmh if category == "cycle" else None,
            max_speed_kmh=max_spd_kmh if category == "cycle" else None,
            xp_earned=xp,
            external_ref=ext_ref,
        )
        db.add(row)
        db.flush()

        grant_xp_with_guardrails(
            db,
            user,
            source_type="fitness",
            source_ref_id=row.id,
            requested_xp=xp,
            attribute_key="strength",
            attribute_delta=1,
            event_date=session_date,
        )

        if dist_km > 0:
            gear = (
                db.query(FitnessGear)
                .filter(FitnessGear.user_id == user.id, FitnessGear.category == category)
                .first()
            )
            if gear:
                gear.usage = round(gear.usage + dist_km, 1)

        existing_refs.add(ext_ref)
        touched_categories.add(category)
        imported_count += 1

    for cat in touched_categories:
        _recompute_auto_pbs(db, user.id, cat)

    conn.last_synced_at = datetime.now(timezone.utc)
    db.commit()
    invalidate_user_cache(db, user.id)
    return imported_count


@router.get("/status")
def get_strava_status(
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    return _serialize_strava_status(db, user, settings)


@router.get("/connect-url")
def get_strava_connect_url(
    user: User = Depends(get_current_hydrated_user),
    settings: Settings = Depends(get_settings),
):
    if not settings.strava_client_id.strip() or not settings.strava_client_secret.strip():
        raise HTTPException(
            status_code=503,
            detail="Strava OAuth app credentials (STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET) are not configured on the server yet.",
        )

    state_secret = settings.strava_client_secret
    state = jwt.encode(
        {
            "purpose": "strava_oauth_state",
            "user_id": user.id,
            "exp": datetime.now(timezone.utc) + timedelta(minutes=15),
        },
        state_secret,
        algorithm="HS256",
    )
    params = urlencode(
        {
            "client_id": settings.strava_client_id.strip(),
            "response_type": "code",
            "redirect_uri": settings.strava_redirect_uri,
            "approval_prompt": "auto",
            "scope": "read,activity:read_all",
            "state": state,
        }
    )
    return {
        "configured": True,
        "authorize_url": f"{STRAVA_AUTH_URL}?{params}",
        "redirect_uri": settings.strava_redirect_uri,
    }


@router.get("/callback")
def strava_oauth_callback(
    code: str = Query(default=""),
    state: str = Query(default=""),
    error: str = Query(default=""),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    if error or not code or not state:
        safe_err = urlencode({"strava_error": error or "missing_code"})
        return RedirectResponse(f"{settings.frontend_url}/?{safe_err}")
    if not settings.strava_client_id.strip() or not settings.strava_client_secret.strip():
        return RedirectResponse(f"{settings.frontend_url}/?strava_error=not_configured")

    try:
        payload = jwt.decode(state, settings.strava_client_secret, algorithms=["HS256"])
        if payload.get("purpose") != "strava_oauth_state":
            raise ValueError("invalid state purpose")
        user_id = str(payload["user_id"])
    except Exception:
        return RedirectResponse(f"{settings.frontend_url}/?strava_error=invalid_state")

    resp = httpx.post(
        STRAVA_TOKEN_URL,
        data={
            "client_id": settings.strava_client_id.strip(),
            "client_secret": settings.strava_client_secret.strip(),
            "code": code,
            "grant_type": "authorization_code",
        },
        timeout=10.0,
    )
    if resp.status_code != 200:
        return RedirectResponse(f"{settings.frontend_url}/?strava_error=token_exchange_failed")

    data = resp.json()
    athlete = data.get("athlete") or {}
    full_name = f"{athlete.get('firstname', '')} {athlete.get('lastname', '')}".strip() or "Strava Athlete"
    conn = _upsert_connection(
        db,
        user_id,
        athlete_id=str(athlete.get("id") or "strava"),
        athlete_name=full_name,
        access_token=str(data["access_token"]),
        refresh_token=str(data.get("refresh_token") or ""),
        expires_at=int(data.get("expires_at") or 0),
    )
    user = db.query(User).filter(User.id == user_id).first()
    if user:
        invalidate_user_cache(db, user.id, slots=("fitness", "overview", "quests", "reports:weekly", "reports:monthly"))
        try:
            _sync_activities_for_connection(db, user, conn, settings)
        except Exception:
            pass
    return RedirectResponse(f"{settings.frontend_url}/?strava=connected")


@router.post("/sync")
def sync_strava_activities(
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    conn = (
        db.query(StravaConnection)
        .filter(StravaConnection.user_id == user.id, StravaConnection.connected.is_(True))
        .first()
    )
    if not conn:
        raise HTTPException(status_code=400, detail="Strava is not connected.")

    try:
        imported_count = _sync_activities_for_connection(db, user, conn, settings)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Strava network error: {exc}") from exc

    res = _serialize_strava_status(db, user, settings, conn)
    res["imported_count"] = imported_count
    res["hydration"] = serialize_hydration(db, user)
    return res


@router.delete("")
def disconnect_strava(
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    conn = db.query(StravaConnection).filter(StravaConnection.user_id == user.id).first()
    if conn:
        db.delete(conn)
        db.commit()
    return _serialize_strava_status(db, user, settings, None)
