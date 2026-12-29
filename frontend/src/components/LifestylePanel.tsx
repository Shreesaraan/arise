"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Circle,
  Edit3,
  Plus,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import {
  Attributes,
  AuthHydration,
  LifestyleHabit,
  LifestyleSummary,
  deleteLifestyleHabit,
  fetchLifestyle,
  saveLifestyleHabit,
  skipLifestyleHabit,
  toggleLifestyleHabit,
} from "@/lib/api";
import { getCachedData } from "@/lib/cache";
import { useConfirm } from "./ConfirmDialog";

interface LifestylePanelProps {
  accessToken: string;
  onHydrationSync: (hydration: AuthHydration) => void;
}

const STREAK_MILESTONES = [
  { days: 1, label: "1D" },
  { days: 7, label: "1W" },
  { days: 14, label: "2W" },
  { days: 21, label: "3W" },
  { days: 30, label: "1M" },
  { days: 60, label: "2M" },
  { days: 90, label: "3M" },
  { days: 180, label: "6M" },
  { days: 365, label: "1Y" },
];

function getHeatmapTier(ratio: number): string {
  if (ratio <= 0)
    return "bg-slate-200 dark:bg-slate-800/80 border-slate-300/60 dark:border-white/[0.06]";
  if (ratio <= 0.3)
    return "bg-sky-200 dark:bg-sky-950 border-sky-300 dark:border-sky-900";
  if (ratio <= 0.55)
    return "bg-sky-300 dark:bg-sky-800 border-sky-400/60 dark:border-sky-700";
  if (ratio <= 0.8)
    return "bg-sky-500 dark:bg-sky-600 border-sky-600 dark:border-sky-500";
  return "bg-gradient-to-br from-sky-500 to-indigo-500 border-sky-400";
}

export default function LifestylePanel({
  accessToken,
  onHydrationSync,
}: LifestylePanelProps) {
  const confirm = useConfirm();
  const [data, setData] = useState<LifestyleSummary | null>(() =>
    getCachedData<LifestyleSummary>(accessToken, "lifestyle")
  );
  const [loading, setLoading] = useState(() => !getCachedData<LifestyleSummary>(accessToken, "lifestyle"));
  const [cadence, setCadence] = useState<"daily" | "weekly" | "monthly">("daily");
  const [tab, setTab] = useState<"todo" | "done" | "skipped">("todo");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LifestyleHabit | null>(null);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Discipline");
  const [difficulty, setDifficulty] = useState<LifestyleHabit["difficulty"]>("Medium");
  const [modalCadence, setModalCadence] = useState<"daily" | "weekly" | "monthly">("daily");
  const [attributeKey, setAttributeKey] = useState<keyof Attributes>("discipline");
  const [timeOfDay, setTimeOfDay] = useState<LifestyleHabit["time_of_day"]>("Morning");
  const [targetValue, setTargetValue] = useState(1);
  const [unit, setUnit] = useState("session");

  async function load() {
    if (!data) setLoading(true);
    try {
      const res = await fetchLifestyle(accessToken);
      setData(res);
      onHydrationSync(res.hydration);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  function openCreate() {
    setEditing(null);
    setTitle("");
    setCategory("Discipline");
    setDifficulty("Medium");
    setModalCadence(cadence);
    setAttributeKey("discipline");
    setTimeOfDay("Morning");
    setTargetValue(1);
    setUnit("session");
    setModalOpen(true);
  }

  function openEdit(h: LifestyleHabit) {
    setEditing(h);
    setTitle(h.title);
    setCategory(h.category);
    setDifficulty(h.difficulty);
    setModalCadence(h.cadence);
    setAttributeKey(h.attribute_key);
    setTimeOfDay(h.time_of_day);
    setTargetValue(h.target_value);
    setUnit(h.unit);
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const freqMap = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
    const next = await saveLifestyleHabit(
      accessToken,
      {
        title: title.trim(),
        category,
        difficulty,
        cadence: modalCadence,
        frequency: freqMap[modalCadence],
        target_value: targetValue,
        unit: unit.trim() || "session",
        time_of_day: timeOfDay,
        attribute_key: attributeKey,
      },
      editing?.id
    );
    setData(next);
    onHydrationSync(next.hydration);
    setCadence(modalCadence);
    setModalOpen(false);
  }

  async function handleToggle(id: string) {
    const prev = data;
    if (prev) {
      setData({
        ...prev,
        habits: prev.habits.map((h) =>
          h.id === id
            ? {
                ...h,
                status: h.status === "done" ? "todo" : "done",
                streak_days: h.status === "done" ? Math.max(0, h.streak_days - 1) : h.streak_days + 1,
              }
            : h
        ),
      });
    }
    setBusyId(id);
    try {
      const next = await toggleLifestyleHabit(accessToken, id);
      setData(next);
      onHydrationSync(next.hydration);
    } catch {
      if (prev) setData(prev);
    } finally {
      setBusyId(null);
    }
  }

  async function handleSkip(id: string) {
    const prev = data;
    if (prev) {
      setData({
        ...prev,
        habits: prev.habits.map((h) =>
          h.id === id
            ? { ...h, status: h.status === "skipped" ? "todo" : "skipped" }
            : h
        ),
      });
    }
    setBusyId(id);
    try {
      const next = await skipLifestyleHabit(accessToken, id);
      setData(next);
      onHydrationSync(next.hydration);
    } catch {
      if (prev) setData(prev);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    const ok = await confirm({
      title: "Delete habit?",
      message: "This habit and its protocol entry will be permanently removed.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setBusyId(id);
    try {
      const next = await deleteLifestyleHabit(accessToken, id);
      setData(next);
      onHydrationSync(next.hydration);
    } finally {
      setBusyId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-sm text-slate-500 dark:border-slate-800/80 dark:bg-[#0b1120]">
        Loading Lifestyle &amp; Habits...
      </div>
    );
  }

  if (!data) return null;

  const streakDays = data.hydration.profile.streak_days;
  const scoped = data.habits.filter((h) => h.cadence === cadence);
  const todoList = scoped.filter((h) => h.status === "todo");
  const doneList = scoped.filter((h) => h.status === "done");
  const skippedList = scoped.filter((h) => h.status === "skipped");
  const visible = tab === "todo" ? todoList : tab === "done" ? doneList : skippedList;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Lifestyle &amp; Consistency
          </p>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            {streakDays}-Day Streak
          </h2>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
        >
          <Plus className="h-3.5 w-3.5" />
          New Habit
        </button>
      </div>

      {/* Ultra-Compact LeetCode-style 28-Day Streak Heatmap */}
      <section className="arise-glass w-fit max-w-full rounded-xl px-3 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            28-Day Streak Heatmap
          </h3>
          <span className="font-mono text-[11px] font-semibold text-sky-600 dark:text-cyan-400">
            {data.avg_consistency_pct}% consistency
          </span>
        </div>
        <div className="grid grid-cols-14 gap-1 w-fit">
          {data.heatmap_28d.map((cell) => (
            <div
              key={cell.date}
              title={`${cell.date}: ${cell.completed}/${cell.total}`}
              className={`h-3 w-3 sm:h-3.5 sm:w-3.5 rounded-[3px] border ${getHeatmapTier(cell.ratio)}`}
            />
          ))}
        </div>
      </section>

      {/* Daily | Weekly | Monthly Toggle + Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#0b1120]">
          {(["daily", "weekly", "monthly"] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCadence(c)}
              className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition ${
                cadence === c
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#0b1120]">
          {(
            [
              { id: "todo", label: `To-Do (${todoList.length})` },
              { id: "done", label: `Done (${doneList.length})` },
              { id: "skipped", label: `Skipped (${skippedList.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === t.id
                  ? "bg-sky-600 text-white"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Habit List */}
      <div className="space-y-2.5">
        {visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0b1120]/60">
            No {cadence} habits in this view.
          </div>
        ) : (
          visible.map((h) => (
            <div
              key={h.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120]"
            >
              <button
                type="button"
                disabled={busyId === h.id}
                onClick={() => handleToggle(h.id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
              >
                {h.status === "done" ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                ) : (
                  <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                )}
                <div className="min-w-0">
                  <p
                    className={`truncate text-sm font-medium ${
                      h.status === "done"
                        ? "line-through text-slate-400"
                        : "text-slate-900 dark:text-white"
                    }`}
                  >
                    {h.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {h.difficulty} · {h.attribute_key} · {h.time_of_day} · +{h.xp_reward} XP
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyId === h.id}
                  onClick={() => handleSkip(h.id)}
                  title="Skip today"
                  className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(h)}
                  title="Edit habit"
                  className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-500 dark:hover:bg-slate-800"
                >
                  <Edit3 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={busyId === h.id}
                  onClick={() => handleDelete(h.id)}
                  title="Delete habit"
                  className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120]"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editing ? "Edit Habit" : "New Habit (Unrestricted)"}
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer rounded p-1 text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Habit title"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
            />

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label>
                <span className="text-slate-500">Cadence</span>
                <select
                  value={modalCadence}
                  onChange={(e) =>
                    setModalCadence(e.target.value as "daily" | "weekly" | "monthly")
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </label>

              <label>
                <span className="text-slate-500">Difficulty (XP)</span>
                <select
                  value={difficulty}
                  onChange={(e) =>
                    setDifficulty(e.target.value as LifestyleHabit["difficulty"])
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
                >
                  <option value="Easy">Easy (15 XP)</option>
                  <option value="Medium">Medium (25 XP)</option>
                  <option value="Hard">Hard (35 XP)</option>
                  <option value="Boss">Boss (45 XP)</option>
                </select>
              </label>

              <label>
                <span className="text-slate-500">Attribute</span>
                <select
                  value={attributeKey}
                  onChange={(e) => setAttributeKey(e.target.value as keyof Attributes)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
                >
                  <option value="discipline">Discipline</option>
                  <option value="strength">Strength</option>
                  <option value="focus">Focus</option>
                  <option value="wisdom">Wisdom</option>
                  <option value="confidence">Confidence</option>
                </select>
              </label>

              <label>
                <span className="text-slate-500">Time of Day</span>
                <select
                  value={timeOfDay}
                  onChange={(e) =>
                    setTimeOfDay(e.target.value as LifestyleHabit["time_of_day"])
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
                >
                  <option value="Morning">Morning</option>
                  <option value="Afternoon">Afternoon</option>
                  <option value="Evening">Evening</option>
                  <option value="Anytime">Anytime</option>
                </select>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer rounded-xl border border-slate-200 px-3.5 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Save Habit
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
