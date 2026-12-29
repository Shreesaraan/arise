from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session
from app.api.routes.auth import _ensure_user_hydrated
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.user import User


def hydrate_user_from_request(
    request: Request,
    x_device_id: str | None,
    x_device_name: str | None,
    identity: AuthenticatedIdentity,
    db: Session,
    *,
    require_active: bool = True,
) -> User:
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
    if require_active and not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is scheduled for deletion. Recover your account within the 14-day grace period to continue.",
        )
    return user


def get_current_hydrated_user(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
) -> User:
    return hydrate_user_from_request(request, x_device_id, x_device_name, identity, db, require_active=True)
