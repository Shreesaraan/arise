from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Header, Request, status
from sqlalchemy.orm import Session
from app.api.routes.auth import (
    _ensure_user_hydrated,
    clear_hydration_runtime_cache,
    mark_user_active_state,
    serialize_hydration,
)
from app.services.account_lifecycle import DELETION_GRACE_DAYS, purge_user_completely
from app.services.response_cache import invalidate_user_cache
from app.core.progression import BONUS_MEMBERSHIP_DAYS
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.user import User, UserDevice, UserProfile
from app.schemas.user import (
    AuthHydrationOut,
    OnboardingSetupIn,
    PreferencesUpdateIn,
    ProfileUpdateIn,
    UserDeviceOut,
)

router = APIRouter(prefix="/users", tags=["Users & Devices"])


def _get_hydrated_user(
    request: Request,
    db: Session,
    identity: AuthenticatedIdentity,
    device_key: str | None,
    device_name: str | None,
):
    ua = request.headers.get("user-agent", "Web Browser")
    client_ip = request.client.host if request.client else None
    user, _ = _ensure_user_hydrated(
        db,
        identity,
        device_key or "web-browser",
        device_name or (ua[:60] if ua else "Web Browser"),
        "Web",
        client_ip,
    )
    return user


@router.get("/check-user-id/{user_id_tag}")
def check_user_id_availability(
    user_id_tag: str,
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    normalized = user_id_tag.strip().lower()
    if len(normalized) < 3 or len(normalized) > 24 or not normalized.replace("_", "").isalnum():
        return {"user_id_tag": normalized, "available": False, "reason": "Use 3-24 letters, numbers, or _"}

    taken = (
        db.query(UserProfile)
        .filter(UserProfile.user_id_tag == normalized)
        .first()
    )
    if taken and taken.user and taken.user.email != identity.email:
        return {"user_id_tag": normalized, "available": False, "reason": "User ID already claimed"}

    return {"user_id_tag": normalized, "available": True, "reason": None}


@router.post("/me/onboarding", response_model=AuthHydrationOut)
def complete_onboarding(
    body: OnboardingSetupIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _get_hydrated_user(request, db, identity, x_device_id, x_device_name)

    if user.profile.onboarding_completed and user.profile.user_id_tag:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only one unique User ID is permitted per Gmail account.",
        )

    normalized_uid = body.user_id_tag.strip().lower()
    conflict = (
        db.query(UserProfile)
        .filter(UserProfile.user_id_tag == normalized_uid, UserProfile.user_id != user.id)
        .first()
    )
    if conflict:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="User ID is already taken.",
        )

    now = datetime.now(timezone.utc)
    user.profile.name = body.name.strip()
    user.profile.user_id_tag = normalized_uid
    user.profile.handle = f"@{normalized_uid}"
    user.profile.dob = body.dob
    user.profile.city = body.city.strip()
    user.profile.onboarding_completed = True
    user.profile.subscription_plan = "Free"
    user.profile.trial_started_at = now
    user.profile.membership_expires_at = None

    db.commit()
    db.refresh(user)
    invalidate_user_cache(db, user.id)
    return serialize_hydration(db, user, now)


@router.patch("/me/profile", response_model=AuthHydrationOut)
def update_my_profile(
    body: ProfileUpdateIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _get_hydrated_user(request, db, identity, x_device_id, x_device_name)

    if body.name is not None:
        user.profile.name = body.name.strip()
    if body.dob is not None:
        user.profile.dob = body.dob
    if body.city is not None:
        user.profile.city = body.city.strip()
    if "avatar_url" in body.model_fields_set:
        user.profile.avatar_url = body.avatar_url
    if body.class_archetype is not None:
        user.profile.class_archetype = body.class_archetype.strip()

    db.commit()
    db.refresh(user)
    invalidate_user_cache(db, user.id)
    return serialize_hydration(db, user)


@router.patch("/me/preferences", response_model=AuthHydrationOut)
def update_my_preferences(
    body: PreferencesUpdateIn,
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _get_hydrated_user(request, db, identity, x_device_id, x_device_name)

    if body.theme is not None:
        user.preferences.theme = body.theme
    if body.reduced_motion is not None:
        user.preferences.reduced_motion = body.reduced_motion
    if body.timezone is not None:
        user.preferences.timezone = body.timezone.strip()

    db.commit()
    db.refresh(user)
    invalidate_user_cache(db, user.id)
    return serialize_hydration(db, user)


@router.get("/me/devices", response_model=list[UserDeviceOut])
def list_my_devices(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    user = _get_hydrated_user(request, db, identity, x_device_id, x_device_name)
    devices = sorted(
        db.query(UserDevice).filter(UserDevice.user_id == user.id).all(),
        key=lambda d: d.last_seen_at,
        reverse=True,
    )
    return [
        UserDeviceOut(
            id=d.id,
            device_key=d.device_key,
            device_name=d.device_name,
            platform=d.platform,
            last_ip=d.last_ip,
            last_seen_at=d.last_seen_at,
        )
        for d in devices
    ]


@router.delete("/me/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_my_device(
    device_id: str,
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    device = db.query(UserDevice).filter(UserDevice.id == device_id).first()
    if (
        not device
        or not device.user
        or (
            device.user.supabase_uid != identity.supabase_uid
            and device.user.email != identity.email
        )
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found.")
    user_id = device.user_id
    db.delete(device)
    db.commit()
    invalidate_user_cache(db, user_id, include_devices=True)
    return None


@router.delete("/me", response_model=AuthHydrationOut)
def schedule_my_account_deletion(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    """Schedules the account and all associated DB data for permanent deletion after 14 days."""
    user = _get_hydrated_user(request, db, identity, x_device_id, x_device_name)
    now = datetime.now(timezone.utc)
    user.is_active = False
    user.deletion_requested_at = now
    user.scheduled_purge_at = now + timedelta(days=DELETION_GRACE_DAYS)
    user.reset_code = None
    user.reset_code_expires_at = None
    db.query(UserDevice).filter(UserDevice.user_id == user.id).delete(synchronize_session=False)
    db.commit()
    mark_user_active_state(user.supabase_uid, False)
    invalidate_user_cache(db, user.id, include_tasks=True, include_devices=True)
    db.refresh(user)
    return serialize_hydration(db, user, now)


@router.post("/me/recover", response_model=AuthHydrationOut)
def recover_my_account(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    """Restores a deleted account if requested within the 14-day recovery window."""
    user = db.query(User).filter(User.supabase_uid == identity.supabase_uid).first()
    if not user:
        user = db.query(User).filter(User.email == identity.email).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Account not found or its 14-day recovery window has already expired.",
        )

    now = datetime.now(timezone.utc)
    if user.scheduled_purge_at is not None:
        exp = user.scheduled_purge_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= now:
            clear_hydration_runtime_cache(user.supabase_uid)
            purge_user_completely(db, user)
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="The 14-day recovery window has expired and all data has been permanently deleted.",
            )

    user.is_active = True
    user.deletion_requested_at = None
    user.scheduled_purge_at = None
    db.commit()
    mark_user_active_state(user.supabase_uid, True)
    invalidate_user_cache(db, user.id, include_tasks=True, include_devices=True)
    hydrated = _get_hydrated_user(request, db, identity, x_device_id, x_device_name)
    return serialize_hydration(db, hydrated, now)
