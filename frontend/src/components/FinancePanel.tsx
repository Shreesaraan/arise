"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import {
  ArrowLeftRight,
  BarChart3,
  Briefcase,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Coins,
  CreditCard,
  Edit3,
  FileSpreadsheet,
  Infinity as InfinityIcon,
  Landmark,
  PieChart,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { AuthHydration } from "@/lib/api";
import { getCachedData, isCooldownFresh, markCooldown } from "@/lib/cache";
import { useConfirm } from "./ConfirmDialog";
import {
  FinanceAccountItem,
  FinanceBudgetItem,
  FinanceData,
  FinanceGoalItem,
  FinanceInvestmentItem,
  FinanceTxItem,
  InvestmentAssetClass,
  InvestmentCatalogItem,
  deleteFinanceAccount,
  deleteFinanceBudget,
  deleteFinanceGoal,
  deleteFinanceInvestment,
  deleteFinanceTx,
  fetchFinance,
  getInvestmentCatalog,
  importFinanceTxs,
  refreshInvestmentPrices,
  saveFinanceAccount,
  saveFinanceBudget,
  saveFinanceGoal,
  saveFinanceInvestment,
  saveFinanceTx,
} from "@/lib/modulesApi";

interface FinancePanelProps {
  accessToken: string;
  onHydrationSync: (h: AuthHydration) => void;
}

const TX_CATEGORIES = [
  "Food & Dining",
  "Transport",
  "Travel & Vacations",
  "Utilities",
  "Subscriptions",
  "Shopping",
  "Entertainment",
  "Fitness",
  "EMI & Loans",
  "Investment",
  "Transfers & Remittance",
  "Learning",
  "Freelance",
  "Salary",
  "Transfer",
];

const CAT_COLORS: Record<string, string> = {
  "Transfers & Remittance": "#3b82f6",
  Transfer: "#3b82f6",
  "EMI & Loans": "#10b981",
  "Food & Dining": "#f43f5e",
  Utilities: "#8b5cf6",
  "Travel & Vacations": "#06b6d4",
  Transport: "#14b8a6",
  Fitness: "#f59e0b",
  Investment: "#6366f1",
  Learning: "#0ea5e9",
  Subscriptions: "#a855f7",
  Shopping: "#fb923c",
  Entertainment: "#ec4899",
  Freelance: "#10b981",
  Salary: "#22c55e",
};

function getCatColor(cat: string): string {
  return CAT_COLORS[cat] ?? "#64748b";
}

function formatInr(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = Number.isInteger(abs)
    ? abs.toLocaleString("en-IN")
    : abs.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `₹${formatted}`;
}

function formatCompactInr(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 100000) return `₹${(abs / 100000).toFixed(2).replace(/\.00$/, "")}L`;
  if (abs >= 1000) return `₹${(abs / 1000).toFixed(2).replace(/\.?0+$/, "")}K`;
  return formatInr(abs);
}

function formatShortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function shiftYearMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatYearMonthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function parseMoney(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const cleaned = String(val ?? "")
    .replace(/[₹$,\s]/g, "")
    .replace(/^(INR|RS\.?)/i, "");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseImportDate(val: unknown): string {
  const fallback = new Date().toISOString().slice(0, 10);
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "number" && val > 20000 && val < 90000) {
    const utc = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(utc.getTime())) return utc.toISOString().slice(0, 10);
  }
  const s = String(val ?? "").trim();
  if (!s) return fallback;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (dmy) {
    const dd = dmy[1].padStart(2, "0");
    const mm = dmy[2].padStart(2, "0");
    const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const ts = Date.parse(s);
  if (!Number.isNaN(ts)) return new Date(ts).toISOString().slice(0, 10);
  return fallback;
}

function findField(row: Record<string, unknown>, aliases: string[]): unknown {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const exact = entries.find(([k]) => k.toLowerCase().trim() === alias);
    if (exact && exact[1] !== undefined && String(exact[1]).trim() !== "") return exact[1];
  }
  for (const alias of aliases) {
    const partial = entries.find(([k]) => k.toLowerCase().includes(alias));
    if (partial && partial[1] !== undefined && String(partial[1]).trim() !== "") return partial[1];
  }
  return undefined;
}

export default function FinancePanel({ accessToken, onHydrationSync }: FinancePanelProps) {
  const confirm = useConfirm();
  const [data, setData] = useState<FinanceData | null>(() =>
    getCachedData<FinanceData>(accessToken, "finance")
  );
  const [subTab, setSubTab] = useState<
    "transactions" | "budget" | "insights" | "investments" | "accounts"
  >("transactions");

  // Transactions state
  const [txTypeFilter, setTxTypeFilter] = useState<"expense" | "income" | "transfer" | "all">("all");
  const [accFilter, setAccFilter] = useState<string>("all");
  const [activeMonth, setActiveMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [dateMode, setDateMode] = useState<"month" | "all" | "custom">("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllLedger, setShowAllLedger] = useState(false);

  // Insights state
  const [insightRange, setInsightRange] = useState<string>("last_12_months");
  const [insightRangeOpen, setInsightRangeOpen] = useState(false);
  const [insightAccFilter, setInsightAccFilter] = useState<string>("all");
  const [insightCatFilter, setInsightCatFilter] = useState<string>("all");
  const [showAllExpCats, setShowAllExpCats] = useState(false);
  const [lifetimeOpen, setLifetimeOpen] = useState(false);

  // Accounts & Investments collapsible sections
  const [openGroups, setOpenGroups] = useState({ bank: true, credit_card: true, loan: true });
  const [openInvGroups, setOpenInvGroups] = useState<Record<InvestmentAssetClass, boolean>>({
    equity: true,
    etf: true,
    mutual_fund: true,
    debt: true,
    commodity: true,
    bond: true,
  });

  // Investment modal & live market price lookup
  const [invModalOpen, setInvModalOpen] = useState(false);
  const [editingInv, setEditingInv] = useState<FinanceInvestmentItem | null>(null);
  const [invName, setInvName] = useState("");
  const [invClass, setInvClass] = useState<InvestmentAssetClass>("equity");
  const [invPlatform, setInvPlatform] = useState("");
  const [invSchemeCode, setInvSchemeCode] = useState("");
  const [invSymbolSource, setInvSymbolSource] = useState("yahoo");
  const [invUnits, setInvUnits] = useState("");
  const [invInvested, setInvInvested] = useState("");
  const [invCurrent, setInvCurrent] = useState("");
  const [invNotes, setInvNotes] = useState("");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogItems, setCatalogItems] = useState<InvestmentCatalogItem[]>([]);
  const [comboOpen, setComboOpen] = useState(false);
  const [isCustomInv, setIsCustomInv] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  // Transaction modal
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<FinanceTxItem | null>(null);
  const [txType, setTxType] = useState<"expense" | "income" | "transfer">("expense");
  const [txAmount, setTxAmount] = useState("");
  const [txCategory, setTxCategory] = useState("Food & Dining");
  const [txCustomCategory, setTxCustomCategory] = useState("");
  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem("arise_finance_custom_categories");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
    } catch {
      return [];
    }
  });
  const [txAccountId, setTxAccountId] = useState("");
  const [txToAccountId, setTxToAccountId] = useState("");
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txNotes, setTxNotes] = useState("");
  const [txComments, setTxComments] = useState("");
  const [txRecurring, setTxRecurring] = useState(false);

  // CSV/XLSX preview modal
  const fileRef = useRef<HTMLInputElement>(null);
  const [importDrafts, setImportDrafts] = useState<
    {
      tx_type: "expense" | "income" | "transfer";
      amount: number;
      category: string;
      account_id: string;
      tx_date: string;
      notes: string;
      comments: string;
      is_recurring: boolean;
    }[]
  >([]);

  // Account modal
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<FinanceAccountItem | null>(null);
  const [accName, setAccName] = useState("");
  const [accGroup, setAccGroup] = useState<"bank" | "credit_card" | "loan">("bank");
  const [accInstitution, setAccInstitution] = useState("");
  const [accLast4, setAccLast4] = useState("0000");
  const [accBalance, setAccBalance] = useState("0");
  const [accLimit, setAccLimit] = useState("");
  const [accPrimary, setAccPrimary] = useState(false);

  // Budget & Goal modals/forms
  const [editingBudget, setEditingBudget] = useState<FinanceBudgetItem | null>(null);
  const [budgetCat, setBudgetCat] = useState("Food & Dining");
  const [budgetLimit, setBudgetLimit] = useState("5000");
  const [editingGoal, setEditingGoal] = useState<FinanceGoalItem | null>(null);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalTarget, setGoalTarget] = useState("25000");
  const [goalCurrent, setGoalCurrent] = useState("5000");

  async function refresh() {
    const res = await fetchFinance(accessToken);
    setData(res);
    onHydrationSync(res.hydration);
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(() => {
    if (!invModalOpen) return;
    let active = true;
    setCatalogItems([]);
    setLoadingCatalog(true);
    const delay = catalogSearch.trim() ? 220 : 0;
    const timer = setTimeout(async () => {
      try {
        const items = await getInvestmentCatalog(accessToken, invClass, catalogSearch.trim());
        if (active) setCatalogItems(items);
      } catch {
        if (active) setCatalogItems([]);
      } finally {
        if (active) setLoadingCatalog(false);
      }
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [accessToken, invModalOpen, invClass, catalogSearch]);

  useEffect(() => {
    if (subTab !== "investments" && subTab !== "insights") return;
    let active = true;
    const syncPrices = async (force = false) => {
      if (refreshingPrices) return;
      if (!force && isCooldownFresh(accessToken, "finance_prices", 120_000)) return;
      markCooldown(accessToken, "finance_prices");
      setRefreshingPrices(true);
      try {
        const next = await refreshInvestmentPrices(accessToken, true);
        if (active) {
          setData(next);
          onHydrationSync(next.hydration);
          setLastSyncedAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        }
      } catch {
        // Keep cached portfolio values if market API is temporarily unreachable
      } finally {
        if (active) setRefreshingPrices(false);
      }
    };
    syncPrices(false);
    const interval = setInterval(() => syncPrices(true), 120_000);
    return () => {
      active = false;
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, subTab]);

  const filteredTxs = useMemo(() => {
    if (!data) return [];
    return data.transactions.filter((t) => {
      if (txTypeFilter !== "all" && t.tx_type !== txTypeFilter) return false;
      if (accFilter !== "all" && t.account_id !== accFilter && t.to_account_id !== accFilter) return false;
      if (dateMode === "month" && !t.tx_date.startsWith(activeMonth)) return false;
      if (dateMode === "custom") {
        if (customFrom && t.tx_date < customFrom) return false;
        if (customTo && t.tx_date > customTo) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${t.notes} ${t.category} ${t.comments}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, txTypeFilter, accFilter, dateMode, activeMonth, customFrom, customTo, searchQuery]);

  // Insights filtered dataset
  const insightTxs = useMemo(() => {
    if (!data) return [];
    const now = new Date();
    const thisYm = now.toISOString().slice(0, 7);
    const lastYm = shiftYearMonth(thisYm, -1);
    const ytdPrefix = String(now.getFullYear());
    const min12m = new Date(now.getFullYear(), now.getMonth() - 11, 1).toISOString().slice(0, 10);

    return data.transactions.filter((t) => {
      if (insightAccFilter !== "all" && t.account_id !== insightAccFilter) return false;
      if (insightCatFilter !== "all" && t.category !== insightCatFilter) return false;
      if (insightRange === "this_month") return t.tx_date.startsWith(thisYm);
      if (insightRange === "last_month") return t.tx_date.startsWith(lastYm);
      if (insightRange === "ytd") return t.tx_date.startsWith(ytdPrefix);
      if (insightRange === "last_12_months") return t.tx_date >= min12m;
      if (insightRange.startsWith("ym:")) return t.tx_date.startsWith(insightRange.slice(3));
      if (insightRange === "custom") {
        if (customFrom && t.tx_date < customFrom) return false;
        if (customTo && t.tx_date > customTo) return false;
      }
      return true;
    });
  }, [data, insightRange, insightAccFilter, insightCatFilter, customFrom, customTo]);

  if (!data) {
    return (
      <div className="arise-glass rounded-2xl p-6 text-sm text-slate-500">
        Loading Finance...
      </div>
    );
  }

  const visibleTxs = showAllLedger ? filteredTxs : filteredTxs.slice(0, 6);

  const bankAccounts = data.accounts.filter((a) => a.group_type === "bank");
  const cardAccounts = data.accounts.filter((a) => a.group_type === "credit_card");
  const loanAccounts = data.accounts.filter((a) => a.group_type === "loan");
  const banksTotal = bankAccounts.reduce((s, a) => s + a.balance, 0);
  const cardsTotal = cardAccounts.reduce((s, a) => s + a.balance, 0);
  const loansTotal = loanAccounts.reduce((s, a) => s + a.balance, 0);

  // Insights metrics (linked directly with Transactions + Investments portfolio)
  const incomeTxs = insightTxs.filter((t) => t.tx_type === "income");
  const expenseTxs = insightTxs.filter((t) => t.tx_type === "expense");
  const investTxs = insightTxs.filter(
    (t) => t.category.toLowerCase().includes("invest") || t.tx_type === "transfer"
  );

  const portfolioInvested = data.investments.reduce((s, i) => s + i.invested_amount, 0);
  const portfolioCurrent = data.investments.reduce((s, i) => s + i.current_value, 0);
  const portfolioPnl = portfolioCurrent - portfolioInvested;
  const portfolioPnlPct = portfolioInvested > 0 ? (portfolioPnl / portfolioInvested) * 100 : 0;

  const totalIncome = incomeTxs.reduce((s, t) => s + t.amount, 0);
  const totalExpenses = expenseTxs.reduce((s, t) => s + t.amount, 0);
  const txInvested = investTxs.reduce((s, t) => s + t.amount, 0);
  const totalInvested = portfolioInvested > 0 ? portfolioInvested : txInvested;
  const activeMonthsCount = Math.max(1, new Set(insightTxs.map((t) => t.tx_date.slice(0, 7))).size);

  const invBreakdown = (
    [
      { key: "equity", label: "Equity", color: "#0ea5e9" },
      { key: "etf", label: "ETF", color: "#06b6d4" },
      { key: "mutual_fund", label: "Mutual Funds", color: "#8b5cf6" },
      { key: "debt", label: "Debt", color: "#10b981" },
      { key: "commodity", label: "Commodity", color: "#f59e0b" },
      { key: "bond", label: "Bond", color: "#6366f1" },
    ] as const
  )
    .map((cls) => {
      const items = data.investments.filter((i) => i.asset_class === cls.key);
      const invested = items.reduce((s, i) => s + i.invested_amount, 0);
      const current = items.reduce((s, i) => s + i.current_value, 0);
      const pnl = current - invested;
      const pct = portfolioInvested > 0 ? Math.round((invested / portfolioInvested) * 100) : 0;
      return { ...cls, count: items.length, invested, current, pnl, pct };
    })
    .filter((row) => row.count > 0);

  const expByCatMap = new Map<string, number>();
  expenseTxs.forEach((t) => expByCatMap.set(t.category, (expByCatMap.get(t.category) ?? 0) + t.amount));
  const expByCat = Array.from(expByCatMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      pct: totalExpenses > 0 ? Math.round((amount / totalExpenses) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const incByCatMap = new Map<string, number>();
  incomeTxs.forEach((t) => incByCatMap.set(t.category, (incByCatMap.get(t.category) ?? 0) + t.amount));
  const incByCat = Array.from(incByCatMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      pct: totalIncome > 0 ? Math.round((amount / totalIncome) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  // Monthly Trend 6-month window
  const nowYm = new Date().toISOString().slice(0, 7);
  const trendMonths = Array.from({ length: 6 }, (_, i) => shiftYearMonth(nowYm, i - 5));
  const trendBuckets = trendMonths.map((ym) => {
    const mTxs = insightTxs.filter((t) => t.tx_date.startsWith(ym));
    const inc = mTxs.filter((t) => t.tx_type === "income").reduce((s, t) => s + t.amount, 0);
    const exp = mTxs.filter((t) => t.tx_type === "expense").reduce((s, t) => s + t.amount, 0);
    const txInv = mTxs
      .filter((t) => t.category.toLowerCase().includes("invest") || t.tx_type === "transfer")
      .reduce((s, t) => s + t.amount, 0);
    const inv = ym === nowYm && portfolioInvested > 0 && txInv === 0 ? portfolioInvested : txInv;
    return { ym, label: formatYearMonthLabel(ym).replace(" ", " '").slice(0, 7), inc, exp, inv };
  });
  const maxTrendVal = Math.max(100, ...trendBuckets.flatMap((b) => [b.inc, b.exp, b.inv]));

  const recurringExp = expenseTxs.filter((t) => t.is_recurring).reduce((s, t) => s + t.amount, 0);
  const oneOffExp = Math.max(0, totalExpenses - recurringExp);
  const recPct = totalExpenses > 0 ? Math.round((recurringExp / totalExpenses) * 100) : 0;
  const onePct = totalExpenses > 0 ? 100 - recPct : 0;

  const biggestExpenses = [...expenseTxs].sort((a, b) => b.amount - a.amount).slice(0, 5);

  const lifetimeByCatMap = new Map<string, number>();
  data.transactions
    .filter((t) => t.tx_type === "expense")
    .forEach((t) => lifetimeByCatMap.set(t.category, (lifetimeByCatMap.get(t.category) ?? 0) + t.amount));
  const lifetimeCats = Array.from(lifetimeByCatMap.entries()).sort((a, b) => b[1] - a[1]);

  const recentMonthOptions = [0, -1, -2, -3].map((d) => shiftYearMonth(nowYm, d));
  const insightLabel =
    insightRange === "this_month"
      ? "This Month"
      : insightRange === "last_month"
      ? "Last Month"
      : insightRange === "last_12_months"
      ? "Last 12 Months"
      : insightRange === "ytd"
      ? "Year to Date"
      : insightRange === "custom"
      ? "Custom"
      : formatYearMonthLabel(insightRange.slice(3));

  const availableCategories = useMemo(() => {
    const merged = [...TX_CATEGORIES];
    const seen = new Set(merged.map((c) => c.toLowerCase()));
    const appendIfNew = (cat?: string | null) => {
      const clean = (cat ?? "").trim();
      if (!clean || clean === "__others__") return;
      const lower = clean.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        merged.push(clean);
      }
    };
    customCategories.forEach(appendIfNew);
    data?.transactions.forEach((t) => appendIfNew(t.category));
    data?.budgets.forEach((b) => appendIfNew(b.category));
    importDrafts.forEach((d) => appendIfNew(d.category));
    return merged;
  }, [customCategories, data?.transactions, data?.budgets, importDrafts]);

  function rememberCustomCategory(cat: string) {
    const clean = cat.trim();
    if (!clean || clean === "__others__") return;
    setCustomCategories((prev) => {
      if (prev.some((c) => c.toLowerCase() === clean.toLowerCase())) return prev;
      const next = [...prev, clean];
      try {
        window.localStorage.setItem("arise_finance_custom_categories", JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  function openNewTx(defaultType: "expense" | "income" | "transfer" = "expense", toAccId = "") {
    setEditingTx(null);
    setTxType(defaultType);
    setTxAmount("");
    setTxCategory(defaultType === "income" ? "Salary" : defaultType === "transfer" ? "Transfer" : "Food & Dining");
    setTxCustomCategory("");
    setTxAccountId(data?.accounts[0]?.id ?? "");
    setTxToAccountId(toAccId || (data?.accounts[1]?.id ?? data?.accounts[0]?.id ?? ""));
    setTxDate(new Date().toISOString().slice(0, 10));
    setTxNotes("");
    setTxComments("");
    setTxRecurring(false);
    setTxModalOpen(true);
  }

  function openEditTx(tx: FinanceTxItem) {
    setEditingTx(tx);
    setTxType(tx.tx_type);
    setTxAmount(String(tx.amount));
    if (tx.category && !availableCategories.some((c) => c.toLowerCase() === tx.category.toLowerCase())) {
      rememberCustomCategory(tx.category);
    }
    setTxCategory(tx.category);
    setTxCustomCategory("");
    setTxAccountId(tx.account_id ?? data?.accounts[0]?.id ?? "");
    setTxToAccountId(tx.to_account_id ?? "");
    setTxDate(tx.tx_date);
    setTxNotes(tx.notes);
    setTxComments(tx.comments);
    setTxRecurring(tx.is_recurring);
    setTxModalOpen(true);
  }

  async function handleSaveTx(e: React.FormEvent) {
    e.preventDefault();
    const amt = parseFloat(txAmount);
    if (!amt || amt <= 0) return;
    const resolvedCategory = (
      txCategory === "__others__" ? txCustomCategory : txCategory
    ).trim();
    if (!resolvedCategory) return;
    if (txCategory === "__others__") {
      rememberCustomCategory(resolvedCategory);
    }
    const next = await saveFinanceTx(
      accessToken,
      {
        tx_type: txType,
        amount: amt,
        category: resolvedCategory,
        account_id: txAccountId || null,
        to_account_id: txType === "transfer" ? txToAccountId || null : null,
        tx_date: txDate,
        notes: txNotes,
        comments: txComments,
        is_recurring: txRecurring,
      },
      editingTx?.id
    );
    setData(next);
    onHydrationSync(next.hydration);
    setTxCustomCategory("");
    setTxModalOpen(false);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !data) return;
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
    const defaultAccId = data.accounts[0]?.id ?? "";

    const parsed = rows
      .slice(0, 200)
      .map((r) => {
        const debitVal = parseMoney(findField(r, ["debit", "withdrawal", "dr", "outflow", "spent", "paid"]));
        const creditVal = parseMoney(findField(r, ["credit", "deposit", "cr", "inflow", "received"]));
        const rawAmt = parseMoney(findField(r, ["amount", "amt", "value", "total"]));
        const rawTypeStr = String(findField(r, ["type", "tx_type", "transaction type", "dr/cr", "mode"]) ?? "").toLowerCase();

        let tx_type: "expense" | "income" | "transfer" = "expense";
        let amount = Math.abs(rawAmt);
        if (creditVal > 0 && debitVal === 0) {
          tx_type = "income";
          amount = creditVal;
        } else if (debitVal > 0 && creditVal === 0) {
          tx_type = "expense";
          amount = debitVal;
        } else if (rawTypeStr.includes("inc") || rawTypeStr === "cr" || rawTypeStr.includes("credit")) {
          tx_type = "income";
        } else if (rawTypeStr.includes("trans")) {
          tx_type = "transfer";
        }

        const rawDate = findField(r, ["tx_date", "transaction date", "value date", "date"]);
        const tx_date = parseImportDate(rawDate);
        const accText = String(findField(r, ["account", "bank", "wallet", "card"]) ?? "").trim().toLowerCase();
        const matchedAcc = accText
          ? data.accounts.find(
              (a) =>
                a.name.toLowerCase().includes(accText) ||
                accText.includes(a.name.toLowerCase()) ||
                a.institution.toLowerCase().includes(accText)
            )
          : undefined;
        const rawCat = String(findField(r, ["category", "tag", "group"]) ?? "").trim();
        const matchedCat =
          TX_CATEGORIES.find(
            (c) => c.toLowerCase() === rawCat.toLowerCase() || (rawCat && c.toLowerCase().includes(rawCat.toLowerCase()))
          ) || (rawCat || (tx_type === "income" ? "Freelance" : "Food & Dining"));

        const notes = String(findField(r, ["notes", "description", "particulars", "narration", "merchant", "title"]) ?? "").trim();
        const comments = String(findField(r, ["comments", "remark", "remarks", "memo"]) ?? "").trim();

        return {
          tx_type,
          amount: Math.round(amount * 100) / 100,
          category: matchedCat,
          account_id: matchedAcc?.id ?? defaultAccId,
          tx_date,
          notes: notes || "Imported",
          comments,
          is_recurring: false,
        };
      })
      .filter((row) => row.amount > 0);

    setImportDrafts(parsed);
    e.target.value = "";
  }

  return (
    <div className="space-y-4">
      {/* Header matching Reference */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            {subTab === "insights"
              ? "Money Insights"
              : subTab === "investments"
              ? "Investments"
              : subTab === "accounts"
              ? "Accounts"
              : subTab === "budget"
              ? "Budget & Goals"
              : "Transactions"}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {subTab === "transactions"
              ? `${filteredTxs.length} entries`
              : subTab === "insights"
              ? insightLabel
              : subTab === "investments"
              ? `${data.investments.length} holdings`
              : `${data.accounts.length} active accounts`}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {subTab === "transactions" && (
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-200/80 bg-white/80 text-slate-700 dark:border-slate-800 dark:bg-[#0b1120] dark:text-slate-200"
              title="Search transactions"
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" onChange={handleFileUpload} className="hidden" />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-slate-200/80 bg-white/80 px-2.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-[#0b1120] dark:text-slate-200"
            title="Import CSV / XLSX"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Import</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (subTab === "accounts") {
                setEditingAcc(null);
                setAccName("");
                setAccGroup("bank");
                setAccInstitution("");
                setAccLast4("");
                setAccBalance("");
                setAccLimit("");
                setAccPrimary(false);
                setAccModalOpen(true);
              } else if (subTab === "investments") {
                setEditingInv(null);
                setInvName("");
                setInvClass("equity");
                setInvPlatform("");
                setInvSchemeCode("");
                setInvSymbolSource("yahoo");
                setInvUnits("");
                setInvInvested("");
                setInvCurrent("");
                setInvNotes("");
                setCatalogSearch("");
                setComboOpen(false);
                setIsCustomInv(false);
                setInvModalOpen(true);
              } else {
                openNewTx("expense");
              }
            }}
            className="flex h-9 cursor-pointer items-center gap-1 rounded-xl bg-emerald-700 px-3 text-xs font-semibold text-white shadow-sm hover:bg-emerald-600"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">
              {subTab === "accounts"
                ? "Add Account"
                : subTab === "investments"
                ? "Add Investment"
                : "Add Entry"}
            </span>
          </button>
        </div>
      </div>

      {/* Underline Tab Strip: Transactions | Budget | Insights | Invest | Accounts */}
      <div className="grid grid-cols-5 border-b border-slate-200/80 dark:border-slate-800">
        {(
          [
            { id: "transactions", label: "Transactions", mobile: "Txns" },
            { id: "budget", label: "Budget", mobile: "Budget" },
            { id: "insights", label: "Insights", mobile: "Insights" },
            { id: "investments", label: "Investments", mobile: "Invest" },
            { id: "accounts", label: "Accounts", mobile: "Accounts" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`cursor-pointer border-b-2 py-2.5 text-center text-[11px] font-semibold transition sm:text-sm ${
              subTab === t.id
                ? "border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <span className="sm:hidden">{t.mobile}</span>
            <span className="hidden sm:inline">{t.label}</span>
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: TRANSACTIONS ==================== */}
      {subTab === "transactions" && (
        <div className="space-y-3">
          {searchOpen && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search merchant, category, comments..."
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-[#0b1120]"
            />
          )}

          {/* Segmented Bar: Expense | Income | Transfer | All */}
          <div className="grid grid-cols-4 gap-1 rounded-xl border border-slate-200/80 bg-white/75 p-1 dark:border-slate-800 dark:bg-[#0b1120]">
            {(
              [
                { id: "expense", label: "Expense" },
                { id: "income", label: "Income" },
                { id: "transfer", label: "Transfer" },
                { id: "all", label: "All" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setTxTypeFilter(pill.id)}
                className={`cursor-pointer rounded-lg py-1.5 text-xs font-medium transition ${
                  txTypeFilter === pill.id
                    ? "bg-emerald-700 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Account Filter + Month Stepper + Custom Date Toggle */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={accFilter}
              onChange={(e) => setAccFilter(e.target.value)}
              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium dark:border-slate-800 dark:bg-[#0b1120]"
            >
              <option value="all">All accounts</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 dark:border-slate-800 dark:bg-[#0b1120]">
              <button
                type="button"
                onClick={() => {
                  setDateMode("month");
                  setActiveMonth((m) => shiftYearMonth(m, -1));
                }}
                className="cursor-pointer p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDateMode((d) => (d === "all" ? "month" : "all"))}
                className="cursor-pointer px-1.5 font-medium"
              >
                {dateMode === "all" ? "All Months" : formatYearMonthLabel(activeMonth)}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDateMode("month");
                  setActiveMonth((m) => shiftYearMonth(m, 1));
                }}
                className="cursor-pointer p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="ml-auto flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0b1120]"
              title="Date range filter"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>

          {showFilters && (
            <div className="arise-glass flex flex-wrap items-center gap-2 rounded-xl p-3 text-xs">
              <select
                value={dateMode}
                onChange={(e) => setDateMode(e.target.value as "month" | "all" | "custom")}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <option value="all">All Dates</option>
                <option value="month">Month &amp; Year</option>
                <option value="custom">Custom Range</option>
              </select>
              {dateMode === "custom" && (
                <>
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                  <span>to</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                </>
              )}
            </div>
          )}

          {/* Clean Carded Transaction Ledger (6 max visible + View More) */}
          <div className="arise-glass divide-y divide-slate-200/70 overflow-hidden rounded-2xl dark:divide-slate-800/80">
            {visibleTxs.map((tx) => {
              const acc = data.accounts.find((a) => a.id === tx.account_id);
              const catColor = getCatColor(tx.category);
              return (
                <div
                  key={tx.id}
                  className="flex items-start justify-between gap-3 px-4 py-3 transition hover:bg-white/40 dark:hover:bg-slate-900/40"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5">
                      {tx.is_recurring && <Repeat className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {tx.notes || tx.category}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                        style={{
                          backgroundColor: `${catColor}18`,
                          color: catColor,
                        }}
                      >
                        {tx.category}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Landmark className="h-3 w-3" />
                        {acc?.name ?? "Account"}
                      </span>
                      <span>{formatShortDate(tx.tx_date)}</span>
                    </div>
                    {tx.comments && (
                      <p className="truncate text-[11px] italic text-slate-500 dark:text-slate-400">
                        &ldquo;{tx.comments}&rdquo;
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span
                      className={`font-mono text-sm font-semibold ${
                        tx.tx_type === "income"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : tx.tx_type === "transfer"
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {tx.tx_type === "income" ? "+" : tx.tx_type === "expense" ? "-" : ""}
                      {formatInr(tx.amount)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditTx(tx)}
                        className="cursor-pointer text-slate-400 hover:text-sky-500"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Delete transaction?",
                            message: `Delete "${tx.category}" (${formatInr(tx.amount)}) and adjust balance & XP?`,
                            confirmLabel: "Delete",
                          });
                          if (!ok) return;
                          const next = await deleteFinanceTx(accessToken, tx.id);
                          setData(next);
                          onHydrationSync(next.hydration);
                        }}
                        className="cursor-pointer text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredTxs.length === 0 && (
              <div className="p-8 text-center">
                <BarChart3 className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-white">
                  No transactions yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Add income or expenses to see where your money goes.
                </p>
                <button
                  type="button"
                  onClick={() => openNewTx("expense")}
                  className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="h-4 w-4" /> Add expense
                </button>
              </div>
            )}
          </div>

          {filteredTxs.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAllLedger((v) => !v)}
              className="arise-glass inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {showAllLedger ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" /> Show Less
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" /> View More ({filteredTxs.length - 6} more)
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* ==================== TAB 2: BUDGET & GOALS ==================== */}
      {subTab === "budget" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="arise-glass rounded-2xl p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
              Monthly Category Budgets
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const next = await saveFinanceBudget(
                  accessToken,
                  { category: budgetCat, limit_amount: Number(budgetLimit) || 5000 },
                  editingBudget?.id
                );
                setData(next);
                setEditingBudget(null);
              }}
              className="mb-3 flex gap-2 text-xs"
            >
              <select
                value={budgetCat}
                onChange={(e) => setBudgetCat(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                {availableCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="number"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                className="w-24 rounded-xl border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <button type="submit" className="cursor-pointer rounded-xl bg-emerald-700 px-3 py-2 font-medium text-white">
                {editingBudget ? "Update" : "Add"}
              </button>
            </form>
            <div className="space-y-2.5">
              {data.budgets.map((b) => {
                const spent = data.transactions
                  .filter((t) => t.tx_type === "expense" && t.category === b.category)
                  .reduce((s, t) => s + t.amount, 0);
                const pct = Math.min(100, Math.round((spent / b.limit_amount) * 100));
                return (
                  <div key={b.id} className="rounded-xl border border-slate-200/80 bg-white/60 p-3 dark:border-slate-800 dark:bg-slate-900/50">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{b.category}</span>
                      <div className="flex items-center gap-2 font-mono">
                        <span>
                          {formatInr(spent)} / {formatInr(b.limit_amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBudget(b);
                            setBudgetCat(b.category);
                            setBudgetLimit(String(b.limit_amount));
                          }}
                          className="cursor-pointer text-slate-400 hover:text-sky-500"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await confirm({
                              title: "Delete budget?",
                              message: `Remove monthly budget limit for ${b.category}?`,
                              confirmLabel: "Delete",
                            });
                            if (!ok) return;
                            setData(await deleteFinanceBudget(accessToken, b.id));
                          }}
                          className="cursor-pointer text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="arise-glass rounded-2xl p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
              Savings Goals
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!goalTitle.trim()) return;
                const next = await saveFinanceGoal(
                  accessToken,
                  {
                    title: goalTitle.trim(),
                    target_amount: Number(goalTarget) || 10000,
                    current_amount: Number(goalCurrent) || 0,
                  },
                  editingGoal?.id
                );
                setData(next);
                setGoalTitle("");
                setEditingGoal(null);
              }}
              className="mb-3 grid grid-cols-3 gap-2 text-xs"
            >
              <input
                type="text"
                placeholder="Goal title"
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                className="col-span-3 rounded-xl border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <input
                type="number"
                placeholder="Saved ₹"
                value={goalCurrent}
                onChange={(e) => setGoalCurrent(e.target.value)}
                className="min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <input
                type="number"
                placeholder="Target ₹"
                value={goalTarget}
                onChange={(e) => setGoalTarget(e.target.value)}
                className="min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <button type="submit" className="cursor-pointer rounded-xl bg-emerald-700 px-3 py-2 font-medium text-white">
                {editingGoal ? "Update" : "Add"}
              </button>
            </form>
            <div className="space-y-2.5">
              {data.savings_goals.map((g) => {
                const pct = Math.min(100, Math.round((g.current_amount / g.target_amount) * 100));
                return (
                  <div key={g.id} className="rounded-xl border border-slate-200/80 bg-white/60 p-3 dark:border-slate-800 dark:bg-slate-900/50">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{g.title}</span>
                      <div className="flex items-center gap-2 font-mono">
                        <span>
                          {formatInr(g.current_amount)} / {formatInr(g.target_amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGoal(g);
                            setGoalTitle(g.title);
                            setGoalCurrent(String(g.current_amount));
                            setGoalTarget(String(g.target_amount));
                          }}
                          className="cursor-pointer text-slate-400 hover:text-sky-500"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await confirm({
                              title: "Delete savings goal?",
                              message: `Delete "${g.title}" from your savings goals?`,
                              confirmLabel: "Delete",
                            });
                            if (!ok) return;
                            setData(await deleteFinanceGoal(accessToken, g.id));
                          }}
                          className="cursor-pointer text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 3: INSIGHTS ==================== */}
      {subTab === "insights" && (
        <div className="space-y-4">
          {/* Period Dropdown + Accounts + Categories */}
          <div className="relative flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <button
                type="button"
                onClick={() => setInsightRangeOpen((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 font-semibold text-slate-800 shadow-sm dark:border-slate-800 dark:bg-[#0b1120] dark:text-white"
              >
                {insightLabel}
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              {insightRangeOpen && (
                <div className="absolute top-10 left-0 z-30 w-48 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-800 dark:bg-[#0b1120]">
                  {[
                    { id: "this_month", label: "This Month" },
                    { id: "last_month", label: "Last Month" },
                    { id: "last_12_months", label: "Last 12 Months" },
                    { id: "ytd", label: "Year to Date" },
                    { id: "custom", label: "Custom" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setInsightRange(opt.id);
                        setInsightRangeOpen(false);
                      }}
                      className={`block w-full cursor-pointer rounded-xl px-3 py-2 text-left text-xs ${
                        insightRange === opt.id
                          ? "bg-slate-100 font-semibold dark:bg-slate-800"
                          : "hover:bg-slate-50 dark:hover:bg-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                  {recentMonthOptions.map((ym) => (
                    <button
                      key={ym}
                      type="button"
                      onClick={() => {
                        setInsightRange(`ym:${ym}`);
                        setInsightRangeOpen(false);
                      }}
                      className={`block w-full cursor-pointer rounded-xl px-3 py-2 text-left text-xs ${
                        insightRange === `ym:${ym}`
                          ? "bg-slate-100 font-semibold dark:bg-slate-800"
                          : "hover:bg-slate-50 dark:hover:bg-slate-900"
                      }`}
                    >
                      {formatYearMonthLabel(ym)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <select
              value={insightAccFilter}
              onChange={(e) => setInsightAccFilter(e.target.value)}
              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 font-medium dark:border-slate-800 dark:bg-[#0b1120]"
            >
              <option value="all">Accounts</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <select
              value={insightCatFilter}
              onChange={(e) => setInsightCatFilter(e.target.value)}
              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 font-medium dark:border-slate-800 dark:bg-[#0b1120]"
            >
              <option value="all">Categories</option>
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {insightRange === "custom" && (
            <div className="arise-glass flex items-center gap-2 rounded-xl p-3 text-xs">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg border px-2 py-1 dark:border-slate-800 dark:bg-slate-900"
              />
              <span>to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg border px-2 py-1 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>
          )}

          {/* 3 KPI Cards: Total Income, Total Expenses, Total Invested */}
          <div className="grid grid-cols-2 gap-3">
            <div className="arise-glass flex items-center gap-3 rounded-2xl p-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600">
                <TrendingUp className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Income</p>
                <p className="truncate font-mono text-base font-bold text-emerald-600 dark:text-emerald-400 sm:text-lg">
                  {formatCompactInr(totalIncome)}
                </p>
                <p className="truncate font-mono text-[10px] text-slate-500">
                  {formatCompactInr(totalIncome / activeMonthsCount)}/mo
                </p>
              </div>
            </div>

            <div className="arise-glass flex items-center gap-3 rounded-2xl p-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600">
                <TrendingDown className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Expenses</p>
                <p className="truncate font-mono text-base font-bold text-rose-600 dark:text-rose-400 sm:text-lg">
                  {formatCompactInr(totalExpenses)}
                </p>
                <p className="truncate font-mono text-[10px] text-slate-500">
                  {formatCompactInr(totalExpenses / activeMonthsCount)}/mo
                </p>
              </div>
            </div>

            <div className="arise-glass col-span-2 flex items-center justify-between gap-3 rounded-2xl p-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600">
                  <Briefcase className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Total Invested{data.investments.length > 0 ? ` (${data.investments.length} holdings)` : ""}
                  </p>
                  <p className="font-mono text-base font-bold text-indigo-600 dark:text-indigo-400 sm:text-lg">
                    {formatCompactInr(totalInvested)}
                  </p>
                  <p className="truncate font-mono text-[10px] text-slate-500">
                    {data.investments.length > 0 ? (
                      <>
                        Current {formatCompactInr(portfolioCurrent)} · P&amp;L{" "}
                        <span className={portfolioPnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}>
                          {portfolioPnl >= 0 ? "+" : "-"}
                          {formatCompactInr(Math.abs(portfolioPnl))} ({portfolioPnl >= 0 ? "+" : ""}
                          {portfolioPnlPct.toFixed(1)}%)
                        </span>
                      </>
                    ) : (
                      <>
                        {formatCompactInr(totalInvested / activeMonthsCount)}/mo ·{" "}
                        {totalIncome > 0 ? Math.round((totalInvested / totalIncome) * 100) : 0}% of income
                      </>
                    )}
                  </p>
                </div>
              </div>
              {data.investments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab("investments")}
                  className="shrink-0 cursor-pointer rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300"
                >
                  Portfolio
                </button>
              )}
            </div>
          </div>

          {invBreakdown.length > 0 && (
            <section className="arise-glass space-y-3 rounded-2xl p-4">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-mono uppercase tracking-wider">Portfolio Allocation (Live)</span>
                <span>Current · P&amp;L</span>
              </div>
              <div className="space-y-3">
                {invBreakdown.map((row) => (
                  <div key={row.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: row.color }} />
                        {row.label} ({row.count})
                      </span>
                      <div className="flex items-center gap-2 font-mono">
                        <span className="text-slate-500">Inv {formatCompactInr(row.invested)}</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {formatCompactInr(row.current)}
                        </span>
                        <span
                          className={`text-[11px] ${
                            row.pnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                          }`}
                        >
                          ({row.pnl >= 0 ? "+" : "-"}
                          {formatCompactInr(Math.abs(row.pnl))})
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${Math.max(4, row.pct)}%`, backgroundColor: row.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {insightTxs.length === 0 && invBreakdown.length === 0 ? (
            <div className="arise-glass rounded-2xl p-8 text-center">
              <BarChart3 className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-white">
                No transactions yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Add income or expenses to see where your money goes.
              </p>
              <button
                type="button"
                onClick={() => openNewTx("expense")}
                className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-700 px-5 py-2.5 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" /> Add expense
              </button>
            </div>
          ) : (
            <>
              {/* Expenses by Category */}
              <section className="arise-glass space-y-3 rounded-2xl p-4">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="font-mono uppercase tracking-wider">Expenses by Category</span>
                  <span>% of expenses</span>
                </div>
                <div className="space-y-3">
                  {(showAllExpCats ? expByCat : expByCat.slice(0, 6)).map((row) => {
                    const color = getCatColor(row.category);
                    return (
                      <div key={row.category} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
                            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
                            {row.category}
                          </span>
                          <div className="flex items-center gap-3 font-mono">
                            <span className="text-slate-500">{row.pct}%</span>
                            <span className="font-semibold">{formatCompactInr(row.amount)}</span>
                          </div>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${Math.max(3, row.pct)}%`, backgroundColor: color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                {expByCat.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllExpCats((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-center gap-1 pt-1 text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {showAllExpCats ? "Show less" : `Show ${expByCat.length - 6} more`}
                  </button>
                )}
              </section>

              {/* Income by Category */}
              {incByCat.length > 0 && (
                <section className="arise-glass space-y-3 rounded-2xl p-4">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-mono uppercase tracking-wider">Income by Category</span>
                    <span>% of income</span>
                  </div>
                  <div className="space-y-3">
                    {incByCat.map((row) => {
                      const color = getCatColor(row.category);
                      return (
                        <div key={row.category} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-2 font-medium">
                              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
                              {row.category}
                            </span>
                            <div className="flex items-center gap-3 font-mono">
                              <span className="text-slate-500">{row.pct}%</span>
                              <span className="font-semibold">{formatCompactInr(row.amount)}</span>
                            </div>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-slate-800">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.max(4, row.pct)}%`, backgroundColor: color }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Monthly Averages by Category */}
              {expByCat.length > 0 && (
                <section className="arise-glass space-y-2.5 rounded-2xl p-4">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                    Monthly Averages by Category
                  </p>
                  {expByCat.slice(0, 8).map((row) => (
                    <div key={row.category} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium">
                        <span
                          className="h-2.5 w-2.5 rounded-sm"
                          style={{ backgroundColor: getCatColor(row.category) }}
                        />
                        {row.category}
                      </span>
                      <div className="flex items-center gap-3 font-mono">
                        <span className="text-slate-500">{formatCompactInr(row.amount / activeMonthsCount)}/mo</span>
                        <span className="font-semibold">{formatCompactInr(row.amount)}</span>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {/* Monthly Trend Grouped Bar Chart */}
              <section className="arise-glass space-y-3 rounded-2xl p-4">
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                  Monthly Trend · Income vs Expenses vs Investment
                </p>
                <div className="grid h-40 grid-cols-6 items-end gap-2 pt-2">
                  {trendBuckets.map((b) => (
                    <div key={b.ym} className="flex h-full flex-col items-center justify-end gap-1">
                      <div className="flex w-full flex-1 items-end justify-center gap-0.5">
                        <div
                          className="w-2.5 rounded-t bg-emerald-500"
                          style={{ height: `${Math.max(2, Math.round((b.inc / maxTrendVal) * 100))}%` }}
                          title={`Income ${formatInr(b.inc)}`}
                        />
                        <div
                          className="w-2.5 rounded-t bg-rose-500"
                          style={{ height: `${Math.max(2, Math.round((b.exp / maxTrendVal) * 100))}%` }}
                          title={`Expense ${formatInr(b.exp)}`}
                        />
                        <div
                          className="w-2.5 rounded-t bg-indigo-500"
                          style={{ height: `${Math.max(2, Math.round((b.inv / maxTrendVal) * 100))}%` }}
                          title={`Invested ${formatInr(b.inv)}`}
                        />
                      </div>
                      <span className="font-mono text-[10px] text-slate-500">{b.label}</span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Income
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" /> Expenses
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" /> Investment
                  </span>
                </div>
              </section>

              {/* Biggest Single Expenses */}
              {biggestExpenses.length > 0 && (
                <section className="arise-glass space-y-2.5 rounded-2xl p-4">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                    Biggest Single Expenses
                  </p>
                  {biggestExpenses.map((e, idx) => (
                    <div key={e.id} className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium">
                        <span className="mr-2 font-mono text-slate-400">{idx + 1}</span>
                        {e.notes || e.category}
                      </span>
                      <span className="font-mono font-semibold text-rose-500">{formatInr(e.amount)}</span>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}

          {/* Lifetime Totals Accordion */}
          <section className="arise-glass rounded-2xl p-4">
            <button
              type="button"
              onClick={() => setLifetimeOpen((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <InfinityIcon className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Lifetime totals</p>
                  <p className="text-[11px] text-slate-500">Everything since you started, by category</p>
                </div>
              </div>
              {lifetimeOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {lifetimeOpen && (
              <div className="mt-3 space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                {lifetimeCats.map(([cat, amt]) => (
                  <div key={cat} className="flex items-center justify-between text-xs">
                    <span>{cat}</span>
                    <span className="font-mono font-semibold">{formatInr(amt)}</span>
                  </div>
                ))}
                {lifetimeCats.length === 0 && (
                  <p className="text-xs text-slate-500">No lifetime expense records yet.</p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 4: INVESTMENTS ==================== */}
      {subTab === "investments" && (() => {
        const totalInvInvested = data.investments.reduce((s, i) => s + i.invested_amount, 0);
        const totalInvCurrent = data.investments.reduce((s, i) => s + i.current_value, 0);
        const totalPnl = totalInvCurrent - totalInvInvested;
        const totalPnlPct =
          totalInvInvested > 0 ? (totalPnl / totalInvInvested) * 100 : 0;

        const invGroups: {
          key: InvestmentAssetClass;
          label: string;
          icon: typeof TrendingUp;
        }[] = [
          { key: "equity", label: "Equity", icon: TrendingUp },
          { key: "etf", label: "ETF", icon: BarChart3 },
          { key: "mutual_fund", label: "Mutual Funds", icon: PieChart },
          { key: "debt", label: "Debt", icon: Landmark },
          { key: "commodity", label: "Commodity", icon: Coins },
          { key: "bond", label: "Bond", icon: FileSpreadsheet },
        ];

        const hasTrackedCodes = data.investments.some((i) => Boolean(i.scheme_code));

        return (
          <div className="space-y-4">
            {/* Overall Investment Card */}
            <section className="arise-glass rounded-2xl p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <PieChart className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Overall Portfolio{lastSyncedAt ? ` · Live ${lastSyncedAt}` : ""}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Total Investments ({data.investments.length})
                    </h3>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {hasTrackedCodes && (
                    <button
                      type="button"
                      disabled={refreshingPrices}
                      onClick={async () => {
                        setRefreshingPrices(true);
                        try {
                          const next = await refreshInvestmentPrices(accessToken, false);
                          setData(next);
                          setLastSyncedAt(
                            new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                          );
                        } finally {
                          setRefreshingPrices(false);
                        }
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-700 dark:text-cyan-300"
                      title="Refresh live market prices (Yahoo Finance / AMFI)"
                    >
                      <RefreshCw className={`h-3 w-3 ${refreshingPrices ? "animate-spin" : ""}`} />
                      Live Prices
                    </button>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-1 font-mono text-xs font-semibold ${
                      totalPnl >= 0
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {totalPnl >= 0 ? "+" : ""}
                    {totalPnlPct.toFixed(2)}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-3 dark:border-slate-800/80">
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Invested</p>
                  <p className="truncate font-mono text-sm font-bold text-slate-900 dark:text-white sm:text-base">
                    {formatInr(totalInvInvested)}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Current Value</p>
                  <p className="truncate font-mono text-sm font-bold text-slate-900 dark:text-white sm:text-base">
                    {formatInr(totalInvCurrent)}
                  </p>
                </div>
                <div className="min-w-0 text-right">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Overall P&amp;L</p>
                  <p
                    className={`truncate font-mono text-sm font-bold sm:text-base ${
                      totalPnl >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {totalPnl >= 0 ? "+" : "-"}
                    {formatInr(Math.abs(totalPnl))}
                  </p>
                </div>
              </div>
            </section>

            {/* Collapsible Equity / Debt / Commodity / Bond Cards (Matching Accounts) */}
            {invGroups.map((group) => {
              const Icon = group.icon;
              const items = data.investments.filter((i) => i.asset_class === group.key);
              const grpInvested = items.reduce((s, i) => s + i.invested_amount, 0);
              const grpCurrent = items.reduce((s, i) => s + i.current_value, 0);
              const grpPnl = grpCurrent - grpInvested;
              const grpPct = grpInvested > 0 ? (grpPnl / grpInvested) * 100 : 0;
              const isOpen = openInvGroups[group.key];

              return (
                <section key={group.key} className="arise-glass rounded-2xl p-4">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenInvGroups((prev) => ({
                        ...prev,
                        [group.key]: !prev[group.key],
                      }))
                    }
                    className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                  >
                    <span className="flex items-center gap-2">
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                      {group.label}
                      <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] dark:bg-slate-800">
                        {items.length}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-sm text-slate-900 dark:text-white">
                        {formatCompactInr(grpCurrent)}
                      </span>
                      {items.length > 0 && (
                        <span
                          className={`text-[11px] ${
                            grpPnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                          }`}
                        >
                          ({grpPnl >= 0 ? "+" : ""}
                          {grpPct.toFixed(1)}%)
                        </span>
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mt-3 space-y-2.5">
                      {items.map((inv) => {
                        const pnl = inv.current_value - inv.invested_amount;
                        const pct =
                          inv.invested_amount > 0 ? (pnl / inv.invested_amount) * 100 : 0;
                        return (
                          <div
                            key={inv.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                <Icon className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                  {inv.name}
                                </p>
                                <p className="truncate text-[11px] text-slate-500">
                                  {inv.platform || group.label} · Inv {formatInr(inv.invested_amount)}
                                  {inv.latest_nav ? ` · Live ₹${inv.latest_nav.toFixed(2)}` : ""}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <div className="text-right font-mono">
                                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {formatInr(inv.current_value)}
                                </p>
                                <p
                                  className={`text-[11px] font-medium ${
                                    pnl >= 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-rose-600 dark:text-rose-400"
                                  }`}
                                >
                                  {pnl >= 0 ? "+" : "-"}
                                  {formatCompactInr(Math.abs(pnl))} ({pnl >= 0 ? "+" : ""}
                                  {pct.toFixed(1)}%)
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const resolvedSrc =
                                    inv.symbol_source ||
                                    (inv.asset_class === "mutual_fund" || inv.asset_class === "debt"
                                      ? "mfapi"
                                      : "yahoo");
                                  setEditingInv(inv);
                                  setInvName(inv.name);
                                  setInvClass(inv.asset_class);
                                  setInvPlatform(inv.platform);
                                  setInvSchemeCode(inv.scheme_code ?? "");
                                  setInvSymbolSource(resolvedSrc);
                                  setInvUnits(inv.units != null ? String(inv.units) : "");
                                  setInvInvested(String(inv.invested_amount));
                                  setInvCurrent(String(inv.current_value));
                                  setInvNotes(inv.notes);
                                  setCatalogSearch(inv.name);
                                  setComboOpen(false);
                                  setIsCustomInv(!inv.scheme_code);
                                  setInvModalOpen(true);
                                }}
                                className="cursor-pointer text-slate-400 hover:text-sky-500"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await confirm({
                                    title: "Delete investment?",
                                    message: `Remove "${inv.name}" from your portfolio?`,
                                    confirmLabel: "Delete",
                                  });
                                  if (!ok) return;
                                  const next = await deleteFinanceInvestment(accessToken, inv.id);
                                  setData(next);
                                  onHydrationSync(next.hydration);
                                }}
                                className="cursor-pointer text-slate-400 hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {items.length === 0 && (
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span>No {group.label.toLowerCase()} holdings added yet.</span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingInv(null);
                              setInvName("");
                              setInvClass(group.key);
                              setInvPlatform("");
                              setInvSchemeCode("");
                              setInvSymbolSource(
                                group.key === "mutual_fund" || group.key === "debt" ? "mfapi" : "yahoo"
                              );
                              setInvUnits("");
                              setInvInvested("");
                              setInvCurrent("");
                              setInvNotes("");
                              setCatalogSearch("");
                              setComboOpen(false);
                              setIsCustomInv(false);
                              setInvModalOpen(true);
                            }}
                            className="cursor-pointer font-medium text-emerald-600 dark:text-emerald-400"
                          >
                            + Add {group.label}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        );
      })()}

      {/* ==================== TAB 5: ACCOUNTS ==================== */}
      {subTab === "accounts" && (
        <div className="space-y-4">
          {[
            { key: "bank" as const, label: "Banks", total: banksTotal, items: bankAccounts, icon: Landmark },
            { key: "credit_card" as const, label: "Credit Cards", total: cardsTotal, items: cardAccounts, icon: CreditCard },
            { key: "loan" as const, label: "Loans", total: loansTotal, items: loanAccounts, icon: Building2 },
          ].map((group) => {
            const Icon = group.icon;
            const isOpen = openGroups[group.key];
            return (
              <section key={group.key} className="arise-glass rounded-2xl p-4">
                <button
                  type="button"
                  onClick={() => setOpenGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                  className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                >
                  <span className="flex items-center gap-2">
                    {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    {group.label}
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] dark:bg-slate-800">
                      {group.items.length}
                    </span>
                  </span>
                  <span
                    className={`font-mono text-sm ${
                      group.key === "bank" ? "text-slate-900 dark:text-white" : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {formatCompactInr(group.total)}
                  </span>
                </button>

                {isOpen && (
                  <div className="mt-3 space-y-2.5">
                    {group.items.map((acc) => {
                      const utilPct =
                        acc.group_type === "credit_card" && acc.credit_limit && acc.credit_limit > 0
                          ? Math.min(100, Math.round((acc.balance / acc.credit_limit) * 100))
                          : 0;
                      return (
                        <div
                          key={acc.id}
                          className="space-y-2.5 rounded-xl border border-slate-200/80 bg-white/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                <Icon className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                    {acc.name}
                                  </p>
                                  {acc.is_primary && <Star className="h-3.5 w-3.5 fill-slate-500 text-slate-500" />}
                                </div>
                                <p className="truncate text-[11px] text-slate-500">
                                  {acc.institution} · ••••{acc.last4}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={`font-mono text-sm font-semibold ${
                                  acc.group_type === "bank"
                                    ? "text-slate-900 dark:text-white"
                                    : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {formatInr(acc.balance)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAcc(acc);
                                  setAccName(acc.name);
                                  setAccGroup(acc.group_type);
                                  setAccInstitution(acc.institution);
                                  setAccLast4(acc.last4);
                                  setAccBalance(String(acc.balance));
                                  setAccLimit(acc.credit_limit ? String(acc.credit_limit) : "");
                                  setAccPrimary(acc.is_primary);
                                  setAccModalOpen(true);
                                }}
                                className="cursor-pointer text-slate-400 hover:text-sky-500"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await confirm({
                                    title: "Delete account?",
                                    message: `Remove "${acc.name}" from your accounts?`,
                                    confirmLabel: "Delete",
                                  });
                                  if (!ok) return;
                                  setData(await deleteFinanceAccount(accessToken, acc.id));
                                }}
                                className="cursor-pointer text-slate-400 hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {acc.group_type === "credit_card" && acc.credit_limit && (
                            <div className="space-y-2">
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                <div className="h-full rounded-full bg-amber-500" style={{ width: `${utilPct}%` }} />
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span>{utilPct}% used</span>
                                <span>{formatInr(acc.credit_limit)} limit</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => openNewTx("transfer", acc.id)}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                Pay Bill
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {group.items.length === 0 && (
                      <p className="text-xs text-slate-500">No {group.label.toLowerCase()} added yet.</p>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Transaction Modal */}
      {txModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <form
            onSubmit={handleSaveTx}
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">{editingTx ? "Edit Entry" : "New Entry"}</h4>
              <button type="button" onClick={() => setTxModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              {(["expense", "income", "transfer"] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTxType(tp)}
                  className={`cursor-pointer rounded-xl py-2 font-medium capitalize ${
                    txType === tp ? "bg-emerald-700 text-white" : "border border-slate-200 dark:border-slate-800"
                  }`}
                >
                  {tp}
                </button>
              ))}
            </div>
            <input
              type="number"
              required
              step="0.01"
              placeholder="Amount (₹)"
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <select
                value={txCategory}
                onChange={(e) => {
                  setTxCategory(e.target.value);
                  if (e.target.value !== "__others__") setTxCustomCategory("");
                }}
                className="box-border block w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                {availableCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
                <option value="__others__">Others</option>
              </select>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="box-border block w-full min-w-0 max-w-full appearance-none rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 [&::-webkit-date-and-time-value]:text-left dark:border-slate-800 dark:bg-slate-900"
              />
            </div>
            {txCategory === "__others__" && (
              <input
                type="text"
                required
                placeholder="Enter custom category (e.g. Healthcare)"
                value={txCustomCategory}
                onChange={(e) => setTxCustomCategory(e.target.value)}
                className="w-full rounded-xl border border-emerald-500/40 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-emerald-500 dark:bg-slate-900"
              />
            )}
            <select
              value={txAccountId}
              onChange={(e) => setTxAccountId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            >
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatInr(a.balance)})
                </option>
              ))}
            </select>
            {txType === "transfer" && (
              <select
                value={txToAccountId}
                onChange={(e) => setTxToAccountId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
              >
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    To: {a.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              placeholder="Merchant / Title (e.g. Chennai bus)"
              value={txNotes}
              onChange={(e) => setTxNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <input
              type="text"
              placeholder="Comments (optional)"
              value={txComments}
              onChange={(e) => setTxComments(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={txRecurring}
                onChange={(e) => setTxRecurring(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              Recurring entry (subscriptions / EMI / rent)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setTxModalOpen(false)} className="cursor-pointer rounded-xl border px-3.5 py-2 text-xs dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" className="cursor-pointer rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV/XLSX Editable Preview Modal */}
      {importDrafts.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-2xl space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">Review &amp; Edit Imported Rows ({importDrafts.length})</h4>
              <button type="button" onClick={() => setImportDrafts([])} className="cursor-pointer text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-80 space-y-2.5 overflow-y-auto text-xs">
              {importDrafts.map((row, idx) => (
                <div key={idx} className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200/80 p-2.5 dark:border-slate-800 sm:grid-cols-6">
                  <input
                    type="date"
                    value={row.tx_date}
                    onChange={(e) => {
                      const copy = [...importDrafts];
                      copy[idx].tx_date = e.target.value;
                      setImportDrafts(copy);
                    }}
                    className="rounded-lg border px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                  <select
                    value={row.tx_type}
                    onChange={(e) => {
                      const copy = [...importDrafts];
                      copy[idx].tx_type = e.target.value as "expense" | "income" | "transfer";
                      setImportDrafts(copy);
                    }}
                    className="rounded-lg border px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                    <option value="transfer">Transfer</option>
                  </select>
                  <select
                    value={row.category}
                    onChange={(e) => {
                      if (e.target.value === "__others__") {
                        const entered = window.prompt("Enter custom category name:")?.trim();
                        if (!entered) return;
                        rememberCustomCategory(entered);
                        const copy = [...importDrafts];
                        copy[idx].category = entered;
                        setImportDrafts(copy);
                        return;
                      }
                      const copy = [...importDrafts];
                      copy[idx].category = e.target.value;
                      setImportDrafts(copy);
                    }}
                    className="rounded-lg border px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    {!availableCategories.includes(row.category) && (
                      <option value={row.category}>{row.category}</option>
                    )}
                    {availableCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value="__others__">Others</option>
                  </select>
                  <select
                    value={row.account_id}
                    onChange={(e) => {
                      const copy = [...importDrafts];
                      copy[idx].account_id = e.target.value;
                      setImportDrafts(copy);
                    }}
                    className="rounded-lg border px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    {data.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={row.amount}
                    onChange={(e) => {
                      const copy = [...importDrafts];
                      copy[idx].amount = Number(e.target.value) || 0;
                      setImportDrafts(copy);
                    }}
                    className="rounded-lg border px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={row.notes}
                      onChange={(e) => {
                        const copy = [...importDrafts];
                        copy[idx].notes = e.target.value;
                        setImportDrafts(copy);
                      }}
                      className="min-w-0 flex-1 rounded-lg border px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setImportDrafts(importDrafts.filter((_, i) => i !== idx))}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setImportDrafts([])} className="cursor-pointer rounded-xl border px-3.5 py-2 text-xs dark:border-slate-700">
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  importDrafts.forEach((d) => {
                    if (!TX_CATEGORIES.includes(d.category)) rememberCustomCategory(d.category);
                  });
                  const next = await importFinanceTxs(accessToken, importDrafts);
                  setData(next);
                  onHydrationSync(next.hydration);
                  setImportDrafts([]);
                }}
                className="cursor-pointer rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
              >
                Import All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Modal */}
      {accModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const next = await saveFinanceAccount(
                accessToken,
                {
                  name: accName.trim(),
                  group_type: accGroup,
                  institution: accInstitution.trim() || "Bank",
                  last4: accLast4.slice(-4),
                  balance: Number(accBalance) || 0,
                  credit_limit: accLimit ? Number(accLimit) : null,
                  is_primary: accPrimary,
                },
                editingAcc?.id
              );
              setData(next);
              setAccModalOpen(false);
            }}
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">{editingAcc ? "Edit Account" : "Add Account"}</h4>
              <button type="button" onClick={() => setAccModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="Account Name (e.g. HDFC Savings)"
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={accGroup}
                onChange={(e) => setAccGroup(e.target.value as "bank" | "credit_card" | "loan")}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                <option value="bank">Bank</option>
                <option value="credit_card">Credit Card</option>
                <option value="loan">Loan</option>
              </select>
              <input
                type="text"
                placeholder="Institution"
                value={accInstitution}
                onChange={(e) => setAccInstitution(e.target.value)}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <input
                type="number"
                placeholder="Balance (₹)"
                value={accBalance}
                onChange={(e) => setAccBalance(e.target.value)}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Last 4 digits"
                maxLength={4}
                value={accLast4}
                onChange={(e) => setAccLast4(e.target.value)}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>
            {accGroup === "credit_card" && (
              <input
                type="number"
                placeholder="Credit limit (₹)"
                value={accLimit}
                onChange={(e) => setAccLimit(e.target.value)}
                className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
              />
            )}
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={accPrimary}
                onChange={(e) => setAccPrimary(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              Primary account (★)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAccModalOpen(false)} className="cursor-pointer rounded-xl border px-3.5 py-2 text-xs dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" className="cursor-pointer rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Investment Modal */}
      {invModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!invName.trim()) return;
              const next = await saveFinanceInvestment(
                accessToken,
                {
                  name: invName.trim(),
                  asset_class: invClass,
                  platform: invPlatform.trim(),
                  scheme_code: invSchemeCode.trim() || null,
                  symbol_source: invSymbolSource,
                  units: invUnits ? Number(invUnits) : null,
                  invested_amount: Number(invInvested) || 0,
                  current_value: Number(invCurrent) || 0,
                  notes: invNotes.trim(),
                },
                editingInv?.id
              );
              setData(next);
              onHydrationSync(next.hydration);
              setInvModalOpen(false);
            }}
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">
                {editingInv ? "Edit Investment" : "Add Investment"}
              </h4>
              <button type="button" onClick={() => setInvModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={invClass}
                onChange={(e) => {
                  const nextClass = e.target.value as InvestmentAssetClass;
                  setInvClass(nextClass);
                  setCatalogItems([]);
                  if (!editingInv || nextClass !== editingInv.asset_class) {
                    setInvName("");
                    setInvSchemeCode("");
                    setCatalogSearch("");
                    setComboOpen(false);
                    setIsCustomInv(false);
                    setInvSymbolSource(
                      nextClass === "mutual_fund" || nextClass === "debt" ? "mfapi" : "yahoo"
                    );
                  }
                }}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                <option value="equity">Equity</option>
                <option value="etf">ETF</option>
                <option value="mutual_fund">Mutual Funds</option>
                <option value="debt">Debt</option>
                <option value="commodity">Commodity</option>
                <option value="bond">Bond</option>
              </select>
              <input
                type="text"
                placeholder="Platform (e.g. Zerodha, Groww)"
                value={invPlatform}
                onChange={(e) => setInvPlatform(e.target.value)}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>

            <div className="relative space-y-1.5 rounded-xl border border-sky-500/20 bg-sky-500/5 p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sky-700 dark:text-cyan-300">
                  Holding ({invClass === "etf" ? "ETF" : invClass.replace("_", " ")})
                </span>
                {loadingCatalog && <span className="text-[10px] text-slate-400">Searching...</span>}
              </div>
              <input
                type="text"
                required
                placeholder={`Type or pick ${invClass === "etf" ? "ETF" : invClass.replace("_", " ")} holding...`}
                value={catalogSearch || invName}
                onFocus={() => setComboOpen(true)}
                onChange={(e) => {
                  const val = e.target.value;
                  setCatalogSearch(val);
                  setInvName(val);
                  setInvSchemeCode("");
                  setComboOpen(true);
                }}
                className="w-full rounded-lg border bg-white px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
              />
              {comboOpen && (
                <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-800 dark:bg-slate-950">
                  {catalogItems.map((item) => {
                    const optionKey = item.code ? `${item.source}:${item.code}` : `manual:${item.name}`;
                    return (
                      <button
                        key={optionKey}
                        type="button"
                        onClick={() => {
                          setInvName(item.name);
                          setCatalogSearch(item.code ? `${item.name} (${item.code})` : item.name);
                          setInvSchemeCode(item.code);
                          setInvSymbolSource(item.source);
                          if (!invPlatform.trim()) setInvPlatform(item.platform);
                          setIsCustomInv(false);
                          setComboOpen(false);
                        }}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-2 text-left text-xs hover:bg-sky-500/10 dark:border-slate-900"
                      >
                        <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                          {item.name}
                        </span>
                        {item.code && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400">
                            {item.code}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomInv(true);
                      setInvSymbolSource("manual");
                      setInvSchemeCode("");
                      setComboOpen(false);
                    }}
                    className="w-full cursor-pointer px-2.5 py-2 text-left text-xs font-medium text-sky-600 hover:bg-sky-500/10 dark:text-cyan-300"
                  >
                    + Use custom holding &ldquo;{catalogSearch || invName || "Custom"}&rdquo;
                  </button>
                </div>
              )}
              {invSchemeCode && (
                <p className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                  Tracked ticker: {invSchemeCode} ({invSymbolSource})
                </p>
              )}
            </div>

            {isCustomInv && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Custom Holding Name"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                />
                <input
                  type="text"
                  placeholder="Ticker / AMFI Code (opt.)"
                  value={invSchemeCode}
                  onChange={(e) => setInvSchemeCode(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="mb-1 block text-[10px] font-medium text-slate-500">Invested (₹)</label>
                <input
                  type="number"
                  required
                  step="0.01"
                  placeholder="e.g. 50000"
                  value={invInvested}
                  onChange={(e) => setInvInvested(e.target.value)}
                  className="w-full min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-medium text-slate-500">Current Value (₹)</label>
                <input
                  type="number"
                  required
                  step="0.01"
                  placeholder="e.g. 54200"
                  value={invCurrent}
                  onChange={(e) => setInvCurrent(e.target.value)}
                  className="w-full min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                type="number"
                step="0.0001"
                placeholder="Units / Qty (optional)"
                value={invUnits}
                onChange={(e) => setInvUnits(e.target.value)}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Notes (optional)"
                value={invNotes}
                onChange={(e) => setInvNotes(e.target.value)}
                className="min-w-0 rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              P&amp;L updates automatically as live market prices move from your entered Current Value.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setInvModalOpen(false)} className="cursor-pointer rounded-xl border px-3.5 py-2 text-xs dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" className="cursor-pointer rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
