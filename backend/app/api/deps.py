from fastapi import Depends, Header, Request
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
    return user


def get_current_hydrated_user(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
) -> User:
    return hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)
