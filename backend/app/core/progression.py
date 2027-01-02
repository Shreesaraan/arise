from datetime import date, datetime, timezone
from dataclasses import dataclass

MAX_STREAK_DAYS = 365
FINANCE_DAILY_XP_CAP = 25
SEASON_TASK_QUALIFY_PCT = 80
CONSECUTIVE_SEASONS_FOR_BONUS = 3
BONUS_MEMBERSHIP_DAYS = 30
SEASON_EPOCH_YEAR = 2026


@dataclass(frozen=True)
class SeasonWindow:
    season_number: int
    code: str
    label: str
    start_date: date
    end_date: date


@dataclass(frozen=True)
class SeasonalRankTier:
    rank_number: int
    code: str
    title: str
    image_path: str
    accent_hex: str


SEASONAL_RANKS: tuple[SeasonalRankTier, ...] = (
    SeasonalRankTier(1, "E", "Awakening", "/art/rank-e-1.jpg", "#64748b"),
    SeasonalRankTier(2, "D", "Foundation", "/art/rank-d-1.jpg", "#3b82f6"),
    SeasonalRankTier(3, "C", "Rising", "/art/rank-c-1.jpg", "#22d3ee"),
    SeasonalRankTier(4, "B", "Vanguard", "/art/rank-b-1.jpg", "#8b5cf6"),
    SeasonalRankTier(5, "A", "Awakened", "/art/rank-a-1.jpg", "#a855f7"),
    SeasonalRankTier(6, "S", "Ascendant", "/art/rank-s.jpg", "#f59e0b"),
)


def get_rank_image_path(rank_code: str, sub_level: int = 1) -> str:
    """Returns rank portrait path, resolving per-level artwork for Ranks E, D, C, B, and A (1..5)."""
    code = (rank_code or "E").strip().upper()
    lvl = max(1, min(5, int(sub_level or 1)))
    if code in {"E", "D", "C", "B", "A"}:
        return f"/art/rank-{code.lower()}-{lvl}.jpg"
    for tier in SEASONAL_RANKS:
        if tier.code == code:
            return tier.image_path
    return "/art/rank-e-1.jpg"

MAX_SEASON_LEVEL = len(SEASONAL_RANKS) * 5  # 6 ranks x 5 levels = 30 steps


def get_xp_for_next_level(level: int) -> int:
    """Unlimited progressive XP curve from `level` to `level + 1`."""
    step = max(0, level - 1)
    return int(round((100 + 110 * step + 0.32 * step * step) / 10.0) * 10)


def resolve_level_from_xp(total_xp: int) -> tuple[int, int, int]:
    """Unlimited Level calculator. Returns (level, xp_into_level, xp_to_next_level)."""
    remaining = max(0, int(total_xp))
    level = 1
    while True:
        req = get_xp_for_next_level(level)
        if remaining < req:
            return level, remaining, req
        remaining -= req
        level += 1


def get_season_xp_for_step(step: int) -> int:
    """XP needed to advance one sub-level inside a 3-month season (steps 1..29 -> 30)."""
    if step >= MAX_SEASON_LEVEL:
        return 0
    idx = max(0, step - 1)
    return 150 + idx * 35


def resolve_seasonal_rank(season_xp: int) -> dict:
    """
    Maps seasonal XP to 6 Ranks x 5 Levels (steps 1..30).
    Resets to Rank 1, Level 1 at the start of every 3-month season.
    """
    remaining = max(0, int(season_xp))
    step = 1
    while step < MAX_SEASON_LEVEL:
        req = get_season_xp_for_step(step)
        if remaining < req:
            break
        remaining -= req
        step += 1

    req_next = get_season_xp_for_step(step)
    rank_idx = min(len(SEASONAL_RANKS) - 1, (step - 1) // 5)
    sub_level = ((step - 1) % 5) + 1
    tier = SEASONAL_RANKS[rank_idx]
    return {
        "rank_number": tier.rank_number,
        "rank_code": tier.code,
        "rank_title": tier.title,
        "sub_level": sub_level,
        "season_step": step,
        "xp_into_step": 0 if step >= MAX_SEASON_LEVEL else remaining,
        "xp_to_next_step": req_next,
        "image_path": get_rank_image_path(tier.code, sub_level),
        "accent_hex": tier.accent_hex,
    }


def get_season_window_by_code(code: str) -> SeasonWindow | None:
    """Resolves a SeasonWindow from a code like 'S04-2026' (or legacy '2026-S4')."""
    clean = (code or "").strip().upper()
    year: int | None = None
    season_num: int | None = None
    if "-" in clean:
        a, b = clean.split("-", 1)
        if a.startswith("S") and a[1:].isdigit() and b.isdigit():
            season_num, year = int(a[1:]), int(b)
        elif a.isdigit() and b.startswith("S") and b[1:].isdigit():
            year, season_num = int(a), int(b[1:])
    if not year or not season_num or season_num < 1:
        return None
    q = ((season_num - 1) % 4) + 1
    calc_year = SEASON_EPOCH_YEAR + ((season_num - 1) // 4)
    start_month = (q - 1) * 3 + 1
    end_month = start_month + 2
    start_date = date(calc_year, start_month, 1)
    if end_month == 12:
        end_date = date(calc_year, 12, 31)
    else:
        next_q_start = date(calc_year, end_month + 1, 1)
        end_date = date.fromordinal(next_q_start.toordinal() - 1)
    return SeasonWindow(
        season_number=season_num,
        code=f"S{season_num:02d}-{calc_year}",
        label=f"Season {season_num} · {calc_year}",
        start_date=start_date,
        end_date=end_date,
    )


def get_current_season_window(ref: datetime | None = None) -> SeasonWindow:
    """
    Continuous 3-month seasons starting from 2026:
    2026 Q4 = Season 4 · 2026, 2027 Q1 = Season 5 · 2027, 2027 Q2 = Season 6 · 2027, etc.
    """
    now = ref or datetime.now(timezone.utc)
    q = ((now.month - 1) // 3) + 1
    season_num = max(1, (now.year - SEASON_EPOCH_YEAR) * 4 + q)
    start_month = (q - 1) * 3 + 1
    end_month = start_month + 2
    start_date = date(now.year, start_month, 1)
    if end_month == 12:
        end_date = date(now.year, 12, 31)
    else:
        next_q_start = date(now.year, end_month + 1, 1)
        end_date = date.fromordinal(next_q_start.toordinal() - 1)
    return SeasonWindow(
        season_number=season_num,
        code=f"S{season_num:02d}-{now.year}",
        label=f"Season {season_num} · {now.year}",
        start_date=start_date,
        end_date=end_date,
    )
