from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
import uuid
from typing import Literal, Optional
import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.api.deps import get_current_hydrated_user, hydrate_user_from_request
from app.api.routes.auth import get_fast_cached_response, serialize_hydration
from app.core.progression import FINANCE_DAILY_XP_CAP, get_current_season_window
from app.core.security import AuthenticatedIdentity, verify_supabase_token
from app.db.session import get_db
from app.models.modules import (
    FinanceAccount,
    FinanceBudget,
    FinanceInvestment,
    FinanceSavingsGoal,
    FinanceTransaction,
)
from app.models.user import User
from app.services.market_prices import fetch_live_price, get_catalog_options
from app.services.pg_fast_queries import fetch_finance_json
from app.services.response_cache import cache_set, invalidate_user_cache, is_postgres, run_parallel_queries
from app.services.season_xp import grant_xp_with_guardrails, revoke_xp_event

router = APIRouter(prefix="/finance", tags=["Finance"])
_FINANCE_SEEDED: set[tuple[str, str]] = set()


class AccountIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    group_type: Literal["bank", "credit_card", "loan"] = "bank"
    institution: str = Field(min_length=1, max_length=100)
    last4: str = Field(default="0000", max_length=8)
    balance: float = 0.0
    credit_limit: Optional[float] = None
    is_primary: bool = False


class TransactionIn(BaseModel):
    tx_type: Literal["expense", "income", "transfer"]
    amount: float = Field(gt=0)
    category: str = Field(min_length=1, max_length=64)
    account_id: Optional[str] = None
    to_account_id: Optional[str] = None
    tx_date: date
    notes: str = ""
    comments: str = ""
    is_recurring: bool = False


class TransactionImportBatchIn(BaseModel):
    items: list[TransactionIn]


class BudgetIn(BaseModel):
    category: str = Field(min_length=1, max_length=64)
    limit_amount: float = Field(gt=0)


class SavingsGoalIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    target_amount: float = Field(gt=0)
    current_amount: float = Field(default=0.0, ge=0.0)
    target_date: Optional[date] = None


class InvestmentIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    asset_class: Literal["equity", "etf", "debt", "mutual_fund", "commodity", "bond"] = "equity"
    platform: str = ""
    scheme_code: Optional[str] = None
    symbol_source: Optional[str] = "manual"
    units: Optional[float] = Field(default=None, ge=0.0)
    latest_nav: Optional[float] = Field(default=None, ge=0.0)
    nav_date: Optional[str] = None
    invested_amount: float = Field(ge=0.0)
    current_value: float = Field(ge=0.0)
    notes: str = ""


def _ensure_finance_defaults(db: Session, user_id: str) -> bool:
    key = (str(db.get_bind().url), user_id)
    if key in _FINANCE_SEEDED:
        return False
    inserted = False
    if db.query(FinanceAccount.id).filter(FinanceAccount.user_id == user_id).first() is None:
        db.add(
            FinanceAccount(
                user_id=user_id,
                name="Primary Savings",
                group_type="bank",
                institution="HDFC Bank",
                last4="2947",
                balance=25000.0,
                is_primary=True,
            )
        )
        db.add(
            FinanceAccount(
                user_id=user_id,
                name="Daily UPI Wallet",
                group_type="bank",
                institution="Indian Bank",
                last4="1710",
                balance=4500.0,
                is_primary=False,
            )
        )
        inserted = True
        db.flush()
    _FINANCE_SEEDED.add(key)
    return inserted


def _validate_owned_accounts(
    db: Session,
    user_id: str,
    account_id: str | None,
    to_account_id: str | None,
) -> None:
    acc_ids = [aid for aid in (account_id, to_account_id) if aid]
    if not acc_ids:
        return
    owned = {
        row[0]
        for row in db.query(FinanceAccount.id)
        .filter(FinanceAccount.user_id == user_id, FinanceAccount.id.in_(acc_ids))
        .all()
    }
    for aid in acc_ids:
        if aid not in owned:
            raise HTTPException(status_code=404, detail="Referenced account does not belong to this user.")


def _apply_account_delta(db: Session, user_id: str, account_id: str | None, delta: float) -> None:
    if not account_id:
        return
    acc = (
        db.query(FinanceAccount)
        .filter(FinanceAccount.id == account_id, FinanceAccount.user_id == user_id)
        .first()
    )
    if acc:
        acc.balance = round(acc.balance + delta, 2)


def _apply_tx_effect(db: Session, tx: FinanceTransaction, sign: int) -> None:
    """Applies (+1) or reverses (-1) account balance changes for a transaction."""
    if tx.tx_type == "expense":
        _apply_account_delta(db, tx.user_id, tx.account_id, -tx.amount * sign)
    elif tx.tx_type == "income":
        _apply_account_delta(db, tx.user_id, tx.account_id, tx.amount * sign)
    elif tx.tx_type == "transfer":
        _apply_account_delta(db, tx.user_id, tx.account_id, -tx.amount * sign)
        _apply_account_delta(db, tx.user_id, tx.to_account_id, tx.amount * sign)


def _serialize_finance(db: Session, user: User) -> dict:
    user_id = user.id
    bind_key = (str(db.get_bind().url), user_id)

    if is_postgres(db):
        season = get_current_season_window(datetime.now(timezone.utc))
        raw = fetch_finance_json(db, user_id, season.code)
        if not raw["accounts"]:
            if _ensure_finance_defaults(db, user_id):
                db.commit()
                raw = fetch_finance_json(db, user_id, season.code)
        else:
            _FINANCE_SEEDED.add(bind_key)

        tc = raw.get("task_counts")
        task_counts = (int(tc[0] or 0), int(tc[1] or 0)) if isinstance(tc, list) and len(tc) == 2 else None
        accounts_out = raw["accounts"]
        txs_out = [
            {
                "id": t["id"],
                "tx_type": t["tx_type"],
                "amount": t["amount"],
                "category": t["category"],
                "account_id": t["account_id"],
                "to_account_id": t["to_account_id"],
                "tx_date": str(t["tx_date"])[:10],
                "notes": t["notes"],
                "comments": t["comments"],
                "is_recurring": t["is_recurring"],
                "xp_awarded": t["xp_awarded"],
            }
            for t in raw["transactions"]
        ]
        budgets_out = raw["budgets"]
        goals_out = [
            {
                "id": g["id"],
                "title": g["title"],
                "target_amount": g["target_amount"],
                "current_amount": g["current_amount"],
                "target_date": str(g["target_date"])[:10] if g.get("target_date") else None,
            }
            for g in raw["goals"]
        ]
        investments_out = [
            {
                "id": inv["id"],
                "name": inv["name"],
                "asset_class": inv["asset_class"],
                "platform": inv["platform"],
                "scheme_code": inv["scheme_code"],
                "symbol_source": inv["symbol_source"],
                "units": inv["units"],
                "baseline_price": inv["baseline_price"],
                "latest_nav": inv["latest_nav"],
                "nav_date": inv["nav_date"],
                "invested_amount": inv["invested_amount"],
                "current_value": inv["current_value"],
                "notes": inv["notes"],
            }
            for inv in raw["investments"]
        ]
    else:
        if _ensure_finance_defaults(db, user_id):
            db.commit()
        task_counts = None

        def _load_accounts(s: Session):
            return [
                {
                    "id": a.id,
                    "name": a.name,
                    "group_type": a.group_type,
                    "institution": a.institution,
                    "last4": a.last4,
                    "balance": a.balance,
                    "credit_limit": a.credit_limit,
                    "is_primary": a.is_primary,
                }
                for a in s.query(FinanceAccount).filter(FinanceAccount.user_id == user_id).all()
            ]

        def _load_txs(s: Session):
            return [
                {
                    "id": t.id,
                    "tx_type": t.tx_type,
                    "amount": t.amount,
                    "category": t.category,
                    "account_id": t.account_id,
                    "to_account_id": t.to_account_id,
                    "tx_date": t.tx_date.isoformat(),
                    "notes": t.notes,
                    "comments": t.comments,
                    "is_recurring": t.is_recurring,
                    "xp_awarded": t.xp_awarded,
                }
                for t in s.query(FinanceTransaction)
                .filter(FinanceTransaction.user_id == user_id)
                .order_by(FinanceTransaction.tx_date.desc(), FinanceTransaction.created_at.desc())
                .all()
            ]

        def _load_budgets(s: Session):
            return [
                {"id": b.id, "category": b.category, "limit_amount": b.limit_amount}
                for b in s.query(FinanceBudget).filter(FinanceBudget.user_id == user_id).all()
            ]

        def _load_goals(s: Session):
            return [
                {
                    "id": g.id,
                    "title": g.title,
                    "target_amount": g.target_amount,
                    "current_amount": g.current_amount,
                    "target_date": g.target_date.isoformat() if g.target_date else None,
                }
                for g in s.query(FinanceSavingsGoal).filter(FinanceSavingsGoal.user_id == user_id).all()
            ]

        def _load_investments(s: Session):
            return [
                {
                    "id": inv.id,
                    "name": inv.name,
                    "asset_class": inv.asset_class,
                    "platform": inv.platform,
                    "scheme_code": inv.scheme_code,
                    "symbol_source": inv.symbol_source,
                    "units": inv.units,
                    "baseline_price": inv.baseline_price,
                    "latest_nav": inv.latest_nav,
                    "nav_date": inv.nav_date,
                    "invested_amount": inv.invested_amount,
                    "current_value": inv.current_value,
                    "notes": inv.notes,
                }
                for inv in s.query(FinanceInvestment)
                .filter(FinanceInvestment.user_id == user_id)
                .order_by(FinanceInvestment.created_at.desc())
                .all()
            ]

        accounts_out, txs_out, budgets_out, goals_out, investments_out = run_parallel_queries(
            db, _load_accounts, _load_txs, _load_budgets, _load_goals, _load_investments
        )

    result = {
        "hydration": serialize_hydration(db, user, task_counts=task_counts),
        "daily_xp_cap": FINANCE_DAILY_XP_CAP,
        "accounts": accounts_out,
        "transactions": txs_out,
        "budgets": budgets_out,
        "savings_goals": goals_out,
        "investments": investments_out,
    }
    return cache_set(db, "resp", (user_id, "finance"), result)


@router.get("")
def get_finance(
    request: Request,
    x_device_id: str | None = Header(default=None),
    x_device_name: str | None = Header(default=None),
    identity: AuthenticatedIdentity = Depends(verify_supabase_token),
    db: Session = Depends(get_db),
):
    cached = get_fast_cached_response(db, identity, x_device_id, "finance")
    if cached is not None:
        return cached
    user = hydrate_user_from_request(request, x_device_id, x_device_name, identity, db)
    return _serialize_finance(db, user)


@router.post("/accounts", status_code=status.HTTP_201_CREATED)
def create_account(body: AccountIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(FinanceAccount(user_id=user.id, **body.model_dump()))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.patch("/accounts/{account_id}")
def update_account(account_id: str, body: AccountIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    acc = db.query(FinanceAccount).filter(FinanceAccount.id == account_id, FinanceAccount.user_id == user.id).first()
    if not acc:
        raise HTTPException(status_code=404, detail="Account not found.")
    for k, v in body.model_dump().items():
        setattr(acc, k, v)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.delete("/accounts/{account_id}")
def delete_account(account_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    acc = db.query(FinanceAccount).filter(FinanceAccount.id == account_id, FinanceAccount.user_id == user.id).first()
    if not acc:
        raise HTTPException(status_code=404, detail="Account not found.")
    db.delete(acc)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.post("/transactions", status_code=status.HTTP_201_CREATED)
def create_transaction(body: TransactionIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    _validate_owned_accounts(db, user.id, body.account_id, body.to_account_id)
    tx = FinanceTransaction(
        id=str(uuid.uuid4()),
        user_id=user.id,
        tx_type=body.tx_type,
        amount=body.amount,
        category=body.category.strip(),
        account_id=body.account_id,
        to_account_id=body.to_account_id,
        tx_date=body.tx_date,
        notes=body.notes.strip(),
        comments=body.comments.strip(),
        is_recurring=body.is_recurring,
    )
    db.add(tx)
    _apply_tx_effect(db, tx, +1)

    # Enforces Finance per-day XP cap (25 XP/day max) so multiple entries on same day cannot farm XP
    granted = grant_xp_with_guardrails(
        db,
        user,
        source_type="finance",
        source_ref_id=tx.id,
        requested_xp=FINANCE_DAILY_XP_CAP,
        attribute_key="discipline",
        attribute_delta=1,
        event_date=body.tx_date,
    )
    tx.xp_awarded = granted
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.patch("/transactions/{tx_id}")
def update_transaction(tx_id: str, body: TransactionIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    tx = db.query(FinanceTransaction).filter(FinanceTransaction.id == tx_id, FinanceTransaction.user_id == user.id).first()
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    _validate_owned_accounts(db, user.id, body.account_id, body.to_account_id)
    _apply_tx_effect(db, tx, -1)
    tx.tx_type = body.tx_type
    tx.amount = body.amount
    tx.category = body.category.strip()
    tx.account_id = body.account_id
    tx.to_account_id = body.to_account_id
    tx.tx_date = body.tx_date
    tx.notes = body.notes.strip()
    tx.comments = body.comments.strip()
    tx.is_recurring = body.is_recurring
    _apply_tx_effect(db, tx, +1)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.delete("/transactions/{tx_id}")
def delete_transaction(tx_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    tx = db.query(FinanceTransaction).filter(FinanceTransaction.id == tx_id, FinanceTransaction.user_id == user.id).first()
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    _apply_tx_effect(db, tx, -1)
    if tx.xp_awarded > 0:
        revoke_xp_event(db, user, xp_amount=tx.xp_awarded, attribute_key="discipline", attribute_delta=1, source_type="finance", source_ref_id=tx.id)
    db.delete(tx)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.post("/transactions/import", status_code=status.HTTP_201_CREATED)
def import_transactions(body: TransactionImportBatchIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    for item in body.items:
        _validate_owned_accounts(db, user.id, item.account_id, item.to_account_id)
        tx = FinanceTransaction(
            user_id=user.id,
            tx_type=item.tx_type,
            amount=item.amount,
            category=item.category.strip(),
            account_id=item.account_id,
            to_account_id=item.to_account_id,
            tx_date=item.tx_date,
            notes=item.notes.strip(),
            comments=item.comments.strip(),
            is_recurring=item.is_recurring,
        )
        db.add(tx)
        db.flush()
        _apply_tx_effect(db, tx, +1)
        granted = grant_xp_with_guardrails(
            db,
            user,
            source_type="finance",
            source_ref_id=tx.id,
            requested_xp=FINANCE_DAILY_XP_CAP,
            attribute_key="discipline",
            attribute_delta=1,
            event_date=item.tx_date,
        )
        tx.xp_awarded = granted
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.post("/budgets", status_code=status.HTTP_201_CREATED)
def create_budget(body: BudgetIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(FinanceBudget(user_id=user.id, category=body.category.strip(), limit_amount=body.limit_amount))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.patch("/budgets/{budget_id}")
def update_budget(budget_id: str, body: BudgetIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    b = db.query(FinanceBudget).filter(FinanceBudget.id == budget_id, FinanceBudget.user_id == user.id).first()
    if not b:
        raise HTTPException(status_code=404, detail="Budget not found.")
    b.category = body.category.strip()
    b.limit_amount = body.limit_amount
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.delete("/budgets/{budget_id}")
def delete_budget(budget_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    b = db.query(FinanceBudget).filter(FinanceBudget.id == budget_id, FinanceBudget.user_id == user.id).first()
    if not b:
        raise HTTPException(status_code=404, detail="Budget not found.")
    db.delete(b)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.post("/goals", status_code=status.HTTP_201_CREATED)
def create_savings_goal(body: SavingsGoalIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    db.add(FinanceSavingsGoal(user_id=user.id, title=body.title.strip(), target_amount=body.target_amount, current_amount=body.current_amount, target_date=body.target_date))
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.patch("/goals/{goal_id}")
def update_savings_goal(goal_id: str, body: SavingsGoalIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    g = db.query(FinanceSavingsGoal).filter(FinanceSavingsGoal.id == goal_id, FinanceSavingsGoal.user_id == user.id).first()
    if not g:
        raise HTTPException(status_code=404, detail="Goal not found.")
    g.title = body.title.strip()
    g.target_amount = body.target_amount
    g.current_amount = body.current_amount
    g.target_date = body.target_date
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.delete("/goals/{goal_id}")
def delete_savings_goal(goal_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    g = db.query(FinanceSavingsGoal).filter(FinanceSavingsGoal.id == goal_id, FinanceSavingsGoal.user_id == user.id).first()
    if not g:
        raise HTTPException(status_code=404, detail="Goal not found.")
    db.delete(g)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.get("/investments/catalog")
def get_investment_catalog(
    asset_class: Literal["equity", "etf", "debt", "mutual_fund", "commodity", "bond"],
    q: str = Query(default="", max_length=80),
    _user: User = Depends(get_current_hydrated_user),
):
    return get_catalog_options(asset_class, q)


@router.get("/investments/mf-search")
def search_mutual_funds(
    q: str = Query(min_length=2, max_length=80),
    _user: User = Depends(get_current_hydrated_user),
):
    return [
        {"scheme_code": i["code"], "scheme_name": i["name"]}
        for i in get_catalog_options("mutual_fund", q)
    ]


@router.post("/investments/refresh-prices")
@router.post("/investments/refresh-nav")
def refresh_investment_prices(
    user: User = Depends(get_current_hydrated_user),
    db: Session = Depends(get_db),
):
    """Updates Current Value and P&L regularly from real-world market prices (Yahoo NSE / AMFI)."""
    holdings = (
        db.query(FinanceInvestment)
        .filter(
            FinanceInvestment.user_id == user.id,
            FinanceInvestment.scheme_code.isnot(None),
        )
        .all()
    )
    tracked = [inv for inv in holdings if inv.scheme_code and inv.scheme_code.strip()]
    updated_count = 0
    if tracked:
        with ThreadPoolExecutor(max_workers=min(6, len(tracked))) as pool:
            fetched = list(
                pool.map(lambda inv: fetch_live_price(inv.scheme_code, inv.symbol_source), tracked)
            )
        for inv, (live_price, price_ts) in zip(tracked, fetched):
            if live_price is not None and live_price > 0:
                if not inv.baseline_price or inv.baseline_price <= 0:
                    inv.baseline_price = live_price
                    inv.base_current_value = inv.current_value
                inv.latest_nav = live_price
                inv.nav_date = price_ts
                if inv.units and inv.units > 0:
                    inv.current_value = round(inv.units * live_price, 2)
                elif inv.base_current_value is not None and inv.baseline_price > 0:
                    inv.current_value = round(
                        inv.base_current_value * (live_price / inv.baseline_price), 2
                    )
                updated_count += 1
        db.commit()
        invalidate_user_cache(db, user.id)
    res = dict(_serialize_finance(db, user))
    res["nav_updated_count"] = updated_count
    return res


@router.post("/investments", status_code=status.HTTP_201_CREATED)
def create_investment(body: InvestmentIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    live_price: float | None = body.latest_nav
    price_ts: str | None = body.nav_date
    clean_code = body.scheme_code.strip() if body.scheme_code else None
    source = (body.symbol_source or "manual").strip()

    if clean_code and live_price is None:
        fetched_price, fetched_ts = fetch_live_price(clean_code, source)
        if fetched_price is not None:
            live_price = fetched_price
            price_ts = fetched_ts

    db.add(
        FinanceInvestment(
            user_id=user.id,
            name=body.name.strip(),
            asset_class=body.asset_class,
            platform=body.platform.strip(),
            scheme_code=clean_code,
            symbol_source=source,
            units=body.units,
            baseline_price=live_price,
            base_current_value=body.current_value,
            latest_nav=live_price,
            nav_date=price_ts,
            invested_amount=body.invested_amount,
            current_value=body.current_value,
            notes=body.notes.strip(),
        )
    )
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.patch("/investments/{investment_id}")
def update_investment(investment_id: str, body: InvestmentIn, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    inv = db.query(FinanceInvestment).filter(FinanceInvestment.id == investment_id, FinanceInvestment.user_id == user.id).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Investment not found.")
    inv.name = body.name.strip()
    inv.asset_class = body.asset_class
    inv.platform = body.platform.strip()
    inv.scheme_code = body.scheme_code.strip() if body.scheme_code else None
    inv.symbol_source = (body.symbol_source or inv.symbol_source or "manual").strip()
    inv.units = body.units
    inv.invested_amount = body.invested_amount
    inv.current_value = body.current_value
    inv.base_current_value = body.current_value
    if inv.latest_nav:
        inv.baseline_price = inv.latest_nav
    inv.notes = body.notes.strip()
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)


@router.delete("/investments/{investment_id}")
def delete_investment(investment_id: str, user: User = Depends(get_current_hydrated_user), db: Session = Depends(get_db)):
    inv = db.query(FinanceInvestment).filter(FinanceInvestment.id == investment_id, FinanceInvestment.user_id == user.id).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Investment not found.")
    db.delete(inv)
    db.commit()
    invalidate_user_cache(
        db,
        user.id,
        slots=("finance", "overview", "quests", "reports:weekly", "reports:monthly"),
    )
    return _serialize_finance(db, user)
