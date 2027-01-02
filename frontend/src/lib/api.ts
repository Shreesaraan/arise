import { setCachedData } from "./cache";
import { inferActionLabel, runTrackedRequest } from "./loadingBus";

export interface Attributes {
  strength: number;
  focus: number;
  discipline: number;
  wisdom: number;
  confidence: number;
}

export interface SeasonStatus {
  season_code: string;
  season_label: string;
  start_date: string;
  end_date: string;
  days_remaining: number;
  rank_number: number;
  rank_code: string;
  rank_title: string;
  sub_level: number;
  season_step: number;
  season_xp: number;
  xp_into_step: number;
  xp_to_next_step: number;
  image_path: string;
  accent_hex: string;
  tasks_completed: number;
  tasks_total: number;
  completion_pct: number;
  qualified_80pct: boolean;
  consecutive_80pct_seasons: number;
  bonus_months_earned: number;
}

export interface MembershipStatus {
  subscription_plan: string;
  trial_started_at: string | null;
  membership_expires_at: string | null;
  days_remaining: number;
  consecutive_80pct_seasons: number;
  bonus_months_earned: number;
}

export interface UserProfile {
  name: string;
  handle: string;
  user_id_tag: string | null;
  dob: string | null;
  city: string;
  onboarding_completed: boolean;
  avatar_url: string | null;
  class_archetype: string;
  level: number;
  xp: number;
  xp_into_level: number;
  xp_to_next_level: number;
  active_rank: string;
  streak_days: number;
  attributes: Attributes;
  season: SeasonStatus;
  membership: MembershipStatus;
}

export interface UserPreferences {
  theme: "dark" | "light";
  reduced_motion: boolean;
  timezone: string;
}

export interface UserDevice {
  id: string;
  device_key: string;
  device_name: string;
  platform: string;
  last_ip: string | null;
  last_seen_at: string;
}

export interface AccountDeletionStatus {
  pending: boolean;
  requested_at: string | null;
  scheduled_purge_at: string | null;
  days_remaining: number;
}

export interface AuthHydration {
  id: string;
  email: string;
  auth_provider: string;
  is_returning_user: boolean;
  welcome_message: string;
  account_deletion?: AccountDeletionStatus;
  profile: UserProfile;
  preferences: UserPreferences;
  devices: UserDevice[];
}

export interface SeasonalTask {
  id: string;
  season_code: string;
  title: string;
  category: string;
  target_value: number;
  current_value: number;
  unit: string;
  xp_reward: number;
  attribute_key: string;
  completed: boolean;
}

export interface OverviewHabit {
  id: string;
  title: string;
  category: string;
  xp_reward: number;
  attribute_key: string;
  completed_today: boolean;
  streak_days: number;
}

export interface OverviewDashboard {
  hydration: AuthHydration;
  habits: OverviewHabit[];
  seasonal_tasks: SeasonalTask[];
  today_xp_earned: number;
  finance_daily_xp_cap: number;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

export function getOrCreateDeviceId(): {
  deviceKey: string;
  deviceName: string;
  platform: string;
} {
  if (typeof window === "undefined") {
    return { deviceKey: "ssr", deviceName: "Server", platform: "Web" };
  }
  const storageKey = "arise_device_key";
  let deviceKey = window.localStorage.getItem(storageKey);
  if (!deviceKey) {
    deviceKey = `web-${crypto.randomUUID()}`;
    window.localStorage.setItem(storageKey, deviceKey);
  }
  const ua = navigator.userAgent;
  const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const platform = isMobile ? "Mobile" : "Desktop";
  const browser = ua.includes("Edg")
    ? "Edge"
    : ua.includes("Chrome")
    ? "Chrome"
    : ua.includes("Firefox")
    ? "Firefox"
    : ua.includes("Safari")
    ? "Safari"
    : "Browser";
  return {
    deviceKey,
    deviceName: `${browser} (${platform})`,
    platform,
  };
}

async function apiFetch<T>(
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
    if (res.status === 204) return undefined as T;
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

export function syncAuthSession(token: string): Promise<AuthHydration> {
  const { deviceKey, deviceName, platform } = getOrCreateDeviceId();
  return apiFetch<AuthHydration>("/api/v1/auth/session", token, {
    method: "POST",
    body: JSON.stringify({
      device_key: deviceKey,
      device_name: deviceName,
      platform,
    }),
  });
}

export function checkUserIdAvailability(
  token: string,
  userIdTag: string
): Promise<{ user_id_tag: string; available: boolean; reason: string | null }> {
  return apiFetch(
    `/api/v1/users/check-user-id/${encodeURIComponent(userIdTag)}`,
    token
  );
}

export function completeOnboarding(
  token: string,
  payload: { name: string; user_id_tag: string; dob: string; city: string }
): Promise<AuthHydration> {
  return apiFetch<AuthHydration>("/api/v1/users/me/onboarding", token, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateProfile(
  token: string,
  patch: Partial<
    Pick<UserProfile, "name" | "dob" | "city" | "avatar_url" | "class_archetype">
  >
): Promise<AuthHydration> {
  return apiFetch<AuthHydration>("/api/v1/users/me/profile", token, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function updatePreferences(
  token: string,
  patch: Partial<UserPreferences>
): Promise<AuthHydration> {
  return apiFetch<AuthHydration>("/api/v1/users/me/preferences", token, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function revokeDevice(token: string, deviceId: string): Promise<void> {
  return apiFetch<void>(`/api/v1/users/me/devices/${deviceId}`, token, {
    method: "DELETE",
  });
}

export interface SeasonHistoryEntry {
  season_code: string;
  season_label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  season_xp: number;
  rank_number: number;
  rank_code: string;
  rank_title: string;
  sub_level: number;
  season_step: number;
  image_path: string;
  accent_hex: string;
  tasks_completed: number;
  tasks_total: number;
  completion_pct: number;
}

export interface SeasonHistoryResponse {
  current_level: number;
  total_xp: number;
  highest_rank_number: number;
  highest_rank_code: string;
  highest_rank_title: string;
  seasons: SeasonHistoryEntry[];
}

export function fetchSeasonHistory(token: string): Promise<SeasonHistoryResponse> {
  return apiFetch<SeasonHistoryResponse>("/api/v1/users/me/season-history", token);
}

export function deleteMyAccount(token: string): Promise<AuthHydration> {
  return apiFetch<AuthHydration>("/api/v1/users/me", token, {
    method: "DELETE",
  });
}

export function recoverMyAccount(token: string): Promise<AuthHydration> {
  return apiFetch<AuthHydration>("/api/v1/users/me/recover", token, {
    method: "POST",
  });
}

export async function fetchOverviewDashboard(token: string): Promise<OverviewDashboard> {
  return setCachedData(
    token,
    "overview",
    await apiFetch<OverviewDashboard>("/api/v1/overview", token)
  );
}

export async function createOverviewHabit(
  token: string,
  payload: {
    title: string;
    category: string;
    xp_reward: number;
    attribute_key: "strength" | "focus" | "discipline" | "wisdom" | "confidence";
  }
): Promise<OverviewDashboard> {
  return setCachedData(
    token,
    "overview",
    await apiFetch<OverviewDashboard>("/api/v1/overview/habits", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );
}

export async function toggleOverviewHabit(
  token: string,
  habitId: string
): Promise<OverviewDashboard> {
  return setCachedData(
    token,
    "overview",
    await apiFetch<OverviewDashboard>(
      `/api/v1/overview/habits/${habitId}/toggle`,
      token,
      { method: "POST" }
    )
  );
}

export interface LifestyleHabit {
  id: string;
  title: string;
  category: string;
  difficulty: "Easy" | "Medium" | "Hard" | "Boss";
  cadence: "daily" | "weekly" | "monthly";
  frequency: string;
  target_value: number;
  unit: string;
  time_of_day: "Morning" | "Afternoon" | "Evening" | "Anytime";
  xp_reward: number;
  attribute_key: keyof Attributes;
  status: "todo" | "done" | "skipped";
  streak_days: number;
}

export interface HeatmapCell {
  date: string;
  completed: number;
  total: number;
  ratio: number;
}

export interface LifestyleSummary {
  hydration: AuthHydration;
  habits: LifestyleHabit[];
  heatmap_28d: HeatmapCell[];
  avg_consistency_pct: number;
}

export async function fetchLifestyle(token: string): Promise<LifestyleSummary> {
  return setCachedData(
    token,
    "lifestyle",
    await apiFetch<LifestyleSummary>("/api/v1/lifestyle", token)
  );
}

export async function saveLifestyleHabit(
  token: string,
  payload: {
    title: string;
    category: string;
    difficulty: "Easy" | "Medium" | "Hard" | "Boss";
    cadence: "daily" | "weekly" | "monthly";
    frequency: string;
    target_value: number;
    unit: string;
    time_of_day: "Morning" | "Afternoon" | "Evening" | "Anytime";
    attribute_key: keyof Attributes;
  },
  editId?: string
): Promise<LifestyleSummary> {
  if (editId) {
    return setCachedData(
      token,
      "lifestyle",
      await apiFetch<LifestyleSummary>(`/api/v1/lifestyle/habits/${editId}`, token, {
        method: "PATCH",
        body: JSON.stringify(payload),
      })
    );
  }
  return setCachedData(
    token,
    "lifestyle",
    await apiFetch<LifestyleSummary>("/api/v1/lifestyle/habits", token, {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );
}

export async function deleteLifestyleHabit(
  token: string,
  habitId: string
): Promise<LifestyleSummary> {
  return setCachedData(
    token,
    "lifestyle",
    await apiFetch<LifestyleSummary>(`/api/v1/lifestyle/habits/${habitId}`, token, {
      method: "DELETE",
    })
  );
}

export async function toggleLifestyleHabit(
  token: string,
  habitId: string
): Promise<LifestyleSummary> {
  return setCachedData(
    token,
    "lifestyle",
    await apiFetch<LifestyleSummary>(
      `/api/v1/lifestyle/habits/${habitId}/toggle`,
      token,
      { method: "POST" }
    )
  );
}

export async function skipLifestyleHabit(
  token: string,
  habitId: string
): Promise<LifestyleSummary> {
  return setCachedData(
    token,
    "lifestyle",
    await apiFetch<LifestyleSummary>(
      `/api/v1/lifestyle/habits/${habitId}/skip`,
      token,
      { method: "POST" }
    )
  );
}

export async function toggleSeasonalTask(
  token: string,
  taskId: string
): Promise<OverviewDashboard> {
  return setCachedData(
    token,
    "overview",
    await apiFetch<OverviewDashboard>(
      `/api/v1/overview/seasonal-tasks/${taskId}/toggle`,
      token,
      { method: "POST" }
    )
  );
}

export interface EmailAuthResponse {
  access_token: string;
  email: string;
  hydration: AuthHydration;
}

async function publicAuthFetch<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const payload = JSON.stringify(body);
  return runTrackedRequest(
    {
      key: `POST:${path}:${payload}`,
      label: inferActionLabel("POST", path),
      showOverlay: true,
      deduplicate: true,
      reportError: false,
    },
    async () => {
      const { deviceKey, deviceName } = getOrCreateDeviceId();
      const res = await fetch(`${API_BASE}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-Id": deviceKey,
          "X-Device-Name": deviceName,
        },
        body: payload,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(err.detail || "Authentication request failed");
      }
      return res.json();
    }
  );
}

export const emailSignup = (payload: {
  email: string;
  password: string;
  full_name?: string;
}) => publicAuthFetch<EmailAuthResponse>("/api/v1/auth/signup", payload);

export const emailLogin = (payload: { email: string; password: string }) =>
  publicAuthFetch<EmailAuthResponse>("/api/v1/auth/login", payload);

export const forgotPasswordRequest = (email: string) =>
  publicAuthFetch<{ ok: boolean; message: string; dev_reset_code?: string }>(
    "/api/v1/auth/forgot-password",
    { email }
  );

export const resetPasswordConfirm = (payload: {
  email: string;
  code: string;
  new_password: string;
}) =>
  publicAuthFetch<{ ok: boolean; message: string }>(
    "/api/v1/auth/reset-password",
    payload
  );

export async function getGoogleOAuthUrl(): Promise<{
  configured: boolean;
  authorize_url: string | null;
  local_preview_allowed: boolean;
}> {
  const res = await fetch(`${API_BASE}/api/v1/auth/google/url`);
  if (!res.ok) {
    throw new Error("Unable to inspect Google OAuth configuration.");
  }
  return res.json();
}

export const googlePreviewLogin = (payload: { email: string; full_name?: string }) =>
  publicAuthFetch<EmailAuthResponse>("/api/v1/auth/google-preview", payload);
