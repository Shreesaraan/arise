import uuid
from datetime import date, datetime, timezone
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.db.session import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class SeasonalTask(Base):
    __tablename__ = "seasonal_tasks"
    __table_args__ = (
        Index("ix_seasonal_tasks_user_season_created", "user_id", "season_code", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    season_code: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    metric_key: Mapped[str] = mapped_column(String(40), default="fitness_sessions", nullable=False)
    target_value: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    current_value: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    unit: Mapped[str] = mapped_column(String(32), default="tasks", nullable=False)
    xp_reward: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    attribute_key: Mapped[str] = mapped_column(String(24), default="discipline", nullable=False)
    completed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class OverviewHabit(Base):
    __tablename__ = "overview_habits"
    __table_args__ = (
        Index("ix_overview_habits_user_created", "user_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(140), nullable=False)
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(16), default="Medium", nullable=False)
    cadence: Mapped[str] = mapped_column(String(16), default="daily", nullable=False)
    frequency: Mapped[str] = mapped_column(String(32), default="Daily", nullable=False)
    target_value: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    unit: Mapped[str] = mapped_column(String(32), default="session", nullable=False)
    time_of_day: Mapped[str] = mapped_column(String(24), default="Morning", nullable=False)
    xp_reward: Mapped[int] = mapped_column(Integer, default=25, nullable=False)
    attribute_key: Mapped[str] = mapped_column(String(24), default="discipline", nullable=False)
    completed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    skipped_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    streak_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class HabitDailyLog(Base):
    __tablename__ = "habit_daily_logs"
    __table_args__ = (
        UniqueConstraint("habit_id", "log_date", name="uq_habit_log_date"),
        Index("ix_habit_logs_user_status_date", "user_id", "status", "log_date"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    habit_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("overview_habits.id", ondelete="CASCADE"), index=True, nullable=False
    )
    log_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="done", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class XpLedgerEvent(Base):
    __tablename__ = "xp_ledger_events"
    __table_args__ = (
        Index("ix_xp_ledger_user_date_source", "user_id", "event_date", "source_type"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    source_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    source_ref_id: Mapped[str] = mapped_column(String(64), nullable=False)
    event_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    xp_delta: Mapped[int] = mapped_column(Integer, nullable=False)
    attribute_key: Mapped[str] = mapped_column(String(24), nullable=False)
    attribute_delta: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class SeasonHistory(Base):
    __tablename__ = "season_history"
    __table_args__ = (
        UniqueConstraint("user_id", "season_code", name="uq_season_history_user_code"),
        Index("ix_season_history_user_start", "user_id", "start_date"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    season_code: Mapped[str] = mapped_column(String(16), nullable=False)
    season_label: Mapped[str] = mapped_column(String(48), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    final_season_xp: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rank_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    rank_code: Mapped[str] = mapped_column(String(8), default="E", nullable=False)
    rank_title: Mapped[str] = mapped_column(String(32), default="Awakening", nullable=False)
    sub_level: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    season_step: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    image_path: Mapped[str] = mapped_column(String(120), default="/art/rank-e-1.jpg", nullable=False)
    accent_hex: Mapped[str] = mapped_column(String(16), default="#64748b", nullable=False)
    tasks_completed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tasks_total: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_pct: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    archived_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
