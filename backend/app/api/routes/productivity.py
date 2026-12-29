from datetime import datetime, timezone
import uuid
from typing import Literal
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.api.deps import get_current_hydrated_user, hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response, serialize_hydration
from app.core.progression import get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.modules import BookEntry, FocusSession, TodoTask
from app.models.user import User
from app.services.pg_fast_queries import fetch_productivity_json
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres, run_parallel_queries
from app.services.season_xp import grant_xp_with_guardrails, revoke_xp_event

router = APIRouter(prefix="/productivity", tags=["Productivity"])


class FocusSessionIn(BaseModel):
    task_title: str = Field(min_length=1, max_length=160)
    category: str = Field(default="Deep Work", max_length=40)
    duration_min: int = Field(ge=1, le=240)


class TodoIn(BaseModel):
    title: str = Field(min_length=1, max_length=180)
    priority: Literal["Low", "Medium", "High"] = "Medium"
    due_label: str = Field(default="Today", max_length=40)


class TodoStatusIn(BaseModel):
    status: Literal["todo", "in_progress", "completed"]


class BookIn(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    author: str = Field(min_length=1, max_length=120)
    total_pages: int = Field(gt=0, le=5000)


class BookPageIn(BaseModel):
    current_page: int = Field(ge=0)


class BookStatusIn(BaseModel):
    status: Literal["reading", "yet_to_read", "completed"]


def _serialize_productivity(db: Session, user: User) -> dict:
    user_id = user.id
    task_counts: tuple[int, int] | None = None

    if is_postgres(db):
        season = get_current_season_window(datetime.now(timezone.utc))
        raw = fetch_productivity_json(db, user_id, season.code)
        tc = raw.get("task_counts")
        if isinstance(tc, list) and len(tc) == 2:
            task_counts = (int(tc[0] or 0), int(tc[1] or 0))
        sessions_out = [
            {
                "id": s["id"],
                "task_title": s["task_title"],
                "category": s["category"],
                "duration_min": s["duration_min"],
                "xp_earned": s["xp_earned"],
                "completed_at": str(s["completed_at"]),
            }
            for s in raw["sessions"]
        ]
        todos_out = [
            {
                "id": t["id"],
                "title": t["title"],
                "priority": t["priority"],
                "due_label": t["due_label"],
                "status": t["status"],
            }
            for t in raw["todos"]
        ]
        books_out = [
            {
                "id": b["id"],
                "title": b["title"],
                "author": b["author"],
                "total_pages": b["total_pages"],
                "current_page": b["current_page"],
                "status": b["status"],
            }
            for b in raw["books"]
        ]
    else:
        def _load_sessions(s: Session):
            return [
                {
                    "id": row.id,
                    "task_title": row.task_title,
                    "category": row.category,
                    "duration_min": row.duration_min,
                    "xp_earned": row.xp_earned,
                    "completed_at": row.completed_at.isoformat(),
                }
                for row in s.query(FocusSession)
                .filter(FocusSession.user_id == user_id)
                .order_by(FocusSession.completed_at.desc())
                .all()
            ]

        def _load_todos(s: Session):
            return [
                {
                    "id": t.id,
                    "title": t.title,
                    "priority": t.priority,
                    "due_label": t.due_label,
                    "status": t.status,
                }
                for t in s.query(TodoTask)
                .filter(TodoTask.user_id == user_id)
                .order_by(TodoTask.created_at.desc())
                .all()
            ]

        def _load_books(s: Session):
            return [
                {
                    "id": b.id,
                    "title": b.title,
                    "author": b.author,
                    "total_pages": b.total_pages,
                    "current_page": b.current_page,
                    "status": b.status,
                }
                for b in s.query(BookEntry)
                .filter(BookEntry.user_id == user_id)
                .order_by(BookEntry.created_at.desc())
                .all()
            ]

        sessions_out, todos_out, books_out = run_parallel_queries(db, _load_sessions, _load_todos, _load_books)

    result = {
        "hydration": serialize_hydration(db, user, task_counts=task_counts),
        "sessions": sessions_out,
        "todos": todos_out,
        "books": books_out,
    }
    return cache_set(db, "resp", (user_id, "productivity"), result)


@router.get("")
def get_productivity(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "productivity")
    if cached is not None:
        return cached
    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)
    return _serialize_productivity(db, user)


@router.post("/focus", status_code=status.HTTP_201_CREATED)
def log_focus_session(body: FocusSessionIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    xp = min(45, max(10, round(body.duration_min * 0.48)))
    row = FocusSession(
        id=str(uuid.uuid4()),
        user_id=user.id,
        task_title=body.task_title.strip(),
        category=body.category.strip(),
        duration_min=body.duration_min,
        xp_earned=xp,
    )
    db.add(row)
    grant_xp_with_guardrails(
        db,
        user,
        source_type="focus",
        source_ref_id=row.id,
        requested_xp=xp,
        attribute_key="focus",
        attribute_delta=1,
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.delete("/focus/{session_id}")
def delete_focus_session(session_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(FocusSession).filter(FocusSession.id == session_id, FocusSession.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Focus session not found.")
    xp = row.xp_earned
    db.delete(row)
    revoke_xp_event(db, user, xp_amount=xp, attribute_key="focus", attribute_delta=1, source_type="focus", source_ref_id=session_id)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.post("/todos", status_code=status.HTTP_201_CREATED)
def add_todo(body: TodoIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(TodoTask(user_id=user.id, title=body.title.strip(), priority=body.priority, due_label=body.due_label.strip()))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.patch("/todos/{todo_id}")
def set_todo_status(todo_id: str, body: TodoStatusIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(TodoTask).filter(TodoTask.id == todo_id, TodoTask.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="To-do task not found.")
    was_completed = row.status == "completed"
    now_completed = body.status == "completed"
    row.status = body.status
    if not was_completed and now_completed:
        grant_xp_with_guardrails(db, user, source_type="todo", source_ref_id=row.id, requested_xp=15, attribute_key="discipline", attribute_delta=1)
    elif was_completed and not now_completed:
        revoke_xp_event(db, user, xp_amount=15, attribute_key="discipline", attribute_delta=1, source_type="todo", source_ref_id=row.id)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.delete("/todos/{todo_id}")
def delete_todo(todo_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(TodoTask).filter(TodoTask.id == todo_id, TodoTask.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="To-do task not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.post("/books", status_code=status.HTTP_201_CREATED)
def add_book(body: BookIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(BookEntry(user_id=user.id, title=body.title.strip(), author=body.author.strip(), total_pages=body.total_pages, current_page=0, status="yet_to_read"))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.patch("/books/{book_id}/page")
def update_book_page(book_id: str, body: BookPageIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(BookEntry).filter(BookEntry.id == book_id, BookEntry.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found.")
    clamped = min(row.total_pages, max(0, body.current_page))
    row.current_page = clamped
    if clamped >= row.total_pages:
        row.status = "completed"
        if not row.xp_awarded:
            grant_xp_with_guardrails(db, user, source_type="book", source_ref_id=row.id, requested_xp=40, attribute_key="wisdom", attribute_delta=2)
            row.xp_awarded = True
    elif clamped > 0 and row.status == "yet_to_read":
        row.status = "reading"
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.patch("/books/{book_id}/status")
def set_book_status(book_id: str, body: BookStatusIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(BookEntry).filter(BookEntry.id == book_id, BookEntry.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found.")
    row.status = body.status
    if body.status == "completed":
        row.current_page = row.total_pages
        if not row.xp_awarded:
            grant_xp_with_guardrails(db, user, source_type="book", source_ref_id=row.id, requested_xp=40, attribute_key="wisdom", attribute_delta=2)
            row.xp_awarded = True
    elif row.xp_awarded:
        revoke_xp_event(db, user, xp_amount=40, attribute_key="wisdom", attribute_delta=2, source_type="book", source_ref_id=row.id)
        row.xp_awarded = False
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)


@router.delete("/books/{book_id}")
def delete_book(book_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    row = db.query(BookEntry).filter(BookEntry.id == book_id, BookEntry.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found.")
    db.delete(row)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("productivity", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_productivity(db, user)
