from functools import lru_cache
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "ARISE API"
    app_env: str = "development"
    database_url: str = "sqlite:///./arise_dev.db"
    supabase_url: str = ""
    supabase_jwt_secret: str = ""
    auth_jwt_secret: str = "arise-local-enterprise-auth-secret-key-2026"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    allow_local_dev_auth: bool = False
    frontend_url: str = "http://127.0.0.1:3000"
    strava_client_id: str = ""
    strava_client_secret: str = ""
    strava_redirect_uri: str = "http://127.0.0.1:8000/api/v1/integrations/strava/callback"
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://127.0.0.1:8000/api/v1/auth/google/callback"

    @field_validator("frontend_url")
    @classmethod
    def _normalize_frontend_url(cls, v: str) -> str:
        return v.strip().rstrip("/")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip().rstrip("/") for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
