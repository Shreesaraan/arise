from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session
from app.api.deps import get_current_hydrated_user, hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response
from app.core.progression import (
    get_current_season_window,
    resolve_level_from_xp,
    resolve_seasonal_rank,
)
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.modules import FriendConnection
from app.models.season import OverviewHabit, XpLedgerEvent
from app.models.user import User, UserProfile
from app.services.pg_fast_queries import fetch_friends_json
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres

router = APIRouter(prefix="/friends", tags=["Friends"])


class FriendRequestIn(BaseModel):
    user_id_tag: str = Field(min_length=2, max_length=32)


def _friend_summary_card(profile: UserProfile) -> dict:
    level, _, _ = resolve_level_from_xp(profile.xp)
    season_meta = resolve_seasonal_rank(profile.season_xp)
    return {
        "user_id": profile.user_id,
        "name": profile.name,
        "user_name": profile.user_id_tag or profile.handle.lstrip("@"),
        "handle": profile.handle,
        "city": profile.city,
        "dob": profile.dob.isoformat() if profile.dob else None,
        "avatar_url": profile.avatar_url,
        "class_archetype": profile.class_archetype,
        "level": level,
        "rank_number": season_meta["rank_number"],
        "rank_code": season_meta["rank_code"],
        "rank_title": season_meta["rank_title"],
        "sub_level": season_meta["sub_level"],
        "image_path": season_meta["image_path"],
        "accent_hex": season_meta["accent_hex"],
        "streak_days": profile.streak_days,
    }


def _friend_summary_card_from_row(row: dict) -> dict:
    level, _, _ = resolve_level_from_xp(int(row["xp"]))
    season_meta = resolve_seasonal_rank(int(row["season_xp"]))
    return {
        "connection_id": row["connection_id"],
        "user_id": row["user_id"],
        "name": row["name"],
        "user_name": row["user_id_tag"] or str(row["handle"]).lstrip("@"),
        "handle": row["handle"],
        "city": row["city"],
        "dob": row["dob"],
        "avatar_url": row["avatar_url"],
        "class_archetype": row["class_archetype"],
        "level": level,
        "rank_number": season_meta["rank_number"],
        "rank_code": season_meta["rank_code"],
        "rank_title": season_meta["rank_title"],
        "sub_level": season_meta["sub_level"],
        "image_path": season_meta["image_path"],
        "accent_hex": season_meta["accent_hex"],
        "streak_days": int(row["streak_days"]),
    }


def _build_friends_payload(db: Session, user_id: str) -> dict:
    friends = []
    incoming = []
    outgoing = []

    if is_postgres(db):
        rows = fetch_friends_json(db, user_id)
        for row in rows:
            card = _friend_summary_card_from_row(row)
            if row["status"] == "accepted":
                friends.append(card)
            elif row["addressee_id"] == user_id:
                incoming.append(card)
            else:
                outgoing.append(card)
    else:
        rows = (
            db.query(FriendConnection)
            .filter(
                or_(
                    FriendConnection.requester_id == user_id,
                    FriendConnection.addressee_id == user_id,
                )
            )
            .order_by(FriendConnection.updated_at.desc())
            .all()
        )
        other_ids = list({
            conn.addressee_id if conn.requester_id == user_id else conn.requester_id
            for conn in rows
        })
        profiles_by_id = (
            {
                p.user_id: p
                for p in db.query(UserProfile)
                .join(User, User.id == UserProfile.user_id)
                .filter(UserProfile.user_id.in_(other_ids), User.is_active.is_(True))
                .all()
            }
            if other_ids
            else {}
        )
        for conn in rows:
            other_id = conn.addressee_id if conn.requester_id == user_id else conn.requester_id
            other_profile = profiles_by_id.get(other_id)
            if not other_profile:
                continue
            card = _friend_summary_card(other_profile)
            card["connection_id"] = conn.id
            if conn.status == "accepted":
                friends.append(card)
            elif conn.addressee_id == user_id:
                incoming.append(card)
            else:
                outgoing.append(card)

    return cache_set(
        db,
        "resp",
        (user_id, "friends"),
        {
            "friends": friends,
            "incoming_requests": incoming,
            "outgoing_requests": outgoing,
        },
    )


@router.get("")
def list_friends(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "friends")
    if cached is not None:
        return cached
    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)
    return _build_friends_payload(db, user.id)


@router.get("/search")
def search_users_for_friends(
    q: str = Query(min_length=1, max_length=60),
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    clean = q.strip().lstrip("@").lower()
    profiles = (
        db.query(UserProfile)
        .join(User, User.id == UserProfile.user_id)
        .filter(
            User.is_active.is_(True),
            UserProfile.user_id != user.id,
            or_(
                UserProfile.user_id_tag.ilike(f"%{clean}%"),
                UserProfile.handle.ilike(f"%{clean}%"),
                UserProfile.name.ilike(f"%{clean}%"),
            ),
        )
        .limit(12)
        .all()
    )

    existing_conns = (
        db.query(FriendConnection)
        .filter(
            or_(
                FriendConnection.requester_id == user.id,
                FriendConnection.addressee_id == user.id,
            )
        )
        .all()
    )
    status_by_uid: dict[str, str] = {}
    for c in existing_conns:
        other = c.addressee_id if c.requester_id == user.id else c.requester_id
        if c.status == "accepted":
            status_by_uid[other] = "accepted"
        elif c.requester_id == user.id:
            status_by_uid[other] = "outgoing"
        else:
            status_by_uid[other] = "incoming"

    out = []
    for p in profiles:
        card = _friend_summary_card(p)
        card["relationship"] = status_by_uid.get(p.user_id, "none")
        out.append(card)
    return out


@router.post("/request", status_code=status.HTTP_201_CREATED)
def send_friend_request(
    body: FriendRequestIn,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    clean = body.user_id_tag.strip().lstrip("@").lower()
    target = (
        db.query(UserProfile)
        .join(User, User.id == UserProfile.user_id)
        .filter(
            User.is_active.is_(True),
            or_(
                UserProfile.user_id_tag == clean,
                UserProfile.handle == f"@{clean}",
            ),
        )
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail=f"No hunter found with User ID @{clean}.")
    if target.user_id == user.id:
        raise HTTPException(status_code=400, detail="You cannot add yourself as a friend.")

    existing = (
        db.query(FriendConnection)
        .filter(
            or_(
                (FriendConnection.requester_id == user.id) & (FriendConnection.addressee_id == target.user_id),
                (FriendConnection.requester_id == target.user_id) & (FriendConnection.addressee_id == user.id),
            )
        )
        .first()
    )
    if existing:
        if existing.status == "accepted":
            return {"status": "accepted", "detail": "Already connected."}
        if existing.requester_id == target.user_id:
            existing.status = "accepted"
            db.commit()
            invalidate_user_cache(db, user.id, slots=("friends",))
            invalidate_user_cache(db, target.user_id, slots=("friends",))
            return {"status": "accepted", "detail": "Friend request accepted!"}
        return {"status": "pending", "detail": "Friend request already sent."}

    db.add(
        FriendConnection(
            requester_id=user.id,
            addressee_id=target.user_id,
            status="pending",
        )
    )
    db.commit()
    invalidate_user_cache(db, user.id, slots=("friends",))
    invalidate_user_cache(db, target.user_id, slots=("friends",))
    return {"status": "pending", "detail": f"Friend request sent to @{target.user_id_tag or clean}."}


@router.post("/{connection_id}/accept")
def accept_friend_request(
    connection_id: str,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    conn = (
        db.query(FriendConnection)
        .filter(
            FriendConnection.id == connection_id,
            FriendConnection.addressee_id == user.id,
        )
        .first()
    )
    if not conn:
        raise HTTPException(status_code=404, detail="Friend request not found.")
    conn.status = "accepted"
    db.commit()
    invalidate_user_cache(db, user.id)
    invalidate_user_cache(db, conn.requester_id)
    return {"ok": True, "status": "accepted"}


@router.delete("/{connection_id}")
def remove_or_decline_friend(
    connection_id: str,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    conn = (
        db.query(FriendConnection)
        .filter(
            FriendConnection.id == connection_id,
            or_(
                FriendConnection.requester_id == user.id,
                FriendConnection.addressee_id == user.id,
            ),
        )
        .first()
    )
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found.")
    other_id = conn.addressee_id if conn.requester_id == user.id else conn.requester_id
    db.delete(conn)
    db.commit()
    invalidate_user_cache(db, user.id)
    invalidate_user_cache(db, other_id)
    return {"ok": True}


@router.get("/{friend_user_id}/profile")
def get_friend_competitive_profile(
    friend_user_id: str,
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    """Returns strictly Profile, Character, Rank, Daily Momentum, and Attributes Web for an accepted friend."""
    conn = (
        db.query(FriendConnection)
        .filter(
            FriendConnection.status == "accepted",
            or_(
                (FriendConnection.requester_id == user.id) & (FriendConnection.addressee_id == friend_user_id),
                (FriendConnection.requester_id == friend_user_id) & (FriendConnection.addressee_id == user.id),
            ),
        )
        .first()
    )
    if not conn:
        raise HTTPException(status_code=403, detail="You must be connected friends to view this profile.")

    profile = (
        db.query(UserProfile)
        .join(User, User.id == UserProfile.user_id)
        .filter(UserProfile.user_id == friend_user_id, User.is_active.is_(True))
        .first()
    )
    if not profile:
        raise HTTPException(status_code=404, detail="Friend profile not found.")

    now = datetime.now(timezone.utc)
    today = now.date()
    level, xp_into, xp_next = resolve_level_from_xp(profile.xp)
    season_win = get_current_season_window(now)
    season_meta = resolve_seasonal_rank(profile.season_xp)

    habits = db.query(OverviewHabit).filter(OverviewHabit.user_id == friend_user_id).all()
    total_habits = len(habits)
    completed_habits = sum(1 for h in habits if h.completed_on == today)
    daily_pct = int(round((completed_habits / total_habits) * 100)) if total_habits > 0 else 0

    today_xp = (
        db.query(func.coalesce(func.sum(XpLedgerEvent.xp_delta), 0))
        .filter(XpLedgerEvent.user_id == friend_user_id, XpLedgerEvent.event_date == today)
        .scalar()
    )

    return {
        "profile": {
            "user_id": profile.user_id,
            "name": profile.name,
            "user_name": profile.user_id_tag or profile.handle.lstrip("@"),
            "handle": profile.handle,
            "city": profile.city,
            "dob": profile.dob.isoformat() if profile.dob else None,
            "avatar_url": profile.avatar_url,
            "class_archetype": profile.class_archetype,
            "level": level,
            "xp": profile.xp,
            "xp_into_level": xp_into,
            "xp_to_next_level": xp_next,
            "streak_days": profile.streak_days,
        },
        "character": {
            "rank_number": season_meta["rank_number"],
            "rank_code": season_meta["rank_code"],
            "rank_title": season_meta["rank_title"],
            "sub_level": season_meta["sub_level"],
            "season_label": season_win.label,
            "image_path": season_meta["image_path"],
            "accent_hex": season_meta["accent_hex"],
        },
        "daily_momentum": {
            "completed_habits": completed_habits,
            "total_habits": total_habits,
            "daily_pct": daily_pct,
            "today_xp_earned": max(0, int(today_xp or 0)),
            "streak_days": profile.streak_days,
        },
        "attributes": {
            "strength": profile.attr_strength,
            "vitality": profile.attr_vitality,
            "discipline": profile.attr_discipline,
            "focus": profile.attr_focus,
            "wisdom": profile.attr_wisdom,
            "wealth": profile.attr_wealth,
        },
    }
