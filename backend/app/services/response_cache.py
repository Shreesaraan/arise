from concurrent.futures import ThreadPoolExecutor
from threading import RLock
import time
from typing import Any, Callable, Iterable
from sqlalchemy.orm import Session
from app.db.session import SessionLocal

_LOCK = RLock()
_CACHE: dict[tuple, tuple[float, Any]] = {}


def db_key(db: Session) -> str:
    return str(db.get_bind().url)


def is_cacheable_db(db: Session) -> bool:
    return not db_key(db).startswith("sqlite")


def is_postgres(db: Session) -> bool:
    bind = db.get_bind()
    return getattr(bind.dialect, "name", "") == "postgresql"


def cache_get(db: Session, bucket: str, key: tuple) -> Any | None:
    if not is_cacheable_db(db):
        return None
    full_key = (db_key(db), bucket, *key)
    now = time.monotonic()
    with _LOCK:
        entry = _CACHE.get(full_key)
        if not entry:
            return None
        expires_at, value = entry
        if expires_at <= now:
            _CACHE.pop(full_key, None)
            return None
        return value


def cache_set(
    db: Session, bucket: str, key: tuple, value: Any, ttl: float = 180.0
) -> Any:
    if not is_cacheable_db(db):
        return value
    full_key = (db_key(db), bucket, *key)
    with _LOCK:
        _CACHE[full_key] = (time.monotonic() + ttl, value)
    return value


def invalidate_user_cache(
    db: Session,
    user_id: str,
    *,
    include_devices: bool = False,
    include_tasks: bool = False,
    slots: Iterable[str] | None = None,
) -> None:
    bind_url = db_key(db)
    slot_set = (set(slots) | {"bootstrap"}) if slots is not None else None
    with _LOCK:
        to_delete = []
        for k in _CACHE:
            if k[0] != bind_url:
                continue
            bucket = k[1]
            if bucket == "uid":
                continue
            if bucket == "devices" and not include_devices:
                continue
            if bucket == "task_counts" and not include_tasks:
                continue
            if len(k) < 3 or k[2] != user_id:
                continue
            if bucket == "resp" and slot_set is not None and len(k) >= 4:
                if k[3] not in slot_set:
                    continue
            to_delete.append(k)
        for k in to_delete:
            _CACHE.pop(k, None)


def run_parallel_queries(db: Session, *loaders: Callable[[Session], Any]) -> list[Any]:
    if not loaders:
        return []
    if not is_cacheable_db(db) or len(loaders) == 1:
        return [fn(db) for fn in loaders]

    def _run(fn: Callable[[Session], Any]) -> Any:
        sub_db = SessionLocal()
        try:
            return fn(sub_db)
        finally:
            sub_db.close()

    with ThreadPoolExecutor(max_workers=min(6, len(loaders))) as pool:
        futures = [pool.submit(_run, fn) for fn in loaders]
        return [f.result() for f in futures]
