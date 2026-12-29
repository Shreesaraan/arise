from dataclasses import dataclass
from functools import lru_cache
from typing import Optional
import jwt
from jwt import PyJWKClient
from fastapi import Depends, HTTPException, Header, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from app.core.config import Settings, get_settings

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class AuthenticatedIdentity:
    supabase_uid: str
    email: str
    full_name: str
    avatar_url: Optional[str] = None
    provider: str = "google"


@lru_cache(maxsize=4)
def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    return PyJWKClient(jwks_url, cache_keys=True)


def verify_supabase_token(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
    x_dev_email: Optional[str] = Header(default=None),
) -> AuthenticatedIdentity:
    # Optional explicit local dev bypass ONLY when ALLOW_LOCAL_DEV_AUTH=true and not production
    if (
        settings.allow_local_dev_auth
        and settings.app_env != "production"
        and x_dev_email
        and not credentials
    ):
        local_name = x_dev_email.split("@")[0].replace(".", " ").title()
        return AuthenticatedIdentity(
            supabase_uid=f"dev-{x_dev_email}",
            email=x_dev_email.lower().strip(),
            full_name=local_name,
            provider="google",
        )

    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token. Sign in to continue.",
        )

    token = credentials.credentials
    payload: dict | None = None

    # 1. Try ARISE-issued enterprise email/password session JWT first
    auth_secret = settings.auth_jwt_secret or settings.supabase_jwt_secret
    if auth_secret:
        try:
            candidate = jwt.decode(
                token,
                auth_secret,
                algorithms=["HS256"],
                audience="arise-app",
            )
            if candidate.get("iss") == "arise-auth":
                payload = candidate
        except jwt.PyJWTError:
            payload = None

    # 2. Fall back to Supabase JWT verification (supports both ES256/RS256 JWKS and HS256 Legacy Secret)
    if payload is None:
        last_err: Exception | None = None
        alg = "HS256"
        try:
            alg = str((jwt.get_unverified_header(token) or {}).get("alg") or "HS256").upper()
        except jwt.PyJWTError:
            alg = "HS256"

        if alg != "HS256" and settings.supabase_url:
            try:
                jwks_url = f"{settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
                signing_key = _get_jwks_client(jwks_url).get_signing_key_from_jwt(token)
                payload = jwt.decode(
                    token,
                    signing_key.key,
                    algorithms=[alg],
                    audience="authenticated",
                )
            except Exception as exc:
                last_err = exc
                payload = None

        if payload is None and settings.supabase_jwt_secret:
            try:
                payload = jwt.decode(
                    token,
                    settings.supabase_jwt_secret,
                    algorithms=["HS256"],
                    audience="authenticated",
                )
            except jwt.PyJWTError as exc:
                last_err = exc
                payload = None

        if payload is None:
            if not settings.supabase_jwt_secret and not settings.supabase_url:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Supabase authentication is not configured on the backend.",
                )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid or expired session token: {last_err or 'verification failed'}",
            )

    sub = payload.get("sub")
    email = payload.get("email")
    if not sub or not email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token missing required user claims (sub/email).",
        )

    meta = payload.get("user_metadata") or {}
    app_meta = payload.get("app_metadata") or {}
    full_name = (
        meta.get("full_name")
        or meta.get("name")
        or email.split("@")[0].replace(".", " ").title()
    )
    avatar_url = meta.get("avatar_url") or meta.get("picture")
    provider = app_meta.get("provider") or "google"

    return AuthenticatedIdentity(
        supabase_uid=str(sub),
        email=str(email).lower().strip(),
        full_name=str(full_name),
        avatar_url=str(avatar_url) if avatar_url else None,
        provider=str(provider),
    )
