import { AuthHydration, LifestyleSummary, OverviewDashboard, SeasonalTask, getOrCreateDeviceId } from "./api";
import { getCachedData, setCachedData } from "./cache";
import { inferActionLabel, runTrackedRequest } from "./loadingBus";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

async function modFetch<T>(
  path: string,
  token: string,
  init?: RequestInit & { silent?: boolean; loadingLabel?: string }
): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const isMutation = method !== "GET";
  const bodyKey = typeof init?.body === "string" ? init.body : "";
  const dedupKey = `${method}:${path}:${bodyKey}`;

  const exec = async (): Promise<T> => {
    const { deviceKey, deviceName } = getOrCreateDeviceId();
    const isLocalDev = token.startsWith("local-dev:");
    const devEmail = isLocalDev ? token.slice("local-dev:".length) : "";
    const authHeaders: Record<string, string> = isLocalDev
      ? { "X-Dev-Email": devEmail }
      : { Authorization: `Bearer ${token}` };

    const { silent: _s, loadingLabel: _l, ...fetchInit } = init ?? {};
    const res = await fetch(`${API_BASE}${path}`, {
      ...fetchInit,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders,
        "X-Device-Id": deviceKey,
        "X-Device-Name": deviceName,
        ...(fetchInit.headers ?? {}),
      },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || "API request failed");
    }
    return res.json();
  };

  if (!isMutation || init?.silent) {
    return exec();
  }

  return runTrackedRequest(
    {
      key: dedupKey,
      label: init?.loadingLabel ?? inferActionLabel(method, path),
      showOverlay: true,
      deduplicate: true,
      reportError: true,
    },
    exec
  );
}

// ---------------- FITNESS ----------------

export type FitnessCategory = "workout" | "run" | "swim" | "cycle";

export interface FitnessExercise {
  name: string;
  sets: number;
  reps_list: string;
  weights_list: string;
  volume_kg?: number;
}

export interface FitnessSessionItem {
  id: string;
  category: FitnessCategory;
  title: string;
  session_date: string;
  duration_text: string;
  duration_min: number;
  subtype: string | null;
  environment: string | null;
  swim_style: string | null;
  distance_label: string | null;
  distance_km: number;
  pace: string | null;
  avg_speed_kmh: number | null;
  max_speed_kmh: number | null;
  split: string | null;
  routine_name: string | null;
  gear_name: string | null;
  exercises: FitnessExercise[];
  total_volume_kg: number;
  xp_earned: number;
}

export interface FitnessRoutineItem {
  id: string;
  name: string;
  split: string;
  target_minutes: number;
  exercises: FitnessExercise[];
}

export interface FitnessPBItem {
  id: string;
  category: FitnessCategory;
  metric_label: string;
  value: string;
  auto_calculated: boolean;
}

export interface FitnessGoalItem {
  id: string;
  category: FitnessCategory;
  metric_label: string;
  target_value: string;
}

export interface FitnessGearItem {
  id: string;
  category: FitnessCategory;
  name: string;
  usage: number;
  max_usage: number;
  unit: string;
}

export interface FitnessRaceItem {
  id: string;
  category: "run" | "swim" | "cycle";
  status: "completed" | "upcoming";
  race_date: string;
  race_name: string;
  location: string;
  distance: string;
  pace: string;
  timing: string;
}

export interface FitnessData {
  hydration: AuthHydration;
  sessions: FitnessSessionItem[];
  routines: FitnessRoutineItem[];
  pbs: FitnessPBItem[];
  goals: FitnessGoalItem[];
  gears: FitnessGearItem[];
  races: FitnessRaceItem[];
  run_distance_options: string[];
  swim_distance_options: string[];
}

export const fetchFitness = async (token: string) =>
  setCachedData(token, "fitness", await modFetch<FitnessData>("/api/v1/fitness", token));

export const saveFitnessSession = async (
  token: string,
  payload: Record<string, unknown>,
  editId?: string
) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(
      editId ? `/api/v1/fitness/sessions/${editId}` : "/api/v1/fitness/sessions",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFitnessSession = async (token: string, id: string) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(`/api/v1/fitness/sessions/${id}`, token, {
      method: "DELETE",
    })
  );

export const saveFitnessRoutine = async (
  token: string,
  payload: Record<string, unknown>,
  editId?: string
) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(
      editId ? `/api/v1/fitness/routines/${editId}` : "/api/v1/fitness/routines",
      token,
      {
        method: editId ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      }
    )
  );

export const deleteFitnessRoutine = async (token: string, id: string) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(`/api/v1/fitness/routines/${id}`, token, {
      method: "DELETE",
    })
  );

export const saveFitnessPB = async (
  token: string,
  payload: { category: FitnessCategory; metric_label: string; value: string },
  editId?: string
) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(
      editId ? `/api/v1/fitness/pbs/${editId}` : "/api/v1/fitness/pbs",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFitnessPB = async (token: string, id: string) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(`/api/v1/fitness/pbs/${id}`, token, { method: "DELETE" })
  );

export const saveFitnessGoal = async (
  token: string,
  payload: { category: FitnessCategory; metric_label: string; value: string },
  editId?: string
) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(
      editId ? `/api/v1/fitness/goals/${editId}` : "/api/v1/fitness/goals",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFitnessGoal = async (token: string, id: string) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(`/api/v1/fitness/goals/${id}`, token, { method: "DELETE" })
  );

export const saveFitnessGear = async (
  token: string,
  payload: Record<string, unknown>
) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>("/api/v1/fitness/gears", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );

export const deleteFitnessGear = async (token: string, id: string) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(`/api/v1/fitness/gears/${id}`, token, { method: "DELETE" })
  );

export const saveFitnessRace = async (
  token: string,
  payload: Record<string, unknown>
) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>("/api/v1/fitness/races", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );

export const deleteFitnessRace = async (token: string, id: string) =>
  setCachedData(
    token,
    "fitness",
    await modFetch<FitnessData>(`/api/v1/fitness/races/${id}`, token, { method: "DELETE" })
  );

// ---------------- FINANCE ----------------

export interface FinanceAccountItem {
  id: string;
  name: string;
  group_type: "bank" | "credit_card" | "loan";
  institution: string;
  last4: string;
  balance: number;
  credit_limit: number | null;
  is_primary: boolean;
}

export interface FinanceTxItem {
  id: string;
  tx_type: "expense" | "income" | "transfer";
  amount: number;
  category: string;
  account_id: string | null;
  to_account_id: string | null;
  tx_date: string;
  notes: string;
  comments: string;
  is_recurring: boolean;
  xp_awarded: number;
}

export interface FinanceBudgetItem {
  id: string;
  category: string;
  limit_amount: number;
}

export interface FinanceGoalItem {
  id: string;
  title: string;
  target_amount: number;
  current_amount: number;
  target_date: string | null;
}

export type InvestmentAssetClass =
  | "equity"
  | "etf"
  | "debt"
  | "mutual_fund"
  | "commodity"
  | "bond";

export interface FinanceInvestmentItem {
  id: string;
  name: string;
  asset_class: InvestmentAssetClass;
  platform: string;
  scheme_code: string | null;
  symbol_source: string | null;
  units: number | null;
  baseline_price: number | null;
  latest_nav: number | null;
  nav_date: string | null;
  invested_amount: number;
  current_value: number;
  notes: string;
}

export interface InvestmentCatalogItem {
  name: string;
  code: string;
  source: string;
  platform: string;
}

export interface MutualFundSearchHit {
  scheme_code: string;
  scheme_name: string;
}

export interface FinanceData {
  hydration: AuthHydration;
  daily_xp_cap: number;
  accounts: FinanceAccountItem[];
  transactions: FinanceTxItem[];
  budgets: FinanceBudgetItem[];
  savings_goals: FinanceGoalItem[];
  investments: FinanceInvestmentItem[];
}

export const fetchFinance = async (token: string) =>
  setCachedData(token, "finance", await modFetch<FinanceData>("/api/v1/finance", token));

export const saveFinanceAccount = async (
  token: string,
  payload: Record<string, unknown>,
  editId?: string
) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(
      editId ? `/api/v1/finance/accounts/${editId}` : "/api/v1/finance/accounts",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFinanceAccount = async (token: string, id: string) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(`/api/v1/finance/accounts/${id}`, token, { method: "DELETE" })
  );

export const saveFinanceTx = async (
  token: string,
  payload: Record<string, unknown>,
  editId?: string
) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(
      editId ? `/api/v1/finance/transactions/${editId}` : "/api/v1/finance/transactions",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFinanceTx = async (token: string, id: string) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(`/api/v1/finance/transactions/${id}`, token, {
      method: "DELETE",
    })
  );

export const importFinanceTxs = async (
  token: string,
  items: Record<string, unknown>[]
) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>("/api/v1/finance/transactions/import", token, {
      method: "POST",
      body: JSON.stringify({ items }),
    })
  );

export const saveFinanceBudget = async (
  token: string,
  payload: { category: string; limit_amount: number },
  editId?: string
) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(
      editId ? `/api/v1/finance/budgets/${editId}` : "/api/v1/finance/budgets",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFinanceBudget = async (token: string, id: string) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(`/api/v1/finance/budgets/${id}`, token, { method: "DELETE" })
  );

export const saveFinanceGoal = async (
  token: string,
  payload: Record<string, unknown>,
  editId?: string
) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(
      editId ? `/api/v1/finance/goals/${editId}` : "/api/v1/finance/goals",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFinanceGoal = async (token: string, id: string) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(`/api/v1/finance/goals/${id}`, token, { method: "DELETE" })
  );

export const saveFinanceInvestment = async (
  token: string,
  payload: Record<string, unknown>,
  editId?: string
) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(
      editId ? `/api/v1/finance/investments/${editId}` : "/api/v1/finance/investments",
      token,
      { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) }
    )
  );

export const deleteFinanceInvestment = async (token: string, id: string) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData>(`/api/v1/finance/investments/${id}`, token, { method: "DELETE" })
  );

export const getInvestmentCatalog = (
  token: string,
  assetClass: InvestmentAssetClass,
  q = ""
) =>
  modFetch<InvestmentCatalogItem[]>(
    `/api/v1/finance/investments/catalog?asset_class=${assetClass}&q=${encodeURIComponent(q)}`,
    token
  );

export const refreshInvestmentPrices = async (token: string, silent = false) =>
  setCachedData(
    token,
    "finance",
    await modFetch<FinanceData & { nav_updated_count?: number }>(
      "/api/v1/finance/investments/refresh-prices",
      token,
      { method: "POST", silent }
    )
  );

// ---------------- PRODUCTIVITY ----------------

export interface FocusSessionItem {
  id: string;
  task_title: string;
  category: string;
  duration_min: number;
  xp_earned: number;
  completed_at: string;
}

export interface TodoTaskItem {
  id: string;
  title: string;
  priority: "Low" | "Medium" | "High";
  due_label: string;
  status: "todo" | "in_progress" | "completed";
}

export interface BookItem {
  id: string;
  title: string;
  author: string;
  total_pages: number;
  current_page: number;
  status: "reading" | "yet_to_read" | "completed";
}

export interface ProductivityData {
  hydration: AuthHydration;
  sessions: FocusSessionItem[];
  todos: TodoTaskItem[];
  books: BookItem[];
}

export const fetchProductivity = async (token: string) =>
  setCachedData(token, "productivity", await modFetch<ProductivityData>("/api/v1/productivity", token));

export const logFocusSession = async (
  token: string,
  payload: { task_title: string; category: string; duration_min: number }
) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>("/api/v1/productivity/focus", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );

export const deleteFocusSession = async (token: string, id: string) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>(`/api/v1/productivity/focus/${id}`, token, {
      method: "DELETE",
    })
  );

export const addTodoTask = async (
  token: string,
  payload: { title: string; priority: string; due_label: string }
) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>("/api/v1/productivity/todos", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );

export const setTodoStatus = async (
  token: string,
  id: string,
  status: "todo" | "in_progress" | "completed"
) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>(`/api/v1/productivity/todos/${id}`, token, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    })
  );

export const deleteTodoTask = async (token: string, id: string) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>(`/api/v1/productivity/todos/${id}`, token, {
      method: "DELETE",
    })
  );

export const addBook = async (
  token: string,
  payload: { title: string; author: string; total_pages: number }
) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>("/api/v1/productivity/books", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );

export const updateBookPage = async (token: string, id: string, current_page: number) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>(`/api/v1/productivity/books/${id}/page`, token, {
      method: "PATCH",
      body: JSON.stringify({ current_page }),
    })
  );

export const setBookStatus = async (
  token: string,
  id: string,
  status: "reading" | "yet_to_read" | "completed"
) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>(`/api/v1/productivity/books/${id}/status`, token, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    })
  );

export const deleteBook = async (token: string, id: string) =>
  setCachedData(
    token,
    "productivity",
    await modFetch<ProductivityData>(`/api/v1/productivity/books/${id}`, token, {
      method: "DELETE",
    })
  );

// ---------------- QUESTS & REPORTS ----------------

export interface QuestRecord {
  id: string;
  title: string;
  cadence: "daily" | "weekly" | "monthly";
  metric_key: string;
  target_value: number;
  current_value: number;
  unit: string;
  difficulty_rank: "C" | "B" | "A" | "S";
  xp_reward: number;
  attribute_key: string;
  completed: boolean;
}

export interface QuestsData {
  hydration: AuthHydration;
  quests: QuestRecord[];
  seasonal_tasks: SeasonalTask[];
}

export const fetchQuests = async (token: string) =>
  setCachedData(token, "quests", await modFetch<QuestsData>("/api/v1/quests", token));

export const createQuest = async (
  token: string,
  payload: {
    title: string;
    cadence: "daily" | "weekly" | "monthly" | "seasonal";
    metric_key: string;
    target_value: number;
    unit: string;
    difficulty_rank: "C" | "B" | "A" | "S";
    xp_reward: number;
    attribute_key: string;
  }
) =>
  setCachedData(
    token,
    "quests",
    await modFetch<QuestsData>("/api/v1/quests", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );

export const deleteQuest = async (token: string, id: string) =>
  setCachedData(
    token,
    "quests",
    await modFetch<QuestsData>(`/api/v1/quests/${id}`, token, { method: "DELETE" })
  );

export const deleteSeasonalQuest = async (token: string, taskId: string) =>
  setCachedData(
    token,
    "quests",
    await modFetch<QuestsData>(`/api/v1/quests/seasonal/${taskId}`, token, { method: "DELETE" })
  );

export interface ReportMetrics {
  xp: number;
  habits_completed: number;
  focus_minutes: number;
  fitness_sessions: number;
  workout_volume_kg: number;
  distance_km: number;
  inflow: number;
  outflow: number;
  net_saved: number;
}

export interface ReportFinanceSnapshot {
  total_invested: number;
  portfolio_value: number;
  portfolio_pnl: number;
  portfolio_pnl_pct: number;
  liquid_balance: number;
  net_worth: number;
  holdings_count: number;
}

export interface ReportsData {
  hydration: AuthHydration;
  period: "weekly" | "monthly";
  comparison_label: string;
  current: ReportMetrics;
  previous: ReportMetrics;
  series: { label: string; xp: number; inflow: number; outflow: number }[];
  finance_snapshot?: ReportFinanceSnapshot;
}

export const fetchReports = async (token: string, period: "weekly" | "monthly") =>
  setCachedData(
    token,
    `reports:${period}`,
    await modFetch<ReportsData>(`/api/v1/reports?period=${period}`, token)
  );

// ---------------- STRAVA INTEGRATION ----------------

export interface StravaStatus {
  configured: boolean;
  connected: boolean;
  athlete_id: string | null;
  athlete_name: string | null;
  last_synced_at: string | null;
  synced_activities_count: number;
  redirect_uri: string;
  imported_count?: number;
  hydration?: AuthHydration;
}

export const fetchStravaStatus = async (token: string) =>
  setCachedData(token, "strava_status", await modFetch<StravaStatus>("/api/v1/integrations/strava/status", token));

export const getStravaConnectUrl = (token: string) =>
  modFetch<{ configured: boolean; authorize_url: string | null; redirect_uri: string; detail?: string }>(
    "/api/v1/integrations/strava/connect-url",
    token
  );

export const syncStravaActivities = (token: string) =>
  modFetch<StravaStatus>("/api/v1/integrations/strava/sync", token, {
    method: "POST",
  });

export const disconnectStrava = (token: string) =>
  modFetch<StravaStatus>("/api/v1/integrations/strava", token, {
    method: "DELETE",
  });

// ---------------- FRIENDS ----------------

export interface FriendSummary {
  connection_id?: string;
  relationship?: "accepted" | "incoming" | "outgoing" | "none";
  user_id: string;
  name: string;
  user_name: string;
  handle: string;
  city: string;
  dob: string | null;
  avatar_url: string | null;
  class_archetype: string;
  level: number;
  rank_number: number;
  rank_code: string;
  rank_title: string;
  sub_level: number;
  image_path: string;
  accent_hex: string;
  streak_days: number;
}

export interface FriendsOverviewData {
  friends: FriendSummary[];
  incoming_requests: FriendSummary[];
  outgoing_requests: FriendSummary[];
}

export interface FriendCompetitiveProfile {
  profile: {
    user_id: string;
    name: string;
    user_name: string;
    handle: string;
    city: string;
    dob: string | null;
    avatar_url: string | null;
    class_archetype: string;
    level: number;
    xp: number;
    xp_into_level: number;
    xp_to_next_level: number;
    streak_days: number;
  };
  character: {
    rank_number: number;
    rank_code: string;
    rank_title: string;
    sub_level: number;
    season_label: string;
    image_path: string;
    accent_hex: string;
  };
  daily_momentum: {
    completed_habits: number;
    total_habits: number;
    daily_pct: number;
    today_xp_earned: number;
    streak_days: number;
  };
  attributes: {
    strength: number;
    vitality: number;
    discipline: number;
    focus: number;
    wisdom: number;
    wealth: number;
  };
}

export const fetchFriends = async (token: string) =>
  setCachedData(token, "friends", await modFetch<FriendsOverviewData>("/api/v1/friends", token));

export interface WorkspaceBootstrapData {
  overview: OverviewDashboard;
  lifestyle: LifestyleSummary;
  fitness: FitnessData;
  finance: FinanceData;
  productivity: ProductivityData;
  quests: QuestsData;
  friends: FriendsOverviewData;
}

export const fetchWorkspaceBootstrap = async (token: string): Promise<WorkspaceBootstrapData> => {
  const data = await modFetch<WorkspaceBootstrapData>("/api/v1/bootstrap", token);
  setCachedData(token, "overview", data.overview);
  setCachedData(token, "lifestyle", data.lifestyle);
  setCachedData(token, "fitness", data.fitness);
  setCachedData(token, "finance", data.finance);
  setCachedData(token, "productivity", data.productivity);
  setCachedData(token, "quests", data.quests);
  setCachedData(token, "friends", data.friends);
  return data;
};

export { getCachedData };

export const searchFriendUsers = (token: string, q: string) =>
  modFetch<FriendSummary[]>(`/api/v1/friends/search?q=${encodeURIComponent(q)}`, token);

export const sendFriendRequest = (token: string, user_id_tag: string) =>
  modFetch<{ status: string; detail: string }>("/api/v1/friends/request", token, {
    method: "POST",
    body: JSON.stringify({ user_id_tag }),
  });

export const acceptFriendRequest = (token: string, connectionId: string) =>
  modFetch<{ ok: boolean }>(`/api/v1/friends/${connectionId}/accept`, token, {
    method: "POST",
  });

export const removeFriendConnection = (token: string, connectionId: string) =>
  modFetch<{ ok: boolean }>(`/api/v1/friends/${connectionId}`, token, {
    method: "DELETE",
  });

export const fetchFriendProfile = (token: string, friendUserId: string) =>
  modFetch<FriendCompetitiveProfile>(`/api/v1/friends/${friendUserId}/profile`, token);
