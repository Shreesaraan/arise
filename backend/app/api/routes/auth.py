import hashlib
import hmac
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode
import httpx
import jwt
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import case, func
from sqlalchemy.orm import Session, joinedload, selectinload
from app.core.config import Settings, get_settings
from app.core.progression import (
    SEASON_TASK_QUALIFY_PCT,
    get_current_season_window,
    resolve_level_from_xp,
    resolve_seasonal_rank,
)
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.season import SeasonalTask
from app.models.user import User, UserDevice, UserPreferences, UserProfile
from app.schemas.user import (
    AccountDeletionStatusOut,
    AttributesOut,
    AuthHydrationOut,
    DeviceRegistrationIn,
    MembershipStatusOut,
    SeasonStatusOut,
    UserDeviceOut,
    UserPreferencesOut,
    UserProfileOut,
)
from app.services.account_lifecycle import purge_user_completely
from app.services.response_cache import (
    cache_get,
    cache_set,
    invalidate_user_cache,
    is_cacheable_db,
    run_parallel_queries,
)
from app.services.season_xp import ensure_season_and_starters

router = APIRouter(prefix="/auth", tags=["Authentication"])

# Cache recently hydrated (bind_url, supabase_uid, device_key, season_code) -> monotonic timestamp
_HYDRATION_CACHE: dict[tuple[str, str, str, str], float] = {}
_HYDRATION_TTL_SEC = 180.0
_INACTIVE_UIDS: set[str] = set()


def clear_hydration_runtime_cache(supabase_uid: str) -> None:
    stale_keys = [k for k in _HYDRATION_CACHE if k[1] == supabase_uid]
    for k in stale_keys:
        _HYDRATION_CACHE.pop(k, None)


def mark_user_active_state(supabase_uid: str, is_active: bool) -> None:
    if is_active:
        _INACTIVE_UIDS.discard(supabase_uid)
    else:
        _INACTIVE_UIDS.add(supabase_uid)
    clear_hydration_runtime_cache(supabase_uid)


class EmailSignupIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(default="", max_length=120)


class EmailLoginIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class ForgotPasswordIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)


class ResetPasswordIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    code: str = Field(min_length=4, max_length=16)
    new_password: str = Field(min_length=8, max_length=128)


class GooglePreviewIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    full_name: str = Field(default="", max_length=120)


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000).hex()
    return f"pbkdf2_sha256$200000${salt}${digest}"


def _verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    _, iter_str, salt, expected = parts
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), int(iter_str)).hex()
    return hmac.compare_digest(digest, expected)


def _issue_arise_token(user: User, settings: Settings) -> str:
    secret = settings.auth_jwt_secret or settings.supabase_jwt_secret or "arise-local-enterprise-auth-secret-key-2026"
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "iss": "arise-auth",
            "aud": "arise-app",
            "sub": user.supabase_uid,
            "email": user.email,
            "app_metadata": {"provider": user.auth_provider},
            "user_metadata": {"full_name": user.profile.name if user.profile else user.email.split("@")[0]},
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(days=14)).timestamp()),
        },
        secret,
        algorithm="HS256",
    )


def _generate_unique_handle(db: Session, email: str, full_name: str) -> str:
    base = re.sub(r"[^a-z0-9_]", "", (email.split("@")[0] or full_name).lower())[:20] or "hunter"
    candidate = f"@{base}"
    suffix = 1
    while db.query(UserProfile).filter(UserProfile.handle == candidate).first():
        candidate = f"@{base}{suffix}"
        suffix += 1
    return candidate


def _load_user_core(db: Session, *, supabase_uid: str | None = None, email: str | None = None) -> User | None:
    q = db.query(User).options(
        joinedload(User.profile),
        joinedload(User.preferences),
    )
    if supabase_uid is not None:
        return q.filter(User.supabase_uid == supabase_uid).first()
    if email is not None:
        return q.filter(User.email == email).first()
    return None


def _load_user_eager(db: Session, *, supabase_uid: str | None = None, email: str | None = None) -> User | None:
    q = db.query(User).options(
        joinedload(User.profile),
        joinedload(User.preferences),
        selectinload(User.devices),
    )
    if supabase_uid is not None:
        return q.filter(User.supabase_uid == supabase_uid).first()
    if email is not None:
        return q.filter(User.email == email).first()
    return None


def get_fast_cached_response(
    db: Session,
    identity: AuthenticatedIdentity,
    x_device_id: str | None,
    slot: str,
):
    if identity.supabase_uid in _INACTIVE_UIDS:
        return None
    if not is_cacheable_db(db):
        return None
    season = get_current_season_window(datetime.now(timezone.utc))
    clean_key = (x_device_id or "web-browser").strip()[:128] or "web-default"
    uid_key = (identity.supabase_uid, clean_key, season.code)
    user_id = cache_get(db, "uid", uid_key)
    if not user_id:
        return None
    return cache_get(db, "resp", (user_id, slot))


def _ensure_user_hydrated(
    db: Session,
    identity: AuthenticatedIdentity,
    device_key: str,
    device_name: str,
    platform: str,
    client_ip: str | None,
) -> tuple[User, bool]:
    """Returns (user, existed_before_login). Uses core 1-query load when warm + full hydration on cold."""
    now = datetime.now(timezone.utc)
    season = get_current_season_window(now)
    clean_key = device_key.strip()[:128] or "web-default"
    bind_url = str(db.get_bind().url)
    cache_key = (bind_url, identity.supabase_uid, clean_key, season.code)
    uid_key = (identity.supabase_uid, clean_key, season.code)
    is_warm = (time.monotonic() - _HYDRATION_CACHE.get(cache_key, 0.0)) < _HYDRATION_TTL_SEC

    loader = _load_user_core if is_warm else _load_user_eager
    user = loader(db, supabase_uid=identity.supabase_uid)
    if not user:
        user = loader(db, email=identity.email)
        if user:
            user.supabase_uid = identity.supabase_uid

    if user and user.scheduled_purge_at is not None:
        exp = user.scheduled_purge_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= now:
            purge_user_completely(db, user)
            db.commit()
            clear_hydration_runtime_cache(identity.supabase_uid)
            user = None

    existed_before = user is not None

    if (
        is_warm
        and user
        and user.is_active
        and user.scheduled_purge_at is None
        and user.profile
        and user.preferences
        and user.profile.active_season_code == season.code
    ):
        cache_set(db, "uid", uid_key, user.id, ttl=180.0)
        return user, True

    if not user:
        user = User(
            supabase_uid=identity.supabase_uid,
            email=identity.email,
            auth_provider=identity.provider,
        )
        db.add(user)
        db.flush()

        handle = _generate_unique_handle(db, identity.email, identity.full_name)
        db.add(
            UserProfile(
                user_id=user.id,
                name=identity.full_name,
                handle=handle,
                avatar_url=identity.avatar_url,
                active_season_code=season.code,
            )
        )
        db.add(UserPreferences(user_id=user.id))
    else:
        if not user.profile:
            handle = _generate_unique_handle(db, identity.email, identity.full_name)
            db.add(
                UserProfile(
                    user_id=user.id,
                    name=identity.full_name,
                    handle=handle,
                    avatar_url=identity.avatar_url,
                    active_season_code=season.code,
                )
            )
        elif not user.profile.avatar_url and identity.avatar_url:
            user.profile.avatar_url = identity.avatar_url
        if not user.preferences:
            db.add(UserPreferences(user_id=user.id))

    db.flush()
    ensure_season_and_starters(db, user, now)

    existing_device = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == user.id, UserDevice.device_key == clean_key)
        .first()
    )
    if existing_device:
        existing_device.device_name = device_name[:160]
        existing_device.platform = platform[:64]
        existing_device.last_ip = client_ip
        existing_device.last_seen_at = now
    else:
        db.add(
            UserDevice(
                user_id=user.id,
                device_key=clean_key,
                device_name=device_name[:160],
                platform=platform[:64],
                last_ip=client_ip,
                last_seen_at=now,
            )
        )

    db.commit()
    user = _load_user_eager(db, supabase_uid=identity.supabase_uid) or user
    if user.is_active and user.scheduled_purge_at is None:
        _INACTIVE_UIDS.discard(identity.supabase_uid)
        _HYDRATION_CACHE[cache_key] = time.monotonic()
        cache_set(db, "uid", uid_key, user.id, ttl=180.0)
    else:
        _INACTIVE_UIDS.add(identity.supabase_uid)
        clear_hydration_runtime_cache(identity.supabase_uid)
    devs = sorted(user.devices, key=lambda d: d.last_seen_at, reverse=True)
    cache_set(
        db,
        "devices",
        (user.id,),
        [
            UserDeviceOut(
                id=d.id,
                device_key=d.device_key,
                device_name=d.device_name,
                platform=d.platform,
                last_ip=d.last_ip,
                last_seen_at=d.last_seen_at,
            )
            for d in devs
        ],
        ttl=180.0,
    )
    return user, existed_before


def serialize_hydration(
    db: Session,
    user: User,
    now: datetime | None = None,
    *,
    task_counts: tuple[int, int] | None = None,
) -> AuthHydrationOut:
    ref_now = now or datetime.now(timezone.utc)
    level, xp_into, xp_next = resolve_level_from_xp(user.profile.xp)
    if user.profile.level != level:
        user.profile.level = level

    season_win = get_current_season_window(ref_now)
    season_meta = resolve_seasonal_rank(user.profile.season_xp)
    if task_counts is not None:
        tasks_total, tasks_completed = task_counts
        cache_set(db, "task_counts", (user.id, season_win.code), (tasks_total, tasks_completed), ttl=180.0)
    else:
        cached_tc = cache_get(db, "task_counts", (user.id, season_win.code))
        if cached_tc is not None:
            tasks_total, tasks_completed = cached_tc
        else:
            row = (
                db.query(
                    func.count(SeasonalTask.id),
                    func.coalesce(func.sum(case((SeasonalTask.completed.is_(True), 1), else_=0)), 0),
                )
                .filter(SeasonalTask.user_id == user.id, SeasonalTask.season_code == season_win.code)
                .first()
            )
            tasks_total = int(row[0] or 0) if row else 0
            tasks_completed = int(row[1] or 0) if row else 0
            cache_set(db, "task_counts", (user.id, season_win.code), (tasks_total, tasks_completed), ttl=180.0)

    devices_out = cache_get(db, "devices", (user.id,))
    if devices_out is None:
        raw_devices = (
            user.devices
            if "devices" in user.__dict__
            else db.query(UserDevice).filter(UserDevice.user_id == user.id).all()
        )
        sorted_devs = sorted(raw_devices, key=lambda d: d.last_seen_at, reverse=True)
        devices_out = [
            UserDeviceOut(
                id=d.id,
                device_key=d.device_key,
                device_name=d.device_name,
                platform=d.platform,
                last_ip=d.last_ip,
                last_seen_at=d.last_seen_at,
            )
            for d in sorted_devs
        ]
        cache_set(db, "devices", (user.id,), devices_out, ttl=180.0)

    completion_pct = int(round((tasks_completed / tasks_total) * 100)) if tasks_total > 0 else 0
    days_remaining = max(0, (season_win.end_date - ref_now.date()).days + 1)

    membership_days = 0
    if user.profile.membership_expires_at:
        exp = user.profile.membership_expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        membership_days = max(0, (exp - ref_now).days)

    is_returning = bool(user.profile.onboarding_completed)
    welcome_msg = (
        f"Welcome back, {user.profile.name}!"
        if is_returning
        else "Welcome to ARISE! Complete your profile setup to enter Season 1."
    )

    deletion_pending = bool(not user.is_active and user.scheduled_purge_at is not None)
    deletion_days_remaining = 0
    if deletion_pending and user.scheduled_purge_at:
        exp_del = user.scheduled_purge_at
        if exp_del.tzinfo is None:
            exp_del = exp_del.replace(tzinfo=timezone.utc)
        remaining_secs = max(0.0, (exp_del - ref_now).total_seconds())
        deletion_days_remaining = int(-(-remaining_secs // 86400)) if remaining_secs > 0 else 0

    return AuthHydrationOut(
        id=user.id,
        email=user.email,
        auth_provider=user.auth_provider,
        is_returning_user=is_returning,
        welcome_message=welcome_msg,
        account_deletion=AccountDeletionStatusOut(
            pending=deletion_pending,
            requested_at=user.deletion_requested_at,
            scheduled_purge_at=user.scheduled_purge_at,
            days_remaining=deletion_days_remaining,
        ),
        profile=UserProfileOut(
            name=user.profile.name,
            handle=user.profile.handle,
            user_id_tag=user.profile.user_id_tag,
            dob=user.profile.dob,
            city=user.profile.city,
            onboarding_completed=user.profile.onboarding_completed,
            avatar_url=user.profile.avatar_url,
            class_archetype=user.profile.class_archetype,
            level=level,
            xp=user.profile.xp,
            xp_into_level=xp_into,
            xp_to_next_level=xp_next,
            active_rank=season_meta["rank_code"],
            streak_days=user.profile.streak_days,
            attributes=AttributesOut(
                strength=user.profile.attr_strength,
                vitality=user.profile.attr_vitality,
                discipline=user.profile.attr_discipline,
                focus=user.profile.attr_focus,
                wisdom=user.profile.attr_wisdom,
                wealth=user.profile.attr_wealth,
            ),
            season=SeasonStatusOut(
                season_code=season_win.code,
                season_label=season_win.label,
                start_date=season_win.start_date,
                end_date=season_win.end_date,
                days_remaining=days_remaining,
                rank_number=season_meta["rank_number"],
                rank_code=season_meta["rank_code"],
                rank_title=season_meta["rank_title"],
                sub_level=season_meta["sub_level"],
                season_step=season_meta["season_step"],
                season_xp=user.profile.season_xp,
                xp_into_step=season_meta["xp_into_step"],
                xp_to_next_step=season_meta["xp_to_next_step"],
                image_path=season_meta["image_path"],
                accent_hex=season_meta["accent_hex"],
                tasks_completed=tasks_completed,
                tasks_total=tasks_total,
                completion_pct=completion_pct,
                qualified_80pct=completion_pct >= SEASON_TASK_QUALIFY_PCT,
                consecutive_80pct_seasons=user.profile.consecutive_80pct_seasons,
                bonus_months_earned=user.profile.bonus_months_earned,
            ),
            membership=MembershipStatusOut(
                subscription_plan="Free",
                trial_started_at=user.profile.trial_started_at,
                membership_expires_at=user.profile.membership_expires_at,
                days_remaining=membership_days,
                consecutive_80pct_seasons=user.profile.consecutive_80pct_seasons,
                bonus_months_earned=user.profile.bonus_months_earned,
            ),
        ),
        preferences=UserPreferencesOut(
            theme="light" if user.preferences.theme == "light" else "dark",
            reduced_motion=user.preferences.reduced_motion,
            timezone=user.preferences.timezone,
        ),
        devices=devices_out,
    )


@router.post("/session", response_model=AuthHydrationOut)
def sync_session(
    request: Request,
    body: DeviceRegistrationIn | None = None,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    device_key = (body.device_key if body and body.device_key else x_device_id) or "web-browser"
    ua = request.headers.get("user-agent", "Web Browser")
    device_name = (
        (body.device_name if body and body.device_name else x_device_name)
        or (ua[:60] if ua else "Web Browser")
    )
    platform = (body.platform if body and body.platform else None) or "Web"
    client_ip = request.client.host if request.client else None

    user, _ = _ensure_user_hydrated(db, identity, device_key, device_name, platform, client_ip)
    return serialize_hydration(db, user)


@router.get("/me", response_model=AuthHydrationOut)
def get_me(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    ua = request.headers.get("user-agent", "Web Browser")
    client_ip = request.client.host if request.client else None
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        x_device_id or "web-browser",
        x_device_name or (ua[:60] if ua else "Web Browser"),
        "Web",
        client_ip,
    )
    return serialize_hydration(db, user)


@router.post("/signup", status_code=status.HTTP_201_CREATED)
def email_signup(
    body: EmailSignupIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    clean_email = body.email.strip().lower()
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")

    existing = db.query(User).filter(User.email == clean_email).first()
    if existing:
        if existing.password_hash:
            raise HTTPException(status_code=409, detail="An account with this email already exists. Please sign in.")
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists via Google Sign-In. Sign in with Google or use Forgot Password to set a password.",
        )

    display_name = body.full_name.strip() or clean_email.split("@")[0].replace(".", " ").title()
    uid = existing.supabase_uid if existing else str(uuid.uuid4())
    identity = AuthenticatedIdentity(
        supabase_uid=uid,
        email=clean_email,
        full_name=display_name,
        provider="email",
    )
    ua = request.headers.get("user-agent", "Web Browser")
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        x_device_id or "web-browser",
        x_device_name or (ua[:60] if ua else "Web Browser"),
        "Web",
        request.client.host if request.client else None,
    )
    user.password_hash = _hash_password(body.password)
    user.auth_provider = "email"
    if body.full_name.strip() and user.profile:
        user.profile.name = body.full_name.strip()
    db.commit()
    db.refresh(user)
    return {
        "access_token": _issue_arise_token(user, settings),
        "email": user.email,
        "hydration": serialize_hydration(db, user),
    }


@router.post("/login")
def email_login(
    body: EmailLoginIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    clean_email = body.email.strip().lower()
    user = db.query(User).filter(User.email == clean_email).first()
    now = datetime.now(timezone.utc)
    if user and user.scheduled_purge_at is not None:
        exp = user.scheduled_purge_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= now:
            clear_hydration_runtime_cache(user.supabase_uid)
            purge_user_completely(db, user)
            db.commit()
            user = None
    if not user or not _verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    ua = request.headers.get("user-agent", "Web Browser")
    identity = AuthenticatedIdentity(
        supabase_uid=user.supabase_uid,
        email=user.email,
        full_name=user.profile.name if user.profile else clean_email.split("@")[0],
        provider=user.auth_provider or "email",
    )
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        x_device_id or "web-browser",
        x_device_name or (ua[:60] if ua else "Web Browser"),
        "Web",
        request.client.host if request.client else None,
    )
    return {
        "access_token": _issue_arise_token(user, settings),
        "email": user.email,
        "hydration": serialize_hydration(db, user),
    }


@router.post("/forgot-password")
def forgot_password(
    body: ForgotPasswordIn,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    clean_email = body.email.strip().lower()
    user = db.query(User).filter(User.email == clean_email).first()
    code: str | None = None
    if user:
        code = f"{secrets.randbelow(900000) + 100000}"
        user.reset_code = hashlib.sha256(code.encode("utf-8")).hexdigest()
        user.reset_code_expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
        db.commit()

    payload = {
        "ok": True,
        "message": "If an account exists for that email, a 6-digit reset verification code has been issued.",
    }
    if settings.app_env != "production" and code:
        payload["dev_reset_code"] = code
    return payload


@router.post("/reset-password")
def reset_password(
    body: ResetPasswordIn,
    db: Session = Depends(get_db),
):
    clean_email = body.email.strip().lower()
    user = db.query(User).filter(User.email == clean_email).first()
    now = datetime.now(timezone.utc)
    exp = user.reset_code_expires_at if user else None
    if exp and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)

    submitted_hash = hashlib.sha256(body.code.strip().encode("utf-8")).hexdigest()
    if not user or not user.reset_code or not hmac.compare_digest(user.reset_code, submitted_hash) or not exp or exp < now:
        raise HTTPException(
            status_code=400,
            detail="Invalid or expired verification code.",
        )

    user.password_hash = _hash_password(body.new_password)
    user.reset_code = None
    user.reset_code_expires_at = None
    db.commit()
    return {"ok": True, "message": "Password updated successfully. You can now sign in."}


@router.get("/google/url")
def get_google_oauth_url(settings: Settings = Depends(get_settings)):
    if not settings.google_client_id.strip() or not settings.google_client_secret.strip():
        return {
            "configured": False,
            "authorize_url": None,
            "local_preview_allowed": bool(settings.allow_local_dev_auth and settings.app_env != "production"),
        }
    params = urlencode(
        {
            "client_id": settings.google_client_id.strip(),
            "redirect_uri": settings.google_redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "access_type": "offline",
            "prompt": "select_account",
        }
    )
    return {
        "configured": True,
        "authorize_url": f"https://accounts.google.com/o/oauth2/v2/auth?{params}",
        "local_preview_allowed": bool(settings.allow_local_dev_auth and settings.app_env != "production"),
    }


@router.get("/google/callback")
def google_oauth_callback(
    request: Request,
    code: str = Query(default=""),
    error: str = Query(default=""),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    if error or not code:
        safe_err = urlencode({"error": error or "google_auth_cancelled"})
        return RedirectResponse(f"{settings.frontend_url}/login?{safe_err}")
    if not settings.google_client_id.strip() or not settings.google_client_secret.strip():
        return RedirectResponse(f"{settings.frontend_url}/login?error=google_not_configured")

    tok_resp = httpx.post(
        "https://oauth2.googleapis.com/token",
        data={
            "client_id": settings.google_client_id.strip(),
            "client_secret": settings.google_client_secret.strip(),
            "code": code,
            "grant_type": "authorization_code",
            "redirect_uri": settings.google_redirect_uri,
        },
        timeout=10.0,
    )
    if tok_resp.status_code != 200:
        return RedirectResponse(f"{settings.frontend_url}/login?error=google_token_exchange_failed")

    access_tok = tok_resp.json().get("access_token")
    info_resp = httpx.get(
        "https://www.googleapis.com/oauth2/v3/userinfo",
        headers={"Authorization": f"Bearer {access_tok}"},
        timeout=10.0,
    )
    if info_resp.status_code != 200:
        return RedirectResponse(f"{settings.frontend_url}/login?error=google_userinfo_failed")

    info = info_resp.json()
    if info.get("email_verified") is False:
        return RedirectResponse(f"{settings.frontend_url}/login?error=google_email_unverified")
    email = str(info.get("email") or "").lower().strip()
    sub = str(info.get("sub") or f"google-{email}")
    full_name = str(info.get("name") or email.split("@")[0].title())
    avatar = info.get("picture")
    if not email:
        return RedirectResponse(f"{settings.frontend_url}/login?error=google_email_missing")

    identity = AuthenticatedIdentity(
        supabase_uid=sub,
        email=email,
        full_name=full_name,
        avatar_url=str(avatar) if avatar else None,
        provider="google",
    )
    ua = request.headers.get("user-agent", "Web Browser")
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        "web-google",
        ua[:60] if ua else "Web Browser",
        "Web",
        request.client.host if request.client else None,
    )
    jwt_token = _issue_arise_token(user, settings)
    resp = RedirectResponse(f"{settings.frontend_url}/")
    resp.set_cookie(
        key="arise_session_token",
        value=jwt_token,
        max_age=1209600,
        path="/",
        samesite="lax",
    )
    return resp


@router.post("/google-preview")
def google_preview_login(
    body: GooglePreviewIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    if not settings.allow_local_dev_auth or settings.app_env == "production":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Local Gmail preview login is disabled in production.",
        )

    clean_email = body.email.strip().lower()
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Enter a valid Gmail address.")

    display_name = body.full_name.strip() or clean_email.split("@")[0].replace(".", " ").title()
    existing = db.query(User).filter(User.email == clean_email).first()
    uid = existing.supabase_uid if existing else str(uuid.uuid4())
    identity = AuthenticatedIdentity(
        supabase_uid=uid,
        email=clean_email,
        full_name=display_name,
        provider="google",
    )
    ua = request.headers.get("user-agent", "Web Browser")
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        x_device_id or "web-browser",
        x_device_name or (ua[:60] if ua else "Web Browser"),
        "Web",
        request.client.host if request.client else None,
    )
    return {
        "access_token": _issue_arise_token(user, settings),
        "email": user.email,
        "hydration": serialize_hydration(db, user),
    }
