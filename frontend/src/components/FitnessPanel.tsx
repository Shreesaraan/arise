"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Edit3,
  Flag,
  Layers,
  Link2,
  Maximize2,
  Medal,
  Plus,
  Target,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { AuthHydration } from "@/lib/api";
import { getCachedData, isCooldownFresh, markCooldown } from "@/lib/cache";
import {
  FitnessCategory,
  FitnessData,
  FitnessExercise,
  FitnessRoutineItem,
  FitnessSessionItem,
  StravaStatus,
  deleteFitnessGear,
  deleteFitnessGoal,
  deleteFitnessPB,
  deleteFitnessRace,
  deleteFitnessRoutine,
  deleteFitnessSession,
  fetchFitness,
  fetchStravaStatus,
  getStravaConnectUrl,
  saveFitnessGear,
  saveFitnessGoal,
  saveFitnessPB,
  saveFitnessRoutine,
  saveFitnessSession,
  syncStravaActivities,
} from "@/lib/modulesApi";
import { useConfirm } from "./ConfirmDialog";

interface FitnessPanelProps {
  accessToken: string;
  onHydrationSync: (h: AuthHydration) => void;
}

const SECTION_TABS: { id: FitnessCategory | "routines"; label: string }[] = [
  { id: "run", label: "Run" },
  { id: "workout", label: "Workout" },
  { id: "swim", label: "Swim" },
  { id: "cycle", label: "Cycle" },
  { id: "routines", label: "Routines" },
];

const MONTHS = [
  "All Months",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SPORT_MODAL_META: Record<
  FitnessCategory,
  {
    pbMetrics: string[];
    pbValueLabel: string;
    pbValuePlaceholder: string;
    goalMetrics: string[];
    goalValueLabel: string;
    goalValuePlaceholder: string;
    gearTypes: string[];
    gearNamePlaceholder: string;
    gearUnit: string;
    defaultGearMax: string;
  }
> = {
  run: {
    pbMetrics: ["5k", "10k", "21.1k", "42.2k", "1k Pace", "Longest Run"],
    pbValueLabel: "Best Time / Distance",
    pbValuePlaceholder: "00:22:30",
    goalMetrics: ["5k Target", "10k Target", "Half Marathon Target", "Weekly Distance", "Monthly Distance"],
    goalValueLabel: "Target Time / Distance",
    goalValuePlaceholder: "00:20:00 or 120 km",
    gearTypes: ["Daily Running Shoes", "Carbon Racing Shoes", "Trail Shoes", "GPS Watch"],
    gearNamePlaceholder: "e.g. Asics Novablast 4",
    gearUnit: "km",
    defaultGearMax: "600",
  },
  swim: {
    pbMetrics: ["400m", "750m", "1000m", "1500m", "2000m", "100m Pace"],
    pbValueLabel: "Best Swim Time / Pace",
    pbValuePlaceholder: "00:18:45",
    goalMetrics: ["400m Target", "1000m Target", "1500m Target", "Weekly Swim Distance", "Monthly Swim Distance"],
    goalValueLabel: "Target Time / Distance",
    goalValuePlaceholder: "00:17:30 or 12 km",
    gearTypes: ["Swim Goggles", "Wetsuit", "Training Fins", "Pull Buoy"],
    gearNamePlaceholder: "e.g. Speedo Vanquisher 2.0",
    gearUnit: "km",
    defaultGearMax: "200",
  },
  cycle: {
    pbMetrics: ["Longest Ride", "Top Speed", "Avg Speed (20km)", "50k Time", "100k Century"],
    pbValueLabel: "Best Speed / Distance / Time",
    pbValuePlaceholder: "105 km or 46.5 km/h",
    goalMetrics: ["Monthly Distance", "Longest Ride Goal", "Avg Speed Goal", "50k Target", "100k Target"],
    goalValueLabel: "Target Distance / Speed",
    goalValuePlaceholder: "300 km or 30 km/h",
    gearTypes: ["Road Bike", "Gravel / MTB Bike", "Bike Tires", "Drive Chain", "Helmet"],
    gearNamePlaceholder: "e.g. Triban RC 500",
    gearUnit: "km",
    defaultGearMax: "3000",
  },
  workout: {
    pbMetrics: ["Bench Press 1RM", "Squat 1RM", "Deadlift 1RM", "Overhead Press", "Peak Session Volume", "Max Pull-Ups"],
    pbValueLabel: "Best Weight / Volume / Reps",
    pbValuePlaceholder: "100 kg or 12,000 kg",
    goalMetrics: ["Bench Press Target", "Squat Target", "Deadlift Target", "Weekly Sessions", "Monthly Volume"],
    goalValueLabel: "Target Weight / Sessions",
    goalValuePlaceholder: "120 kg or 16 sessions",
    gearTypes: ["Lifting Belt", "Wrist Wraps", "Lifting Straps", "Gym Shoes", "Knee Sleeves"],
    gearNamePlaceholder: "e.g. 10mm Lever Belt",
    gearUnit: "sessions",
    defaultGearMax: "200",
  },
};

function parseDurationToMin(txt: string): number {
  const parts = txt.split(":").map((n) => Number(n) || 0);
  if (parts.length === 3)
    return Math.max(1, Math.round(parts[0] * 60 + parts[1] + parts[2] / 60));
  if (parts.length === 2) return Math.max(1, parts[0]);
  return Math.max(1, Number(txt) || 30);
}

function parseDistanceToKm(label: string): number {
  const lower = label.trim().toLowerCase();
  const num = parseFloat(lower) || 0;
  if (lower.endsWith("m") && !lower.endsWith("km")) return num / 1000;
  return num;
}

export default function FitnessPanel({
  accessToken,
  onHydrationSync,
}: FitnessPanelProps) {
  const confirm = useConfirm();
  const [data, setData] = useState<FitnessData | null>(() =>
    getCachedData<FitnessData>(accessToken, "fitness")
  );
  const [tab, setTab] = useState<FitnessCategory | "routines">("run");
  const [filterYear, setFilterYear] = useState("All Years");
  const [filterMonth, setFilterMonth] = useState("All Months");
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [showAllRaces, setShowAllRaces] = useState(false);

  // Log session modal
  const [logOpen, setLogOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<FitnessSessionItem | null>(
    null
  );
  const [logCategory, setLogCategory] = useState<FitnessCategory>("run");
  const [title, setTitle] = useState("");
  const [sessionDate, setSessionDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [durationText, setDurationText] = useState("00:35:00");
  const [subtype, setSubtype] = useState("Easy");
  const [customSubtype, setCustomSubtype] = useState("");
  const [environment, setEnvironment] = useState("Outdoor");
  const [swimStyle, setSwimStyle] = useState("Freestyle");
  const [distLabel, setDistLabel] = useState("5k");
  const [customDist, setCustomDist] = useState("");
  const [pace, setPace] = useState("00:05:15");
  const [gearChoice, setGearChoice] = useState("");
  const [customGear, setCustomGear] = useState("");
  const [cycleDistKm, setCycleDistKm] = useState("25");
  const [avgSpeed, setAvgSpeed] = useState("24");
  const [maxSpeed, setMaxSpeed] = useState("36");
  const [split, setSplit] = useState("Chest · Shoulders · Triceps");
  const [routineName, setRoutineName] = useState("");
  const [customRoutineName, setCustomRoutineName] = useState("");
  const [saveCustomPreset, setSaveCustomPreset] = useState(true);
  const [sessionExercises, setSessionExercises] = useState<FitnessExercise[]>([
    { name: "Bench Press", sets: 3, reps_list: "10,10,8", weights_list: "40,40,45" },
  ]);

  // Expand PB / Goal / Gear popup
  const [expandKind, setExpandKind] = useState<"pbs" | "goals" | "gears" | null>(null);
  const [metricChoice, setMetricChoice] = useState("");
  const [newMetricLabel, setNewMetricLabel] = useState("");
  const [newMetricVal, setNewMetricVal] = useState("");
  const [editingMetricId, setEditingMetricId] = useState<string | null>(null);

  // Gear add form
  const [gearTypeChoice, setGearTypeChoice] = useState("");
  const [newGearName, setNewGearName] = useState("");
  const [newGearUsage, setNewGearUsage] = useState("0");
  const [newGearMax, setNewGearMax] = useState("600");

  // Detailed Routine create/edit modal
  const [routineModalOpen, setRoutineModalOpen] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<FitnessRoutineItem | null>(
    null
  );
  const [rName, setRName] = useState("");
  const [rMuscles, setRMuscles] = useState("");
  const [rMinutes, setRMinutes] = useState("50");
  const [rExercises, setRExercises] = useState<FitnessExercise[]>([
    { name: "", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" },
  ]);

  // Strava connectivity
  const [strava, setStrava] = useState<StravaStatus | null>(() =>
    getCachedData<StravaStatus>(accessToken, "strava_status")
  );
  const [stravaMsg, setStravaMsg] = useState<string | null>(null);

  async function refresh() {
    const [res, stravaRes] = await Promise.all([
      fetchFitness(accessToken),
      fetchStravaStatus(accessToken).catch(() => null),
    ]);
    setData(res);
    onHydrationSync(res.hydration);
    if (stravaRes) {
      setStrava(stravaRes);
      if (stravaRes.connected && !isCooldownFresh(accessToken, "strava_sync", 120_000)) {
        markCooldown(accessToken, "strava_sync");
        try {
          const synced = await syncStravaActivities(accessToken);
          setStrava(synced);
          if ((synced.imported_count ?? 0) > 0) {
            const refreshed = await fetchFitness(accessToken);
            setData(refreshed);
            onHydrationSync(refreshed.hydration);
          }
        } catch {
          // Keep locally cached sessions if offline or Strava token expired
        }
      }
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const activeCategory: FitnessCategory = tab === "routines" ? "workout" : tab;

  const filteredSessions = useMemo(() => {
    if (!data) return [];
    return data.sessions.filter((s) => {
      if (s.category !== activeCategory) return false;
      const d = new Date(s.session_date);
      if (filterYear !== "All Years" && String(d.getFullYear()) !== filterYear)
        return false;
      if (filterMonth !== "All Months" && MONTHS[d.getMonth() + 1] !== filterMonth)
        return false;
      return true;
    });
  }, [data, activeCategory, filterYear, filterMonth]);

  if (!data) {
    return (
      <div className="arise-glass rounded-2xl p-6 text-sm text-slate-500">
        Loading Fitness Command...
      </div>
    );
  }

  const catPbs = data.pbs.filter((p) => p.category === activeCategory);
  const catGoals = data.goals.filter((g) => g.category === activeCategory);
  const catGears = data.gears.filter((g) => g.category === activeCategory);
  const catRaces = data.races.filter((r) => r.category === activeCategory);

  const visibleSessions = showAllSessions
    ? filteredSessions
    : filteredSessions.slice(0, 6);
  const visibleRaces = showAllRaces ? catRaces : catRaces.slice(0, 6);

  function openLogModal(cat: FitnessCategory, existing?: FitnessSessionItem) {
    setLogCategory(cat);
    const defaultGears = data?.gears.filter((g) => g.category === cat) ?? [];
    if (existing) {
      setEditingSession(existing);
      setTitle(existing.title);
      setSessionDate(existing.session_date);
      setDurationText(existing.duration_text);
      const standardTypes = ["Easy", "Tempo", "Intervals", "Long", "Recovery", "Race"];
      if (existing.subtype && !standardTypes.includes(existing.subtype)) {
        setSubtype("Others");
        setCustomSubtype(existing.subtype);
      } else {
        setSubtype(existing.subtype ?? "Easy");
        setCustomSubtype("");
      }
      setEnvironment(
        existing.environment ??
          (cat === "swim" ? "Pool" : cat === "cycle" ? "Outdoor" : "Outdoor")
      );
      setSwimStyle(existing.swim_style ?? "Freestyle");
      setDistLabel(existing.distance_label ?? (cat === "swim" ? "1000m" : "5k"));
      setPace(existing.pace ?? (cat === "swim" ? "00:02:10" : "00:05:15"));
      setGearChoice(existing.gear_name ?? "");
      setCustomGear("");
      setCycleDistKm(String(existing.distance_km || 25));
      setAvgSpeed(String(existing.avg_speed_kmh ?? 24));
      setMaxSpeed(String(existing.max_speed_kmh ?? 36));
      setSplit(existing.split ?? "Chest · Shoulders · Triceps");
      setRoutineName(existing.routine_name ?? "");
      setCustomRoutineName("");
      setSaveCustomPreset(true);
      setSessionExercises(
        existing.exercises.length > 0
          ? existing.exercises
          : [{ name: "Strength Exercise", sets: 3, reps_list: "10,10,8", weights_list: "40,40,45" }]
      );
    } else {
      setEditingSession(null);
      setTitle("");
      setSessionDate(new Date().toISOString().slice(0, 10));
      setDurationText(cat === "workout" ? "00:50:00" : cat === "swim" ? "00:30:00" : "00:35:00");
      setSubtype("Easy");
      setCustomSubtype("");
      setEnvironment(cat === "swim" ? "Pool" : "Outdoor");
      setSwimStyle("Freestyle");
      setDistLabel(cat === "swim" ? "1000m" : "5k");
      setCustomDist("");
      setPace(cat === "swim" ? "00:02:10" : "00:05:15");
      setGearChoice(defaultGears[0]?.name ?? "");
      setCustomGear("");
      setCycleDistKm("25");
      setAvgSpeed("24");
      setMaxSpeed("36");
      setSplit("Chest · Shoulders · Triceps");
      setRoutineName("");
      setCustomRoutineName("");
      setSaveCustomPreset(true);
      setSessionExercises([
        { name: "Bench Press", sets: 3, reps_list: "10,10,8", weights_list: "40,40,45" },
      ]);
    }
    setLogOpen(true);
  }

  function handleSelectRoutine(rName: string) {
    setRoutineName(rName);
    if (rName === "__custom__") {
      setCustomRoutineName("");
      setTitle("Custom Workout");
      setSplit("Custom Split");
      setSessionExercises([
        { name: "", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" },
      ]);
      return;
    }
    const found = data?.routines.find((r) => r.name === rName);
    if (found) {
      setTitle(found.name);
      setSplit(found.split);
      if (found.exercises.length > 0) {
        setSessionExercises(found.exercises.map((e) => ({ ...e })));
      }
    }
  }

  function openRoutineEditor(existing?: FitnessRoutineItem) {
    if (existing) {
      setEditingRoutine(existing);
      setRName(existing.name);
      setRMuscles(existing.split);
      setRMinutes(String(existing.target_minutes));
      setRExercises(
        existing.exercises.length > 0
          ? existing.exercises.map((e) => ({ ...e }))
          : [{ name: "", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" }]
      );
    } else {
      setEditingRoutine(null);
      setRName("");
      setRMuscles("");
      setRMinutes("50");
      setRExercises([
        { name: "", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" },
      ]);
    }
    setRoutineModalOpen(true);
  }

  async function handleSubmitSession(e: React.FormEvent) {
    e.preventDefault();
    const resolvedDistLabel =
      distLabel === "others" ? customDist.trim() || "Custom" : distLabel;
    const distKm =
      logCategory === "cycle"
        ? parseFloat(cycleDistKm) || 0
        : logCategory === "run" || logCategory === "swim"
        ? parseDistanceToKm(resolvedDistLabel)
        : 0;

    const resolvedSubtype =
      subtype === "Others" ? customSubtype.trim() || "Others" : subtype;
    const resolvedGear =
      gearChoice === "others"
        ? customGear.trim() || null
        : gearChoice.trim() || null;

    const cleanedExercises = sessionExercises.filter((x) => x.name.trim());
    const effectiveExercises =
      cleanedExercises.length > 0
        ? cleanedExercises
        : [{ name: "Strength Exercise", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" }];

    let resolvedRoutineName: string | null = null;
    if (logCategory === "workout") {
      if (routineName === "__custom__") {
        const cName = customRoutineName.trim() || title.trim() || "Custom Routine";
        resolvedRoutineName = cName;
        if (saveCustomPreset) {
          await saveFitnessRoutine(accessToken, {
            name: cName,
            split: split.trim() || "Custom",
            target_minutes: parseDurationToMin(durationText),
            exercises: effectiveExercises,
          });
        }
      } else {
        resolvedRoutineName = routineName || null;
      }
    }

    const next = await saveFitnessSession(
      accessToken,
      {
        category: logCategory,
        title: title.trim() || `${logCategory.toUpperCase()} Session`,
        session_date: sessionDate,
        duration_text: durationText,
        duration_min: parseDurationToMin(durationText),
        subtype: logCategory !== "workout" ? resolvedSubtype : null,
        environment:
          logCategory === "run" || logCategory === "swim" || logCategory === "cycle"
            ? environment
            : null,
        swim_style: logCategory === "swim" ? swimStyle : null,
        distance_label:
          logCategory === "run" || logCategory === "swim"
            ? resolvedDistLabel
            : null,
        distance_km: distKm,
        pace: logCategory === "run" || logCategory === "swim" ? pace : null,
        avg_speed_kmh:
          logCategory === "cycle" ? parseFloat(avgSpeed) || 0 : null,
        max_speed_kmh:
          logCategory === "cycle" ? parseFloat(maxSpeed) || 0 : null,
        split: logCategory === "workout" ? split : null,
        routine_name: resolvedRoutineName,
        gear_name: resolvedGear,
        exercises: logCategory === "workout" ? effectiveExercises : [],
      },
      editingSession?.id
    );
    setData(next);
    onHydrationSync(next.hydration);
    setLogOpen(false);
  }

  function openExpandModal(kind: "pbs" | "goals" | "gears") {
    const meta = SPORT_MODAL_META[activeCategory];
    setEditingMetricId(null);
    setNewMetricVal("");
    if (kind === "gears") {
      setGearTypeChoice(meta.gearTypes[0] ?? "__custom__");
      setNewGearName(meta.gearTypes[0] ?? "");
      setNewGearUsage("0");
      setNewGearMax(meta.defaultGearMax);
    } else if (kind === "pbs") {
      setMetricChoice(meta.pbMetrics[0] ?? "__custom__");
      setNewMetricLabel(meta.pbMetrics[0] ?? "");
    } else {
      setMetricChoice(meta.goalMetrics[0] ?? "__custom__");
      setNewMetricLabel(meta.goalMetrics[0] ?? "");
    }
    setExpandKind(kind);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Athletics &amp; Physical Mastery
          </p>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Fitness
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {strava !== null && !strava.connected && (
            <button
              type="button"
              onClick={async () => {
                setStravaMsg(null);
                try {
                  const res = await getStravaConnectUrl(accessToken);
                  if (res.authorize_url) {
                    window.location.href = res.authorize_url;
                  }
                } catch (err) {
                  setStravaMsg(
                    err instanceof Error
                      ? err.message
                      : "Unable to open Strava login page."
                  );
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-orange-500/35 bg-orange-500/10 px-3 py-2 text-xs font-medium text-orange-600 transition hover:bg-orange-500/20 dark:text-orange-300"
              title="Connect with Strava to auto-sync runs, swims & rides"
            >
              <Link2 className="h-3.5 w-3.5" />
              Connect Strava
            </button>
          )}

          <button
            type="button"
            onClick={() => openLogModal(activeCategory)}
            aria-label={`Add ${activeCategory}`}
            title={`Log ${activeCategory}`}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm hover:bg-sky-500"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {stravaMsg && (
        <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 px-3.5 py-2 text-xs text-orange-700 dark:text-orange-300">
          {stravaMsg}
        </div>
      )}

      {/* Category Tabs + Month/Year Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid w-full grid-cols-5 gap-1 rounded-xl border border-sky-400/20 bg-white/80 p-1 dark:bg-[#0b1120]/85 sm:inline-flex sm:w-auto">
          {SECTION_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setShowAllSessions(false);
                setShowAllRaces(false);
              }}
              className={`cursor-pointer rounded-lg px-2 py-1.5 text-center text-[11px] font-medium transition sm:px-3.5 sm:text-xs ${
                tab === t.id
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab !== "routines" && (
          <div className="flex items-center gap-2 text-xs">
            <select
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 dark:border-slate-800 dark:bg-[#0b1120]"
            >
              {["All Years", "2025", "2026", "2027"].map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 dark:border-slate-800 dark:bg-[#0b1120]"
            >
              {MONTHS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* ROUTINES TAB (6 Pre-built Editable Routines: Push, Pull, Legs, Upper, Lower, Full Body) */}
      {tab === "routines" ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              6 pre-built splits &amp; custom routines. Click Edit to customize muscles, exercises, sets &amp; reps.
            </p>
            <button
              type="button"
              onClick={() => openRoutineEditor()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> New Routine
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {data.routines.map((r) => (
              <div
                key={r.id}
                className="arise-glass space-y-2.5 rounded-2xl p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 shrink-0 text-sky-500" />
                      <h4 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {r.name}
                      </h4>
                    </div>
                    <p className="mt-0.5 text-xs text-sky-700 dark:text-cyan-300">
                      Muscles: {r.split}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openRoutineEditor(r)}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:text-sky-500"
                      title="Edit routine"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirm({
                          title: "Delete workout routine?",
                          message: `Delete "${r.name}" preset routine?`,
                          confirmLabel: "Delete",
                        });
                        if (!ok) return;
                        const next = await deleteFitnessRoutine(accessToken, r.id);
                        setData(next);
                      }}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:text-rose-500"
                      title="Delete routine"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1 border-t border-slate-200/70 pt-2 dark:border-slate-800/80">
                  {r.exercises.map((ex, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                        {ex.name}
                      </span>
                      <span className="shrink-0 font-mono text-slate-500 dark:text-slate-400">
                        {ex.sets} sets · {ex.reps_list} reps
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Top Metric Grid: Personal Bests (2-column grid for Run/Workout/Swim/Cycle) & Goals */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="arise-glass rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  <Medal className="h-4 w-4 text-amber-500" />
                  Personal Bests
                </h3>
                <button
                  type="button"
                  onClick={() => openExpandModal("pbs")}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs text-sky-600 dark:text-cyan-400"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  Expand ({catPbs.length})
                </button>
              </div>
              <div className="space-y-2">
                {catPbs.slice(0, 4).map((pb) => (
                  <div key={pb.id} className="grid grid-cols-2 gap-1.5">
                    <div className="min-w-0 truncate rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2 text-xs font-medium text-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
                      {pb.metric_label}
                    </div>
                    <div className="min-w-0 truncate rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2 font-mono text-sm font-semibold text-slate-900 dark:bg-slate-900/50 dark:text-white">
                      {pb.value}
                    </div>
                  </div>
                ))}
                {catPbs.length === 0 && (
                  <p className="text-xs text-slate-500">
                    Log a {activeCategory} session to record Personal Bests.
                  </p>
                )}
              </div>
            </section>

            <section className="arise-glass rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  <Target className="h-4 w-4 text-sky-500" />
                  Category Goals
                </h3>
                <button
                  type="button"
                  onClick={() => openExpandModal("goals")}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs text-sky-600 dark:text-cyan-400"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  Manage ({catGoals.length})
                </button>
              </div>
              <div className="space-y-2">
                {catGoals.slice(0, 4).map((g) => (
                  <div key={g.id} className="grid grid-cols-2 gap-1.5">
                    <div className="min-w-0 truncate rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2 text-xs font-medium text-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
                      {g.metric_label}
                    </div>
                    <div className="min-w-0 truncate rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2 font-mono text-sm font-semibold text-slate-900 dark:bg-slate-900/50 dark:text-white">
                      {g.target_value}
                    </div>
                  </div>
                ))}
                {catGoals.length === 0 && (
                  <p className="text-xs text-slate-500">
                    No goals added yet.
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* Gears & Auto-Populated Completed Races (6 max + View More) */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="arise-glass rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  <Wrench className="h-4 w-4 text-indigo-400" />
                  Gear &amp; Mileage
                </h3>
                <button
                  type="button"
                  onClick={() => openExpandModal("gears")}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs text-sky-600 dark:text-cyan-400"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  Manage ({catGears.length})
                </button>
              </div>
              <div className="space-y-2">
                {catGears.slice(0, 4).map((g) => (
                  <div key={g.id} className="grid grid-cols-2 gap-1.5">
                    <div className="min-w-0 truncate rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2 text-xs font-medium text-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
                      {g.name}
                    </div>
                    <div className="min-w-0 truncate rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2 font-mono text-sm font-semibold text-slate-900 dark:bg-slate-900/50 dark:text-white">
                      {g.usage}/{g.max_usage} {g.unit}
                    </div>
                  </div>
                ))}
                {catGears.length === 0 && (
                  <p className="text-xs text-slate-500">
                    No gear added yet.
                  </p>
                )}
              </div>
            </section>

            {activeCategory !== "workout" && (
              <section className="arise-glass rounded-2xl p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    <Flag className="h-4 w-4 text-emerald-500" />
                    Completed Races ({catRaces.length})
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500">
                    Showing {visibleRaces.length} of {catRaces.length}
                  </span>
                </div>

                <div className="space-y-2">
                  {visibleRaces.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/20 bg-white/60 px-3 py-2.5 dark:bg-slate-900/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {r.race_name}{" "}
                          <span className="font-normal text-slate-500">
                            · {r.race_date}
                          </span>
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {r.timing || "Completed"} · {r.distance}
                          {r.pace ? ` · Pace ${r.pace}` : ""}
                          {r.location ? ` · ${r.location}` : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Delete completed race?",
                            message: `Remove "${r.race_name}" from your race log?`,
                            confirmLabel: "Delete",
                          });
                          if (!ok) return;
                          setData(await deleteFitnessRace(accessToken, r.id));
                        }}
                        className="shrink-0 cursor-pointer text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {catRaces.length === 0 && (
                    <p className="text-xs text-slate-500">
                      Log a {activeCategory} session with type &ldquo;Race&rdquo;
                      to auto-record completed races here.
                    </p>
                  )}
                </div>

                {catRaces.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllRaces((v) => !v)}
                    className="mt-2.5 inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300"
                  >
                    {showAllRaces ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" /> Show Less
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" /> View More (
                        {catRaces.length - 6} more)
                      </>
                    )}
                  </button>
                )}
              </section>
            )}
          </div>

          {/* Logged Sessions (6 max visible + View More) */}
          <section className="arise-glass rounded-2xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Logged Sessions ({filteredSessions.length})
              </h3>
              <span className="font-mono text-[11px] text-slate-500">
                Showing {visibleSessions.length} of {filteredSessions.length}
              </span>
            </div>

            <div className="space-y-2">
              {visibleSessions.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/20 bg-white/60 px-3.5 py-2.5 dark:bg-slate-900/50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                      {s.title}{" "}
                      <span className="font-normal text-slate-500">
                        · {s.session_date}
                      </span>
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {s.duration_text}
                      {s.subtype ? ` · ${s.subtype}` : ""}
                      {s.distance_label
                        ? ` · ${s.distance_label}`
                        : s.distance_km > 0
                        ? ` · ${s.distance_km} km`
                        : ""}
                      {s.pace ? ` · Pace ${s.pace}` : ""}
                      {s.gear_name ? ` · ${s.gear_name}` : ""}
                      {s.total_volume_kg > 0
                        ? ` · Volume ${s.total_volume_kg.toLocaleString()} kg`
                        : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openLogModal(s.category, s)}
                      className="cursor-pointer rounded p-1.5 text-slate-400 hover:text-sky-500"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirm({
                          title: "Delete fitness session?",
                          message: `Delete "${s.title}" (${s.session_date}) and revert its XP?`,
                          confirmLabel: "Delete",
                        });
                        if (!ok) return;
                        const next = await deleteFitnessSession(accessToken, s.id);
                        setData(next);
                        onHydrationSync(next.hydration);
                      }}
                      className="cursor-pointer rounded p-1.5 text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {filteredSessions.length === 0 && (
                <p className="text-xs text-slate-500">
                  No logged {activeCategory} sessions yet.
                </p>
              )}
            </div>

            {filteredSessions.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllSessions((v) => !v)}
                className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-slate-200 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300"
              >
                {showAllSessions ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" /> Show Less
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" /> View More (
                    {filteredSessions.length - 6} more)
                  </>
                )}
              </button>
            )}
          </section>
        </div>
      )}

      {/* Category-Specific Log Modal */}
      {logOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitSession}
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold capitalize text-slate-900 dark:text-white">
                {editingSession ? "Edit" : "Log"} {logCategory}
              </h4>
              <button
                type="button"
                onClick={() => setLogOpen(false)}
                className="cursor-pointer text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {logCategory === "workout" && (
              <div className="space-y-2 text-xs">
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Routine Selection
                  </label>
                  <select
                    value={routineName}
                    onChange={(e) => handleSelectRoutine(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="">-- Select routine preset --</option>
                    {data.routines.map((r) => (
                      <option key={r.id} value={r.name}>
                        {r.name} ({r.split})
                      </option>
                    ))}
                    <option value="__custom__">+ Custom Routine (Customize)</option>
                  </select>
                </div>

                {routineName === "__custom__" && (
                  <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5">
                    <input
                      type="text"
                      required
                      placeholder="Custom Routine Name (e.g. Arms & Core)"
                      value={customRoutineName}
                      onChange={(e) => {
                        setCustomRoutineName(e.target.value);
                        setTitle(e.target.value);
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    />
                    <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={saveCustomPreset}
                        onChange={(e) => setSaveCustomPreset(e.target.checked)}
                        className="h-3.5 w-3.5 accent-sky-600"
                      />
                      Save as reusable routine preset
                    </label>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="mb-1 block text-[10px] font-medium text-slate-500">
                {logCategory === "run"
                  ? "Run Title"
                  : logCategory === "swim"
                  ? "Swim Session Title"
                  : logCategory === "cycle"
                  ? "Ride Title"
                  : "Workout Title"}
              </label>
              <input
                type="text"
                required
                placeholder={
                  logCategory === "run"
                    ? "e.g. Morning 5K Tempo"
                    : logCategory === "swim"
                    ? "e.g. 1000m Lap Swim"
                    : logCategory === "cycle"
                    ? "e.g. ECR Endurance Ride"
                    : "e.g. Push Day"
                }
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div className="min-w-0">
                <label className="mb-1 block text-[10px] font-medium text-slate-500">
                  Date
                </label>
                <input
                  type="date"
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  className="box-border block w-full min-w-0 max-w-full appearance-none rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 [&::-webkit-date-and-time-value]:text-left dark:border-slate-800 dark:bg-slate-900"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-[10px] font-medium text-slate-500">
                  Duration (hh:mm:ss)
                </label>
                <input
                  type="text"
                  placeholder="00:35:00"
                  value={durationText}
                  onChange={(e) => setDurationText(e.target.value)}
                  className="box-border block w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                />
              </div>
            </div>

            {logCategory === "run" && (
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="min-w-0">
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Run Distance
                  </label>
                  <select
                    value={distLabel}
                    onChange={(e) => setDistLabel(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    {data.run_distance_options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                    <option value="others">Others (Custom)</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Avg Pace (/km)
                  </label>
                  <input
                    type="text"
                    placeholder="00:05:15"
                    value={pace}
                    onChange={(e) => setPace(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                </div>
                {distLabel === "others" && (
                  <input
                    type="text"
                    placeholder="Custom distance (e.g. 15k)"
                    value={customDist}
                    onChange={(e) => setCustomDist(e.target.value)}
                    className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
                <div className="min-w-0">
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Environment
                  </label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option>Outdoor</option>
                    <option>Treadmill</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Run Type
                  </label>
                  <select
                    value={subtype}
                    onChange={(e) => setSubtype(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option>Easy</option>
                    <option>Tempo</option>
                    <option>Intervals</option>
                    <option>Long</option>
                    <option>Recovery</option>
                    <option>Race</option>
                    <option>Others</option>
                  </select>
                </div>
                {subtype === "Others" && (
                  <input
                    type="text"
                    placeholder="Custom run type"
                    value={customSubtype}
                    onChange={(e) => setCustomSubtype(e.target.value)}
                    className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
                <div className="col-span-2">
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Running Shoe / Gear
                  </label>
                  <select
                    value={gearChoice}
                    onChange={(e) => setGearChoice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="">Select Gear (optional)</option>
                    {data.gears
                      .filter((g) => g.category === "run")
                      .map((g) => (
                        <option key={g.id} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    <option value="others">Others (Add New Gear)</option>
                  </select>
                </div>
                {gearChoice === "others" && (
                  <input
                    type="text"
                    placeholder="Enter gear / shoe name"
                    value={customGear}
                    onChange={(e) => setCustomGear(e.target.value)}
                    className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
              </div>
            )}

            {logCategory === "swim" && (
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Swim Distance
                  </label>
                  <select
                    value={distLabel}
                    onChange={(e) => setDistLabel(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    {data.swim_distance_options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                    <option value="others">Others (Custom)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Pace (/100m)
                  </label>
                  <input
                    type="text"
                    placeholder="00:02:10"
                    value={pace}
                    onChange={(e) => setPace(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                </div>
                {distLabel === "others" && (
                  <input
                    type="text"
                    placeholder="Custom distance (e.g. 2500m)"
                    value={customDist}
                    onChange={(e) => setCustomDist(e.target.value)}
                    className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Water / Venue
                  </label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option>Pool</option>
                    <option>Open Water</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Swim Style / Stroke
                  </label>
                  <select
                    value={swimStyle}
                    onChange={(e) => setSwimStyle(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option>Freestyle</option>
                    <option>Breaststroke</option>
                    <option>Backstroke</option>
                    <option>Butterfly</option>
                    <option>IM (Medley)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Swim Type
                  </label>
                  <select
                    value={subtype}
                    onChange={(e) => setSubtype(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option>Easy</option>
                    <option>Drills</option>
                    <option>Intervals</option>
                    <option>Endurance</option>
                    <option>Race</option>
                    <option>Others</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Swim Gear
                  </label>
                  <select
                    value={gearChoice}
                    onChange={(e) => setGearChoice(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="">Optional</option>
                    {data.gears
                      .filter((g) => g.category === "swim")
                      .map((g) => (
                        <option key={g.id} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    <option value="others">Others</option>
                  </select>
                </div>
                {subtype === "Others" && (
                  <input
                    type="text"
                    placeholder="Custom swim type"
                    value={customSubtype}
                    onChange={(e) => setCustomSubtype(e.target.value)}
                    className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
                {gearChoice === "others" && (
                  <input
                    type="text"
                    placeholder="Enter swim gear"
                    value={customGear}
                    onChange={(e) => setCustomGear(e.target.value)}
                    className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
              </div>
            )}

            {logCategory === "cycle" && (
              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-medium text-slate-500">
                      Distance (km)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="25"
                      value={cycleDistKm}
                      onChange={(e) => setCycleDistKm(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-medium text-slate-500">
                      Avg (km/h)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="24"
                      value={avgSpeed}
                      onChange={(e) => setAvgSpeed(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-medium text-slate-500">
                      Max (km/h)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="36"
                      value={maxSpeed}
                      onChange={(e) => setMaxSpeed(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[10px] font-medium text-slate-500">
                      Ride Type
                    </label>
                    <select
                      value={subtype}
                      onChange={(e) => setSubtype(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <option>Easy</option>
                      <option>Tempo</option>
                      <option>Intervals</option>
                      <option>Endurance</option>
                      <option>Recovery</option>
                      <option>Race</option>
                      <option>Others</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-medium text-slate-500">
                      Ride Mode
                    </label>
                    <select
                      value={environment}
                      onChange={(e) => setEnvironment(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <option>Outdoor</option>
                      <option>Indoor Trainer</option>
                    </select>
                  </div>
                </div>
                {subtype === "Others" && (
                  <input
                    type="text"
                    placeholder="Custom ride type"
                    value={customSubtype}
                    onChange={(e) => setCustomSubtype(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Bike / Gear
                  </label>
                  <select
                    value={gearChoice}
                    onChange={(e) => setGearChoice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="">Select Bike / Gear (optional)</option>
                    {data.gears
                      .filter((g) => g.category === "cycle")
                      .map((g) => (
                        <option key={g.id} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    <option value="others">Others (Add Bike)</option>
                  </select>
                </div>
                {gearChoice === "others" && (
                  <input
                    type="text"
                    placeholder="Enter bike / gear name"
                    value={customGear}
                    onChange={(e) => setCustomGear(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                )}
              </div>
            )}

            {logCategory === "workout" && (
              <div className="space-y-2 text-xs">
                <div>
                  <label className="mb-1 block text-[10px] font-medium text-slate-500">
                    Target Muscles / Split
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Chest · Shoulders · Triceps"
                    value={split}
                    onChange={(e) => setSplit(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
                  />
                </div>
                {sessionExercises.map((ex, idx) => (
                  <div key={idx} className="space-y-1.5 rounded-xl border border-slate-200/80 p-2 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        placeholder="Workout / Exercise name"
                        value={ex.name}
                        onChange={(e) => {
                          const copy = [...sessionExercises];
                          copy[idx].name = e.target.value;
                          setSessionExercises(copy);
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                      />
                      {sessionExercises.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSessionExercises(sessionExercises.filter((_, i) => i !== idx))
                          }
                          className="cursor-pointer p-1 text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="block text-[9px] text-slate-500">Sets</label>
                        <input
                          type="number"
                          placeholder="3"
                          value={ex.sets}
                          onChange={(e) => {
                            const copy = [...sessionExercises];
                            copy[idx].sets = Number(e.target.value) || 1;
                            setSessionExercises(copy);
                          }}
                          className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] text-slate-500">Reps/set</label>
                        <input
                          type="text"
                          placeholder="10,10,8"
                          value={ex.reps_list}
                          onChange={(e) => {
                            const copy = [...sessionExercises];
                            copy[idx].reps_list = e.target.value;
                            setSessionExercises(copy);
                          }}
                          className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] text-slate-500">Weight (kg)</label>
                        <input
                          type="text"
                          placeholder="40,40,45"
                          value={ex.weights_list}
                          onChange={(e) => {
                            const copy = [...sessionExercises];
                            copy[idx].weights_list = e.target.value;
                            setSessionExercises(copy);
                          }}
                          className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setSessionExercises([
                      ...sessionExercises,
                      { name: "", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" },
                    ])
                  }
                  className="cursor-pointer font-medium text-sky-600 dark:text-cyan-400"
                >
                  + Add exercise
                </button>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLogOpen(false)}
                className="cursor-pointer rounded-xl border border-slate-200 px-3.5 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Save Session
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detailed Routine Editor Modal */}
      {routineModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!rName.trim()) return;
              const cleaned = rExercises.filter((x) => x.name.trim());
              const next = await saveFitnessRoutine(
                accessToken,
                {
                  name: rName.trim(),
                  split: rMuscles.trim() || "Full Body",
                  target_minutes: Number(rMinutes) || 50,
                  exercises:
                    cleaned.length > 0
                      ? cleaned
                      : [{ name: "Compound Lift", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" }],
                },
                editingRoutine?.id
              );
              setData(next);
              setRoutineModalOpen(false);
            }}
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingRoutine ? "Edit Routine" : "New Routine"}
              </h4>
              <button
                type="button"
                onClick={() => setRoutineModalOpen(false)}
                className="cursor-pointer text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <input
                type="text"
                required
                placeholder="Routine Name (e.g. Push)"
                value={rName}
                onChange={(e) => setRName(e.target.value)}
                className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
              <input
                type="text"
                required
                placeholder="Muscles (e.g. Chest · Triceps)"
                value={rMuscles}
                onChange={(e) => setRMuscles(e.target.value)}
                className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>

            <div className="space-y-2 text-xs">
              {rExercises.map((ex, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 items-center gap-1.5 rounded-xl border border-slate-200/80 p-2 dark:border-slate-800"
                >
                  <input
                    type="text"
                    placeholder="Workout name"
                    value={ex.name}
                    onChange={(e) => {
                      const copy = [...rExercises];
                      copy[idx].name = e.target.value;
                      setRExercises(copy);
                    }}
                    className="col-span-5 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={1}
                    placeholder="Sets"
                    value={ex.sets}
                    onChange={(e) => {
                      const copy = [...rExercises];
                      copy[idx].sets = Number(e.target.value) || 1;
                      setRExercises(copy);
                    }}
                    className="col-span-2 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                  <input
                    type="text"
                    placeholder="Reps"
                    value={ex.reps_list}
                    onChange={(e) => {
                      const copy = [...rExercises];
                      copy[idx].reps_list = e.target.value;
                      setRExercises(copy);
                    }}
                    className="col-span-4 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setRExercises(rExercises.filter((_, i) => i !== idx))
                    }
                    className="col-span-1 flex cursor-pointer justify-center text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setRExercises([
                    ...rExercises,
                    { name: "", sets: 3, reps_list: "10,10,10", weights_list: "20,20,20" },
                  ])
                }
                className="cursor-pointer text-xs text-sky-600 dark:text-cyan-400"
              >
                + Add workout row
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRoutineModalOpen(false)}
                className="cursor-pointer rounded-xl border border-slate-200 px-3.5 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Save Routine
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Expand PBs / Goals / Gears Popup (Single-line add form inside modal) */}
      {expandKind && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120] sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                {expandKind === "pbs"
                  ? "Personal Bests"
                  : expandKind === "goals"
                  ? "Category Goals"
                  : "Gear & Mileage"}{" "}
                ({activeCategory})
              </h4>
              <button
                type="button"
                onClick={() => {
                  setExpandKind(null);
                  setEditingMetricId(null);
                }}
                className="shrink-0 cursor-pointer text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {expandKind === "gears" ? (
              <>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const meta = SPORT_MODAL_META[activeCategory];
                    const resolvedName =
                      gearTypeChoice === "__custom__"
                        ? newGearName.trim()
                        : newGearName.trim() || gearTypeChoice;
                    if (!resolvedName) return;
                    const next = await saveFitnessGear(accessToken, {
                      category: activeCategory,
                      name: resolvedName,
                      usage: Math.max(0, Number(newGearUsage) || 0),
                      max_usage: Math.max(1, Number(newGearMax) || Number(meta.defaultGearMax) || 600),
                      unit: meta.gearUnit,
                    });
                    setData(next);
                    setNewGearName("");
                    setNewGearUsage("0");
                  }}
                  className="space-y-2 text-xs"
                >
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-slate-500">
                        {activeCategory.toUpperCase()} Gear Type
                      </label>
                      <select
                        value={gearTypeChoice}
                        onChange={(e) => {
                          const val = e.target.value;
                          setGearTypeChoice(val);
                          if (val === "__custom__") {
                            setNewGearName("");
                          } else {
                            setNewGearName(val);
                          }
                        }}
                        className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        {SPORT_MODAL_META[activeCategory].gearTypes.map((gt) => (
                          <option key={gt} value={gt}>
                            {gt}
                          </option>
                        ))}
                        <option value="__custom__">Other / Custom Gear</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-slate-500">
                        Max Life ({SPORT_MODAL_META[activeCategory].gearUnit})
                      </label>
                      <input
                        type="number"
                        min={1}
                        placeholder={SPORT_MODAL_META[activeCategory].defaultGearMax}
                        value={newGearMax}
                        onChange={(e) => setNewGearMax(e.target.value)}
                        className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-[1fr_92px_auto] items-end gap-1.5">
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-slate-500">
                        Gear Model / Name
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={SPORT_MODAL_META[activeCategory].gearNamePlaceholder}
                        value={newGearName}
                        onChange={(e) => setNewGearName(e.target.value)}
                        className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-slate-500">
                        Covered ({SPORT_MODAL_META[activeCategory].gearUnit})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        placeholder="0"
                        value={newGearUsage}
                        onChange={(e) => setNewGearUsage(e.target.value)}
                        className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      />
                    </div>
                    <button
                      type="submit"
                      className="cursor-pointer rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white"
                    >
                      Add
                    </button>
                  </div>
                </form>

                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {catGears.map((g) => (
                    <div
                      key={g.id}
                      className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5 text-xs"
                    >
                      <div className="min-w-0 truncate rounded-lg border border-slate-200/80 px-2.5 py-2 font-medium text-slate-700 dark:border-slate-800 dark:text-slate-300">
                        {g.name}
                      </div>
                      <div className="min-w-0 truncate rounded-lg border border-slate-200/80 px-2.5 py-2 font-mono font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
                        {g.usage}/{g.max_usage} {g.unit}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Delete gear?",
                            message: `Remove "${g.name}" from your gear tracker?`,
                            confirmLabel: "Delete",
                          });
                          if (!ok) return;
                          setData(await deleteFitnessGear(accessToken, g.id));
                        }}
                        className="cursor-pointer px-1 text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                {(() => {
                  const meta = SPORT_MODAL_META[activeCategory];
                  const metricOptions = expandKind === "pbs" ? meta.pbMetrics : meta.goalMetrics;
                  const valLabel = expandKind === "pbs" ? meta.pbValueLabel : meta.goalValueLabel;
                  const valPlaceholder =
                    expandKind === "pbs" ? meta.pbValuePlaceholder : meta.goalValuePlaceholder;
                  return (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const resolvedLabel =
                          metricChoice === "__custom__"
                            ? newMetricLabel.trim()
                            : newMetricLabel.trim() || metricChoice;
                        if (!resolvedLabel || !newMetricVal.trim()) return;
                        const payload = {
                          category: activeCategory,
                          metric_label: resolvedLabel,
                          value: newMetricVal.trim(),
                        };
                        const next =
                          expandKind === "pbs"
                            ? await saveFitnessPB(
                                accessToken,
                                payload,
                                editingMetricId ?? undefined
                              )
                            : await saveFitnessGoal(
                                accessToken,
                                payload,
                                editingMetricId ?? undefined
                              );
                        setData(next);
                        setMetricChoice(metricOptions[0] ?? "__custom__");
                        setNewMetricLabel(metricOptions[0] ?? "");
                        setNewMetricVal("");
                        setEditingMetricId(null);
                      }}
                      className="space-y-2 text-xs"
                    >
                      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-1.5">
                        <div>
                          <label className="mb-1 block text-[10px] font-medium text-slate-500">
                            {activeCategory.toUpperCase()} {expandKind === "pbs" ? "PB Metric" : "Goal"}
                          </label>
                          <select
                            value={metricChoice}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMetricChoice(val);
                              setNewMetricLabel(val === "__custom__" ? "" : val);
                            }}
                            className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                          >
                            {metricOptions.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                            <option value="__custom__">Custom Metric...</option>
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-medium text-slate-500">
                            {valLabel}
                          </label>
                          <input
                            type="text"
                            required
                            placeholder={valPlaceholder}
                            value={newMetricVal}
                            onChange={(e) => setNewMetricVal(e.target.value)}
                            className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                          />
                        </div>
                        <button
                          type="submit"
                          className="cursor-pointer rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white"
                        >
                          {editingMetricId ? "Save" : "Add"}
                        </button>
                      </div>
                      {metricChoice === "__custom__" && (
                        <input
                          type="text"
                          required
                          placeholder={`Custom ${activeCategory} ${
                            expandKind === "pbs" ? "PB metric name" : "goal name"
                          }`}
                          value={newMetricLabel}
                          onChange={(e) => setNewMetricLabel(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                        />
                      )}
                    </form>
                  );
                })()}

                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {(expandKind === "pbs" ? catPbs : catGoals).map((item) => {
                    const displayVal = "value" in item ? item.value : item.target_value;
                    return (
                      <div
                        key={item.id}
                        className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5 text-xs"
                      >
                        <div className="min-w-0 truncate rounded-lg border border-slate-200/80 px-2.5 py-2 font-medium text-slate-700 dark:border-slate-800 dark:text-slate-300">
                          {item.metric_label}
                        </div>
                        <div className="min-w-0 truncate rounded-lg border border-slate-200/80 px-2.5 py-2 font-mono font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
                          {displayVal}
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const meta = SPORT_MODAL_META[activeCategory];
                              const opts =
                                expandKind === "pbs" ? meta.pbMetrics : meta.goalMetrics;
                              setEditingMetricId(item.id);
                              setMetricChoice(
                                opts.includes(item.metric_label) ? item.metric_label : "__custom__"
                              );
                              setNewMetricLabel(item.metric_label);
                              setNewMetricVal(displayVal);
                            }}
                            className="cursor-pointer text-slate-400 hover:text-sky-500"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await confirm({
                                title:
                                  expandKind === "pbs"
                                    ? "Delete Personal Best?"
                                    : "Delete Fitness Goal?",
                                message: `Remove "${item.metric_label}"?`,
                                confirmLabel: "Delete",
                              });
                              if (!ok) return;
                              const next =
                                expandKind === "pbs"
                                  ? await deleteFitnessPB(accessToken, item.id)
                                  : await deleteFitnessGoal(accessToken, item.id);
                              setData(next);
                            }}
                            className="cursor-pointer text-slate-400 hover:text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
