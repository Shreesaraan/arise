"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  CheckSquare,
  Compass,
  Dumbbell,
  Flame,
  LayoutDashboard,
  LogOut,
  Moon,
  Sun,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { clearCachedData, getCachedData, setCachedData } from "@/lib/cache";
import {
  AuthHydration,
  OverviewDashboard,
  fetchOverviewDashboard,
  recoverMyAccount,
  updatePreferences,
} from "@/lib/api";
import { fetchWorkspaceBootstrap } from "@/lib/modulesApi";
import { ConfirmProvider, useConfirm } from "./ConfirmDialog";
import FinancePanel from "./FinancePanel";
import FitnessPanel from "./FitnessPanel";
import FriendsPanel from "./FriendsPanel";
import LifestylePanel from "./LifestylePanel";
import OnboardingSetupView from "./OnboardingSetupView";
import OverviewPanel from "./OverviewPanel";
import ProductivityPanel from "./ProductivityPanel";
import ProfilePanel from "./ProfilePanel";
import QuestsPanel from "./QuestsPanel";
import ReportsPanel from "./ReportsPanel";

export type AppTabId =
  | "overview"
  | "lifestyle"
  | "fitness"
  | "finance"
  | "productivity"
  | "quests"
  | "reports"
  | "friends"
  | "profile";

interface DashboardAuthShellProps {
  initialEmail: string;
  initialDisplayName: string;
  accessToken: string;
}

const PRIMARY_NAV: {
  id: AppTabId;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "overview", label: "Home", mobileLabel: "Home", icon: LayoutDashboard },
  { id: "lifestyle", label: "Habits", mobileLabel: "Habits", icon: Flame },
  { id: "fitness", label: "Fitness", mobileLabel: "Fitness", icon: Dumbbell },
  { id: "finance", label: "Finance", mobileLabel: "Finance", icon: Wallet },
  { id: "productivity", label: "Productivity", mobileLabel: "Productivity", icon: CheckSquare },
  { id: "quests", label: "Quests", mobileLabel: "Quests", icon: Compass },
  { id: "reports", label: "Reports", mobileLabel: "Reports", icon: BarChart3 },
];

export default function DashboardAuthShell(props: DashboardAuthShellProps) {
  return (
    <ConfirmProvider>
      <DashboardAuthShellInner {...props} />
    </ConfirmProvider>
  );
}

function DashboardAuthShellInner({
  initialEmail,
  initialDisplayName,
  accessToken,
}: DashboardAuthShellProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const [dashboard, setDashboard] = useState<OverviewDashboard | null>(() =>
    getCachedData<OverviewDashboard>(accessToken, "overview")
  );
  const [activeTab, setActiveTab] = useState<AppTabId>("overview");
  const [loading, setLoading] = useState(() => !getCachedData<OverviewDashboard>(accessToken, "overview"));
  const [error, setError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [showWelcomeBanner, setShowWelcomeBanner] = useState(true);

  function applyTheme(theme: "dark" | "light") {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
  }

  async function loadDashboard() {
    if (!dashboard) setLoading(true);
    setError(null);
    try {
      const boot = await fetchWorkspaceBootstrap(accessToken);
      setDashboard(boot.overview);
      applyTheme(boot.overview.hydration.preferences.theme);
    } catch (firstErr) {
      // Retry once after a short delay in case a cold-started backend is still waking up
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const boot = await fetchWorkspaceBootstrap(accessToken);
        setDashboard(boot.overview);
        applyTheme(boot.overview.hydration.preferences.theme);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : firstErr instanceof Error
            ? firstErr.message
            : "Failed to load ARISE workspace."
        );
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const stravaParam = params.get("strava");
      const stravaErr = params.get("strava_error");
      if (stravaParam === "connected" || stravaErr) {
        clearCachedData();
        setActiveTab("fitness");
        params.delete("strava");
        params.delete("strava_error");
        const cleanQs = params.toString();
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${cleanQs ? `?${cleanQs}` : ""}`
        );
      }
    }
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(() => {
    if (activeTab !== "overview" || !dashboard) return;
    fetchOverviewDashboard(accessToken)
      .then((next) => {
        setDashboard(next);
        applyTheme(next.hydration.preferences.theme);
      })
      .catch(() => {
        // Preserve existing state on transient error
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, accessToken]);

  async function handleSignOut() {
    const ok = await confirm({
      title: "Sign out of ARISE?",
      message: "You will be logged out on this device and returned to the sign-in screen.",
      confirmLabel: "Sign out",
      variant: "logout",
    });
    if (!ok) return;
    clearCachedData();
    document.cookie = "arise_dev_email=; path=/; max-age=0";
    document.cookie = "arise_session_token=; path=/; max-age=0";
    const supabase = createClient();
    if (supabase) await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  async function handleQuickToggleTheme() {
    if (!dashboard) return;
    const nextTheme =
      dashboard.hydration.preferences.theme === "dark" ? "light" : "dark";
    applyTheme(nextTheme);
    try {
      const updated = await updatePreferences(accessToken, { theme: nextTheme });
      handleHydrationSync(updated);
    } catch {
      // ignore transient toggle errors
    }
  }

  function handleHydrationSync(nextHydration: AuthHydration) {
    applyTheme(nextHydration.preferences.theme);
    if (nextHydration.account_deletion?.pending) {
      clearCachedData();
    }
    setDashboard((prev) => {
      if (!prev) return null;
      const updated = { ...prev, hydration: nextHydration };
      setCachedData(accessToken, "overview", updated);
      return updated;
    });
  }

  if (loading && !dashboard) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#050811] px-4 text-slate-200">
        <div className="flex w-full max-w-xs flex-col items-center gap-4 rounded-3xl border border-sky-400/25 bg-[#0b1120]/95 px-6 py-8 text-center shadow-2xl">
          <div className="relative flex h-16 w-16 items-center justify-center">
            <div className="absolute inset-0 animate-spin rounded-full border-2 border-sky-500/25 border-t-sky-400 border-r-cyan-400" />
            <img
              src="/logo.png"
              alt="ARISE"
              className="h-10 w-10 rounded-xl border border-sky-400/30 object-cover"
            />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">Synchronizing ARISE workspace...</p>
            <p className="font-mono text-[11px] text-sky-300/80">
              Loading your stats, quests &amp; progress
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (error && !dashboard) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg items-center justify-center px-4">
        <div className="w-full rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-700 dark:text-rose-300">
          <p className="font-semibold">Unable to reach ARISE backend</p>
          <p className="mt-1 text-xs">{error}</p>
          <button
            type="button"
            onClick={loadDashboard}
            className="mt-4 cursor-pointer rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white dark:bg-white dark:text-slate-900"
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  if (!dashboard) return null;

  const deletion = dashboard.hydration.account_deletion;
  if (deletion?.pending) {
    const purgeDateLabel = deletion.scheduled_purge_at
      ? new Date(deletion.scheduled_purge_at).toLocaleString("en-IN", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "in 14 days";
    return (
      <main className="mx-auto flex min-h-screen max-w-lg items-center justify-center px-4 py-10">
        <div className="w-full space-y-4 rounded-3xl border border-rose-500/35 bg-[#0b1120] p-6 text-slate-100 shadow-2xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-rose-300">
            14-Day Deletion Timer Active · {deletion.days_remaining} day
            {deletion.days_remaining === 1 ? "" : "s"} left
          </div>
          <h1 className="text-xl font-semibold text-white">
            Your ARISE account is scheduled for deletion
          </h1>
          <p className="text-xs leading-relaxed text-slate-300">
            Account <span className="font-mono text-sky-300">{dashboard.hydration.email}</span> will
            be permanently erased from our database on{" "}
            <strong className="text-white">{purgeDateLabel}</strong>. All profile, habits, fitness,
            finance, productivity, quests, and friends data will be deleted after the timer expires.
          </p>
          {error && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2 pt-2 sm:flex-row">
            <button
              type="button"
              disabled={recovering}
              onClick={async () => {
                setRecovering(true);
                setError(null);
                try {
                  clearCachedData();
                  await recoverMyAccount(accessToken);
                  await loadDashboard();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Could not recover account.");
                } finally {
                  setRecovering(false);
                }
              }}
              className="flex-1 cursor-pointer rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {recovering ? "Restoring..." : "Recover My Account"}
            </button>
            <button
              type="button"
              onClick={async () => {
                clearCachedData();
                document.cookie = "arise_dev_email=; path=/; max-age=0";
                document.cookie = "arise_session_token=; path=/; max-age=0";
                const supabase = createClient();
                if (supabase) await supabase.auth.signOut();
                router.push("/login");
                router.refresh();
              }}
              className="cursor-pointer rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Keep Deleted &amp; Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!dashboard.hydration.profile.onboarding_completed) {
    return (
      <OnboardingSetupView
        accessToken={accessToken}
        email={dashboard.hydration.email || initialEmail}
        defaultName={dashboard.hydration.profile.name || initialDisplayName}
        onCompleted={async () => {
          await loadDashboard();
        }}
      />
    );
  }

  const { hydration } = dashboard;
  const season = hydration.profile.season;

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-gradient-to-b from-sky-100 via-cyan-50/90 to-slate-100 pb-20 dark:from-[#061121] dark:via-[#071526] dark:to-[#040710] md:pb-10">
      {/* Luminous Atmospheric Shadow Character Backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_18%,rgba(56,189,248,0.28),transparent_60%)] dark:bg-[radial-gradient(circle_at_50%_18%,rgba(56,189,248,0.18),transparent_58%)]" />
        <img
          src={season.image_path}
          alt=""
          aria-hidden="true"
          className="mx-auto h-full w-full max-w-2xl object-cover object-top opacity-20 saturate-0 contrast-125 brightness-75 mix-blend-multiply dark:opacity-25 dark:mix-blend-screen dark:saturate-50"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-sky-50/35 via-transparent to-sky-100/85 dark:from-[#061121]/45 dark:via-transparent dark:to-[#040710]/90" />
      </div>

      {/* Sticky Mobile-First Top Bar */}
      <header className="sticky top-0 z-30 border-b border-sky-400/20 bg-white/75 backdrop-blur-xl dark:border-sky-400/15 dark:bg-[#060f1d]/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src="/logo.png"
              alt="ARISE Logo"
              className="h-8 w-8 shrink-0 rounded-lg border border-sky-400/30 object-cover shadow-sm"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold tracking-wider text-slate-900 dark:text-white">
                  ARISE
                </span>
                <span className="hidden rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-600 dark:text-indigo-300 sm:inline-block">
                  Level {hydration.profile.level}
                </span>
              </div>
            </div>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden items-center gap-1 md:flex">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    activeTab === item.id
                      ? "bg-sky-600 text-white shadow-sm shadow-sky-500/30"
                      : "text-slate-700 hover:bg-sky-500/10 dark:text-slate-300"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Quick Friends + Theme + Profile + Sign Out */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("friends")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                activeTab === "friends"
                  ? "bg-sky-600 text-white"
                  : "border border-sky-500/25 bg-white/70 text-slate-800 dark:bg-slate-900/70 dark:text-slate-200"
              }`}
              title="Friends & Rivals"
            >
              <Users className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Friends</span>
            </button>

            <button
              type="button"
              onClick={handleQuickToggleTheme}
              title="Toggle light/dark backdrop"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-sky-500/25 bg-white/70 text-slate-700 dark:bg-slate-900/70 dark:text-slate-200"
            >
              {hydration.preferences.theme === "dark" ? (
                <Sun className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-sky-600" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("profile")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                activeTab === "profile"
                  ? "bg-sky-600 text-white"
                  : "border border-sky-500/25 bg-white/70 text-slate-800 dark:bg-slate-900/70 dark:text-slate-200"
              }`}
              title="Profile & Settings"
            >
              <User className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Profile</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container (Mobile-First Spacing) */}
      <main className="relative z-10 mx-auto max-w-5xl px-3 py-4 sm:px-6 sm:py-6">
        {activeTab === "overview" && (
          <OverviewPanel
            accessToken={accessToken}
            dashboard={dashboard}
            showWelcomeBanner={showWelcomeBanner}
            onDismissWelcome={() => setShowWelcomeBanner(false)}
            onDashboardUpdated={setDashboard}
          />
        )}
        {activeTab === "lifestyle" && (
          <LifestylePanel
            accessToken={accessToken}
            onHydrationSync={handleHydrationSync}
          />
        )}
        {activeTab === "fitness" && (
          <FitnessPanel
            accessToken={accessToken}
            onHydrationSync={handleHydrationSync}
          />
        )}
        {activeTab === "finance" && (
          <FinancePanel
            accessToken={accessToken}
            onHydrationSync={handleHydrationSync}
          />
        )}
        {activeTab === "productivity" && (
          <ProductivityPanel
            accessToken={accessToken}
            onHydrationSync={handleHydrationSync}
          />
        )}
        {activeTab === "quests" && (
          <QuestsPanel
            accessToken={accessToken}
            onHydrationSync={handleHydrationSync}
          />
        )}
        {activeTab === "reports" && (
          <ReportsPanel
            accessToken={accessToken}
            onHydrationSync={handleHydrationSync}
          />
        )}
        {activeTab === "friends" && (
          <FriendsPanel accessToken={accessToken} />
        )}
        {activeTab === "profile" && (
          <ProfilePanel
            accessToken={accessToken}
            hydration={hydration}
            onHydrationUpdated={handleHydrationSync}
          />
        )}
      </main>

      {/* Static Non-Scrollable Mobile Bottom Nav */}
      <nav className="fixed right-0 bottom-0 left-0 z-30 grid h-14 grid-cols-[1fr_1fr_1fr_1fr_1.35fr_1fr_1fr] border-t border-sky-400/20 bg-white/95 backdrop-blur-xl dark:border-sky-400/15 dark:bg-[#060f1d]/95 md:hidden">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-medium transition ${
                active
                  ? "text-sky-600 dark:text-cyan-400"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="w-full truncate text-center">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
