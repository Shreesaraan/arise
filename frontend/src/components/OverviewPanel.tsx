"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Circle,
  Flame,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import {
  Attributes,
  OverviewDashboard,
  createOverviewHabit,
  toggleOverviewHabit,
} from "@/lib/api";
import AttributeRadarChart from "./AttributeRadarChart";

interface OverviewPanelProps {
  accessToken: string;
  dashboard: OverviewDashboard;
  showWelcomeBanner: boolean;
  onDismissWelcome: () => void;
  onDashboardUpdated: (next: OverviewDashboard) => void;
}

const ATTR_META: {
  key: keyof Attributes;
  short: string;
  label: string;
  accent: string;
}[] = [
  { key: "strength", short: "STR", label: "Strength", accent: "from-rose-500 to-orange-400" },
  { key: "focus", short: "FOC", label: "Focus", accent: "from-sky-500 to-cyan-400" },
  { key: "discipline", short: "DIS", label: "Discipline", accent: "from-emerald-500 to-teal-400" },
  { key: "wisdom", short: "WIS", label: "Wisdom", accent: "from-amber-500 to-yellow-400" },
  { key: "confidence", short: "CON", label: "Confidence", accent: "from-violet-500 to-indigo-400" },
];

export default function OverviewPanel({
  accessToken,
  dashboard,
  showWelcomeBanner,
  onDismissWelcome,
  onDashboardUpdated,
}: OverviewPanelProps) {
  const { hydration, habits, today_xp_earned } = dashboard;
  const { profile } = hydration;
  const { season } = profile;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAddHabit, setShowAddHabit] = useState(false);
  const [habitTitle, setHabitTitle] = useState("");
  const [habitAttr, setHabitAttr] = useState<keyof Attributes>("discipline");
  const [habitXp, setHabitXp] = useState(25);
  const [addingHabit, setAddingHabit] = useState(false);

  const completedHabits = habits.filter((h) => h.completed_today).length;
  const dailyPct =
    habits.length > 0 ? Math.round((completedHabits / habits.length) * 100) : 0;

  const lifetimeXpPct =
    profile.xp_to_next_level > 0
      ? Math.min(
          100,
          Math.round((profile.xp_into_level / profile.xp_to_next_level) * 100)
        )
      : 100;

  const seasonStepPct =
    season.xp_to_next_step > 0
      ? Math.min(
          100,
          Math.round((season.xp_into_step / season.xp_to_next_step) * 100)
        )
      : 100;

  const now = new Date();
  const dateHeader = `${now
    .toLocaleDateString("en-US", { weekday: "long" })
    .toUpperCase()}, ${now
    .toLocaleDateString("en-US", { month: "long", day: "numeric" })
    .toUpperCase()}`;

  const ringRadius = 32;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (dailyPct / 100) * ringCirc;

  async function handleToggleHabit(habitId: string) {
    const prev = dashboard;
    const nextHabits = dashboard.habits.map((h) =>
      h.id === habitId
        ? {
            ...h,
            completed_today: !h.completed_today,
            streak_days: h.completed_today ? Math.max(0, h.streak_days - 1) : h.streak_days + 1,
          }
        : h
    );
    onDashboardUpdated({ ...dashboard, habits: nextHabits });
    setBusyId(habitId);
    try {
      const next = await toggleOverviewHabit(accessToken, habitId);
      onDashboardUpdated(next);
    } catch {
      onDashboardUpdated(prev);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateHabit(e: React.FormEvent) {
    e.preventDefault();
    if (!habitTitle.trim()) return;
    setAddingHabit(true);
    try {
      const next = await createOverviewHabit(accessToken, {
        title: habitTitle.trim(),
        category: "Discipline",
        xp_reward: habitXp,
        attribute_key: habitAttr,
      });
      onDashboardUpdated(next);
      setHabitTitle("");
      setShowAddHabit(false);
    } finally {
      setAddingHabit(false);
    }
  }

  return (
    <div className="space-y-4">
      {showWelcomeBanner && (
        <div className="arise-glass flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs text-sky-800 dark:text-cyan-200">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="h-4 w-4 shrink-0 text-sky-500" />
            <span className="truncate">
              {hydration.welcome_message} · <strong>{season.season_code}</strong> ({season.days_remaining}d left)
            </span>
          </div>
          <button
            type="button"
            onClick={onDismissWelcome}
            className="cursor-pointer rounded p-1 hover:bg-sky-500/20"
            aria-label="Dismiss welcome"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 1. Compact Mobile-First Header */}
      <div className="space-y-0.5 px-0.5">
        <p className="truncate font-mono text-[10px] uppercase tracking-[0.14em] text-sky-700 dark:text-cyan-400">
          {dateHeader}
        </p>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
          Make today count, {profile.name.split(" ")[0]}.
        </h1>
      </div>

      {/* 2. System Status + Daily Momentum Card (Smooth mask gradient, no vertical divider line) */}
      <section className="arise-glass relative flex min-h-[175px] flex-col justify-between overflow-hidden rounded-2xl p-4 sm:p-5">
        <div
          className="pointer-events-none absolute inset-y-0 right-0 w-44 sm:w-64"
          style={{
            WebkitMaskImage:
              "linear-gradient(to left, rgba(0,0,0,0.88) 15%, rgba(0,0,0,0) 100%)",
            maskImage:
              "linear-gradient(to left, rgba(0,0,0,0.88) 15%, rgba(0,0,0,0) 100%)",
          }}
        >
          <img
            src={season.image_path}
            alt={`Rank ${season.rank_number} ${season.rank_title}`}
            className="h-full w-full object-cover object-top"
          />
        </div>

        <div className="relative z-10 flex max-w-[74%] items-center gap-3.5 sm:max-w-[68%]">
          <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
            <svg className="h-20 w-20 -rotate-90" viewBox="0 0 80 80">
              <circle
                cx="40"
                cy="40"
                r={ringRadius}
                strokeWidth="6"
                fill="none"
                className="stroke-slate-300/70 dark:stroke-slate-800"
              />
              <circle
                cx="40"
                cy="40"
                r={ringRadius}
                strokeWidth="6"
                fill="none"
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringOffset}
                className="stroke-sky-500 transition-all duration-500"
              />
            </svg>
            <span className="absolute font-mono text-sm font-bold text-slate-900 dark:text-white">
              {dailyPct}%
            </span>
          </div>

          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-600 dark:text-cyan-400">
              Daily Momentum
            </p>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="font-mono text-3xl font-bold leading-none text-slate-900 dark:text-white">
                {completedHabits}
              </span>
              <span className="font-mono text-base font-medium text-slate-500 dark:text-slate-400">
                /{habits.length}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-300">
              @{profile.user_id_tag ?? profile.handle} · {profile.class_archetype}
            </p>
          </div>
        </div>

        <div className="relative z-10 mt-3 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-lg border border-sky-500/30 bg-sky-500/15 px-2.5 py-1 font-mono font-semibold text-sky-700 dark:text-cyan-300">
            +{today_xp_earned} XP today
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 font-mono font-medium text-amber-700 dark:text-amber-300">
            <Flame className="h-3.5 w-3.5" />
            {profile.streak_days}
          </span>
          <span className="rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1 font-mono text-indigo-700 dark:text-indigo-300">
            Rank {season.rank_number} · Lv {season.sub_level}/5
          </span>
        </div>
      </section>

      {/* 3. Spider-Web Attribute Radar + Stat Progress Bars */}
      <section className="arise-glass rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-600 dark:text-cyan-400">
              Status Matrix
            </p>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Attributes &amp; Growth Web
            </h2>
          </div>
        </div>

        <div className="grid items-center gap-4 md:grid-cols-12">
          <div className="md:col-span-5">
            <AttributeRadarChart attributes={profile.attributes} />
          </div>

          <div className="space-y-2.5 md:col-span-7">
            {ATTR_META.map((a) => {
              const val = profile.attributes[a.key];
              const pct = Math.min(100, Math.round((val / 150) * 100));
              return (
                <div key={a.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      <span className="font-mono font-semibold text-sky-600 dark:text-cyan-400">
                        {a.short}
                      </span>{" "}
                      · {a.label}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {val}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800/90">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${a.accent} transition-all`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. Level vs Active 3-Month Season */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="arise-glass rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Level
              </p>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Level {profile.level}
              </h3>
            </div>
            <span className="font-mono text-xs font-semibold text-sky-700 dark:text-cyan-300">
              {profile.xp.toLocaleString("en-IN")} XP
            </span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-500 transition-all"
              style={{ width: `${lifetimeXpPct}%` }}
            />
          </div>
        </div>

        <div className="arise-glass rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-violet-600 dark:text-violet-300">
                {season.season_label} · {season.days_remaining}d left
              </p>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Rank {season.rank_number} · {season.rank_title}
              </h3>
            </div>
            <span className="font-mono text-xs font-semibold text-violet-700 dark:text-violet-300">
              Lv {season.sub_level}/5
            </span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all"
              style={{ width: `${seasonStepPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* 5. Daily Habits */}
      <section className="arise-glass rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Today&apos;s Habits
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tap to complete or undo anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddHabit((v) => !v)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/15 px-2.5 text-xs font-medium text-sky-700 dark:text-cyan-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>

          {showAddHabit && (
            <form
              onSubmit={handleCreateHabit}
              className="mt-3 space-y-2 rounded-xl border border-sky-500/20 bg-white/70 p-3 dark:bg-slate-900/70"
            >
              <input
                type="text"
                required
                value={habitTitle}
                onChange={(e) => setHabitTitle(e.target.value)}
                placeholder="Habit title"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <div className="flex items-center gap-2">
                <select
                  value={habitAttr}
                  onChange={(e) => setHabitAttr(e.target.value as keyof Attributes)}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="discipline">Discipline</option>
                  <option value="strength">Strength</option>
                  <option value="focus">Focus</option>
                  <option value="wisdom">Wisdom</option>
                  <option value="confidence">Confidence</option>
                </select>
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={habitXp}
                  onChange={(e) => setHabitXp(Number(e.target.value))}
                  className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={addingHabit}
                  className="cursor-pointer rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          <div className="mt-3 space-y-2">
            {habits.map((h) => (
              <button
                key={h.id}
                type="button"
                disabled={busyId === h.id}
                onClick={() => handleToggleHabit(h.id)}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2.5 text-left transition active:scale-[0.99] dark:bg-slate-900/50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {h.completed_today ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                  ) : (
                    <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                  )}
                  <div className="min-w-0">
                    <p
                      className={`truncate text-xs font-medium sm:text-sm ${
                        h.completed_today
                          ? "line-through text-slate-400"
                          : "text-slate-900 dark:text-slate-100"
                      }`}
                    >
                      {h.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {h.attribute_key} · {h.streak_days}d streak
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-xs font-semibold text-sky-600 dark:text-cyan-400">
                  +{h.xp_reward}
                </span>
              </button>
            ))}
          </div>
      </section>
    </div>
  );
}
