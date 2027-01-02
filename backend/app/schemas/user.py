from datetime import date, datetime
import re
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


class AttributesOut(BaseModel):
    strength: int
    vitality: int
    discipline: int
    focus: int
    wisdom: int
    wealth: int


class SeasonStatusOut(BaseModel):
    season_code: str
    season_label: str
    start_date: date
    end_date: date
    days_remaining: int
    rank_number: int
    rank_code: str
    rank_title: str
    sub_level: int
    season_step: int
    season_xp: int
    xp_into_step: int
    xp_to_next_step: int
    image_path: str
    accent_hex: str
    tasks_completed: int
    tasks_total: int
    completion_pct: int
    qualified_80pct: bool
    consecutive_80pct_seasons: int
    bonus_months_earned: int


class MembershipStatusOut(BaseModel):
    subscription_plan: str
    trial_started_at: Optional[datetime] = None
    membership_expires_at: Optional[datetime] = None
    days_remaining: int
    consecutive_80pct_seasons: int
    bonus_months_earned: int


class SeasonHistoryEntryOut(BaseModel):
    season_code: str
    season_label: str
    start_date: date
    end_date: date
    is_current: bool = False
    season_xp: int
    rank_number: int
    rank_code: str
    rank_title: str
    sub_level: int
    season_step: int
    image_path: str
    accent_hex: str
    tasks_completed: int
    tasks_total: int
    completion_pct: int


class SeasonHistoryResponseOut(BaseModel):
    current_level: int
    total_xp: int
    highest_rank_number: int
    highest_rank_code: str
    highest_rank_title: str
    seasons: list[SeasonHistoryEntryOut]


class UserProfileOut(BaseModel):
    name: str
    handle: str
    user_id_tag: Optional[str] = None
    dob: Optional[date] = None
    city: str
    onboarding_completed: bool
    avatar_url: Optional[str] = None
    class_archetype: str
    level: int
    xp: int
    xp_into_level: int
    xp_to_next_level: int
    active_rank: str
    streak_days: int
    attributes: AttributesOut
    season: SeasonStatusOut
    membership: MembershipStatusOut


class UserPreferencesOut(BaseModel):
    theme: Literal["dark", "light"]
    reduced_motion: bool
    timezone: str


class UserDeviceOut(BaseModel):
    id: str
    device_key: str
    device_name: str
    platform: str
    last_ip: Optional[str] = None
    last_seen_at: datetime


class AccountDeletionStatusOut(BaseModel):
    pending: bool = False
    requested_at: Optional[datetime] = None
    scheduled_purge_at: Optional[datetime] = None
    days_remaining: int = 0


class AuthHydrationOut(BaseModel):
    id: str
    email: str
    auth_provider: str
    is_returning_user: bool
    welcome_message: str
    account_deletion: AccountDeletionStatusOut = Field(default_factory=AccountDeletionStatusOut)
    profile: UserProfileOut
    preferences: UserPreferencesOut
    devices: list[UserDeviceOut]


class OnboardingSetupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    user_id_tag: str = Field(min_length=3, max_length=24, pattern=r"^[a-zA-Z0-9_]+$")
    dob: date
    city: str = Field(min_length=2, max_length=120)


class ProfileUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    dob: Optional[date] = None
    city: Optional[str] = Field(default=None, min_length=2, max_length=120)
    avatar_url: Optional[str] = None
    class_archetype: Optional[str] = Field(default=None, min_length=2, max_length=40)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, val: Optional[str]) -> Optional[str]:
        if val is None or val == "":
            return val
        if len(val) > 1_500_000:
            raise ValueError("Avatar payload exceeds maximum 1.5 MB limit.")
        if val.startswith("https://") or val.startswith("http://"):
            return val
        if re.match(r"^data:image/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$", val):
            return val
        raise ValueError("Avatar must be an HTTP(S) URL or a PNG/JPEG/WebP/GIF image upload.")


class PreferencesUpdateIn(BaseModel):
    theme: Optional[Literal["dark", "light"]] = None
    reduced_motion: Optional[bool] = None
    timezone: Optional[str] = Field(default=None, min_length=2, max_length=64)


class DeviceRegistrationIn(BaseModel):
    device_key: Optional[str] = Field(default=None, max_length=128)
    device_name: Optional[str] = Field(default=None, max_length=160)
    platform: Optional[str] = Field(default="Web", max_length=64)


class SeasonalTaskOut(BaseModel):
    id: str
    season_code: str
    title: str
    category: str
    target_value: int
    current_value: int
    unit: str
    xp_reward: int
    attribute_key: str
    completed: bool


class OverviewHabitOut(BaseModel):
    id: str
    title: str
    category: str
    xp_reward: int
    attribute_key: str
    completed_today: bool
    streak_days: int


class OverviewHabitCreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=140)
    category: str = Field(default="Discipline", max_length=40)
    xp_reward: int = Field(default=25, ge=5, le=50)
    attribute_key: Literal["strength", "vitality", "discipline", "focus", "wisdom", "wealth"] = "discipline"


class OverviewDashboardOut(BaseModel):
    hydration: AuthHydrationOut
    habits: list[OverviewHabitOut]
    seasonal_tasks: list[SeasonalTaskOut]
    today_xp_earned: int
    finance_daily_xp_cap: int


class SimulateFinanceXpIn(BaseModel):
    entry_ref: str = Field(min_length=1, max_length=64)
    xp_amount: int = Field(default=25, ge=1, le=50)
