"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Compass,
  Lock,
  Plus,
  Trash2,
  Trophy,
  X,
} from "lucide-react";
import { AuthHydration } from "@/lib/api";
import { getCachedData } from "@/lib/cache";
import {
  QuestsData,
  createQuest,
  deleteQuest,
  deleteSeasonalQuest,
  fetchQuests,
} from "@/lib/modulesApi";
import { useConfirm } from "./ConfirmDialog";

interface QuestsPanelProps {
  accessToken: string;
  onHydrationSync: (h: AuthHydration) => void;
}

type TimelineTab = "weekly" | "monthly" | "seasonal";

const METRIC_OPTIONS = [
  { key: "fitness_sessions", label: "Workouts / Cardio Sessions", unit: "sessions", defaultTarget: "4", attr: "strength" },
  { key: "cardio_km", label: "Total Cardio Distance (km)", unit: "km", defaultTarget: "25", attr: "strength" },
  { key: "focus_minutes", label: "Deep Work Focus Minutes", unit: "mins", defaultTarget: "180", attr: "focus" },
  { key: "focus_sessions", label: "Deep Work Focus Sessions", unit: "sessions", defaultTarget: "10", attr: "focus" },
  { key: "habit_consistency_pct", label: "Habit Consistency (%)", unit: "%", defaultTarget: "85", attr: "discipline" },
  { key: "habit_active_days", label: "Active Habit Days", unit: "days", defaultTarget: "21", attr: "discipline" },
  { key: "habit_streak", label: "Longest Habit Streak (days)", unit: "days", defaultTarget: "14", attr: "discipline" },
  { key: "book_pages", label: "Pages Read Across Books", unit: "pages", defaultTarget: "100", attr: "wisdom" },
  { key: "books_completed", label: "Books Completed", unit: "books", defaultTarget: "1", attr: "wisdom" },
  { key: "finance_days", label: "Days with Logged Expenses", unit: "days", defaultTarget: "6", attr: "confidence" },
  { key: "budgets_within_limit", label: "Budgets Within Limit (%)", unit: "%", defaultTarget: "100", attr: "discipline" },
  { key: "savings_amount", label: "Total Savings Goals Balance (₹)", unit: "INR", defaultTarget: "25000", attr: "confidence" },
] as const;

function getWeekRangeLabel(): string {
  const now = new Date();
  const day = now.getDay();
  const diffToMon = (day === 0 ? -6 : 1) - day;
  const mon = new Date(now);
  mon.setDate(now.getDate() + diffToMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${fmt(mon)} – ${fmt(sun)}`;
}

export default function QuestsPanel({
  accessToken,
  onHydrationSync,
}: QuestsPanelProps) {
  const confirm = useConfirm();
  const [data, setData] = useState<QuestsData | null>(() =>
    getCachedData<QuestsData>(accessToken, "quests")
  );
  const [timeline, setTimeline] = useState<TimelineTab>("weekly");
  const [modalOpen, setModalOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [cadence, setCadence] = useState<TimelineTab>("weekly");
  const [metricKey, setMetricKey] = useState<string>("fitness_sessions");
  const [targetValue, setTargetValue] = useState("4");
  const [difficultyRank, setDifficultyRank] = useState<"C" | "B" | "A" | "S">("B");
  const [attributeKey, setAttributeKey] = useState("strength");
  const [xpReward, setXpReward] = useState("120");

  useEffect(() => {
    fetchQuests(accessToken).then((res) => {
      setData(res);
      onHydrationSync(res.hydration);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const weekRangeLabel = useMemo(() => getWeekRangeLabel(), []);
  const monthLabel = useMemo(
    () => new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    []
  );

  if (!data) {
    return (
      <div className="arise-glass rounded-2xl p-6 text-sm text-slate-500">
        Loading Quests...
      </div>
    );
  }

  const { season } = data.hydration.profile;
  const weeklyQuests = data.quests.filter(
    (q) => q.cadence === "weekly" || q.cadence === "daily"
  );
  const monthlyQuests = data.quests.filter((q) => q.cadence === "monthly");
  const seasonalQuests = data.seasonal_tasks ?? [];

  const activeRegularQuests = timeline === "weekly" ? weeklyQuests : monthlyQuests;

  function openNewQuestModal() {
    setCadence(timeline);
    setXpReward(timeline === "weekly" ? "120" : timeline === "monthly" ? "220" : "160");
    setDifficultyRank(timeline === "weekly" ? "B" : timeline === "monthly" ? "A" : "S");
    setModalOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-sky-600 dark:text-cyan-400">
            {season.season_label}
          </p>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Quests &amp; Challenges
          </h2>
        </div>

        <button
          type="button"
          onClick={openNewQuestModal}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
        >
          <Plus className="h-3.5 w-3.5" />
          New Quest
        </button>
      </div>

      {/* 3 Timeline Tabs: Weekly | Monthly | Seasonal */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-sky-400/20 bg-white/80 p-1 dark:bg-[#0b1120]/85 sm:inline-flex">
        {(
          [
            { id: "weekly", label: `Weekly (${weeklyQuests.length})` },
            { id: "monthly", label: `Monthly (${monthlyQuests.length})` },
            { id: "seasonal", label: `Seasonal (${seasonalQuests.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTimeline(t.id)}
            className={`cursor-pointer rounded-lg px-3 py-1.5 text-center text-xs font-medium transition ${
              timeline === t.id
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-sky-500/10 dark:text-slate-300"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {timeline !== "seasonal" ? (
        <section className="arise-glass rounded-2xl p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Compass className="h-4 w-4 text-sky-500" />
                {timeline === "weekly" ? "Weekly Quests" : "Monthly Quests"}
              </h3>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Calendar className="h-3 w-3" />
                {timeline === "weekly"
                  ? `${weekRangeLabel} · Auto-completed from logged progress`
                  : `${monthLabel} · Auto-completed from logged progress`}
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {activeRegularQuests.filter((q) => q.completed).length} /{" "}
              {activeRegularQuests.length} completed
            </span>
          </div>

          <div className="space-y-2.5">
            {activeRegularQuests.map((q) => {
              const target = Math.max(1, q.target_value || 1);
              const cur = Math.min(target, Math.max(0, q.current_value || 0));
              const pct = q.completed ? 100 : Math.min(100, Math.round((cur / target) * 100));
              return (
                <div
                  key={q.id}
                  className="space-y-2 rounded-xl border border-sky-400/20 bg-white/60 px-3.5 py-3 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {q.completed ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                      ) : (
                        <Lock className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <p
                          className={`truncate text-xs font-semibold sm:text-sm ${
                            q.completed
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-slate-900 dark:text-white"
                          }`}
                        >
                          {q.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {timeline === "weekly" ? "Weekly" : "Monthly"} · Rank{" "}
                          {q.difficulty_rank} · +{q.attribute_key} · Auto-tracked
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-violet-600 dark:text-violet-400">
                        +{q.xp_reward} XP
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Delete quest?",
                            message: `Delete "${q.title}"? Earned XP from this quest will be reverted if completed.`,
                            confirmLabel: "Delete",
                          });
                          if (!ok) return;
                          const next = await deleteQuest(accessToken, q.id);
                          setData(next);
                          onHydrationSync(next.hydration);
                        }}
                        className="cursor-pointer rounded p-1 text-slate-400 hover:text-rose-500"
                        title="Delete quest"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1 pl-8">
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      <span>
                        {cur.toLocaleString("en-IN")} / {target.toLocaleString("en-IN")} {q.unit}
                      </span>
                      <span>{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          q.completed
                            ? "bg-emerald-500"
                            : "bg-gradient-to-r from-sky-500 to-indigo-500"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {activeRegularQuests.length === 0 && (
              <p className="py-4 text-center text-xs text-slate-500">
                No {timeline} quests yet. Click + New Quest to add one.
              </p>
            )}
          </div>
        </section>
      ) : (
        <section className="arise-glass rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                <Trophy className="h-4 w-4 text-amber-500" />
                Seasonal Quests ({season.tasks_completed}/{season.tasks_total})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {season.season_label} · {season.days_remaining}d remaining · Auto-completed from your real activities
              </p>
            </div>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              {season.completion_pct}%
            </span>
          </div>

          <div className="mt-3 space-y-2.5">
            {seasonalQuests.map((task) => {
              const target = Math.max(1, task.target_value || 1);
              const cur = Math.min(target, Math.max(0, task.current_value || 0));
              const pct = task.completed ? 100 : Math.min(100, Math.round((cur / target) * 100));
              return (
                <div
                  key={task.id}
                  className="space-y-2 rounded-xl border border-sky-400/20 bg-white/60 px-3.5 py-3 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {task.completed ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                      ) : (
                        <Lock className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <p
                          className={`truncate text-xs font-semibold sm:text-sm ${
                            task.completed
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-slate-900 dark:text-white"
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {task.category} · +{task.attribute_key} · Auto-tracked
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-violet-600 dark:text-violet-400">
                        +{task.xp_reward} XP
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Delete seasonal quest?",
                            message: `Delete "${task.title}"? Earned XP will be reverted if completed.`,
                            confirmLabel: "Delete",
                          });
                          if (!ok) return;
                          const next = await deleteSeasonalQuest(accessToken, task.id);
                          setData(next);
                          onHydrationSync(next.hydration);
                        }}
                        className="cursor-pointer rounded p-1 text-slate-400 hover:text-rose-500"
                        title="Delete seasonal quest"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1 pl-8">
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      <span>
                        {cur.toLocaleString("en-IN")} / {target.toLocaleString("en-IN")} {task.unit}
                      </span>
                      <span>{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          task.completed
                            ? "bg-emerald-500"
                            : "bg-gradient-to-r from-violet-500 to-cyan-400"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!title.trim()) return;
              const selectedMetric =
                METRIC_OPTIONS.find((m) => m.key === metricKey) ?? METRIC_OPTIONS[0];
              const next = await createQuest(accessToken, {
                title: title.trim(),
                cadence,
                metric_key: selectedMetric.key,
                target_value: Math.max(1, Number(targetValue) || 1),
                unit: selectedMetric.unit,
                difficulty_rank: difficultyRank,
                xp_reward: Math.min(500, Math.max(10, Number(xpReward) || 120)),
                attribute_key: attributeKey,
              });
              setData(next);
              onHydrationSync(next.hydration);
              setTimeline(cadence);
              setTitle("");
              setModalOpen(false);
            }}
            className="w-full max-w-md space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120]"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                Add Auto-Tracked Quest
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              type="text"
              required
              placeholder="Quest title (e.g. Complete 6 workouts this week)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-500">Tracked Metric</span>
                <select
                  value={metricKey}
                  onChange={(e) => {
                    const m = METRIC_OPTIONS.find((x) => x.key === e.target.value);
                    setMetricKey(e.target.value);
                    if (m) {
                      setTargetValue(m.defaultTarget);
                      setAttributeKey(m.attr);
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                >
                  {METRIC_OPTIONS.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-500">
                  Target ({METRIC_OPTIONS.find((m) => m.key === metricKey)?.unit ?? "count"})
                </span>
                <input
                  type="number"
                  min={1}
                  max={500000}
                  value={targetValue}
                  onChange={(e) => setTargetValue(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                />
              </label>

              <select
                value={cadence}
                onChange={(e) => {
                  const v = e.target.value as TimelineTab;
                  setCadence(v);
                  setXpReward(v === "weekly" ? "120" : v === "monthly" ? "220" : "160");
                }}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                <option value="weekly">Weekly Quest</option>
                <option value="monthly">Monthly Quest</option>
                <option value="seasonal">Seasonal Quest</option>
              </select>

              <select
                value={difficultyRank}
                onChange={(e) =>
                  setDifficultyRank(e.target.value as "C" | "B" | "A" | "S")
                }
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                <option value="C">Rank C</option>
                <option value="B">Rank B</option>
                <option value="A">Rank A</option>
                <option value="S">Rank S</option>
              </select>

              <select
                value={attributeKey}
                onChange={(e) => setAttributeKey(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                <option value="discipline">Discipline</option>
                <option value="strength">Strength</option>
                <option value="focus">Focus</option>
                <option value="wisdom">Wisdom</option>
                <option value="confidence">Confidence</option>
              </select>

              <input
                type="number"
                min={10}
                max={500}
                placeholder="XP Reward"
                value={xpReward}
                onChange={(e) => setXpReward(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer rounded-xl border border-slate-200 px-3.5 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Create Quest
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
