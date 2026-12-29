from datetime import datetime, timezone
from sqlalchemy import or_
from sqlalchemy.orm import Session
from app.models.modules import (
    BookEntry,
    FinanceAccount,
    FinanceBudget,
    FinanceInvestment,
    FinanceSavingsGoal,
    FinanceTransaction,
    FitnessDistanceOption,
    FitnessGear,
    FitnessGoal,
    FitnessPB,
    FitnessRace,
    FitnessRoutine,
    FitnessSession,
    FocusSession,
    FriendConnection,
    QuestItem,
    StravaConnection,
    TodoTask,
)
from app.models.season import HabitDailyLog, OverviewHabit, SeasonHistory, SeasonalTask, XpLedgerEvent
from app.models.user import User, UserDevice, UserPreferences, UserProfile
from app.services.response_cache import invalidate_user_cache

DELETION_GRACE_DAYS = 14


def purge_user_completely(db: Session, user: User) -> None:
    """Permanently removes a user and every related record across all DB tables."""
    uid = user.id
    for model in (
        HabitDailyLog,
        OverviewHabit,
        SeasonalTask,
        SeasonHistory,
        XpLedgerEvent,
        FitnessSession,
        FitnessRoutine,
        FitnessPB,
        FitnessGoal,
        FitnessGear,
        FitnessRace,
        FitnessDistanceOption,
        FinanceTransaction,
        FinanceBudget,
        FinanceSavingsGoal,
        FinanceInvestment,
        FinanceAccount,
        FocusSession,
        TodoTask,
        BookEntry,
        QuestItem,
        StravaConnection,
        UserDevice,
        UserPreferences,
        UserProfile,
    ):
        db.query(model).filter(model.user_id == uid).delete(synchronize_session=False)

    db.query(FriendConnection).filter(
        or_(FriendConnection.requester_id == uid, FriendConnection.addressee_id == uid)
    ).delete(synchronize_session=False)

    invalidate_user_cache(db, uid, include_tasks=True, include_devices=True)
    db.query(User).filter(User.id == uid).delete(synchronize_session=False)


def purge_expired_deleted_accounts(db: Session, now: datetime | None = None) -> int:
    """Permanently deletes all accounts whose 14-day recovery window has elapsed."""
    ref_now = now or datetime.now(timezone.utc)
    candidates = db.query(User).filter(User.scheduled_purge_at.isnot(None)).all()
    purged = 0
    for candidate in candidates:
        exp = candidate.scheduled_purge_at
        if exp is None:
            continue
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= ref_now:
            purge_user_completely(db, candidate)
            purged += 1
    if purged:
        db.commit()
    return purged
