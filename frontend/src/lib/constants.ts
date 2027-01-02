export interface SeasonalRankMeta {
  rankNumber: 1 | 2 | 3 | 4 | 5 | 6;
  code: "E" | "D" | "C" | "B" | "A" | "S";
  title: string;
  imagePath: string;
  accentHex: string;
  outfitSpec: string;
}

export const SEASONAL_RANKS: SeasonalRankMeta[] = [
  {
    rankNumber: 1,
    code: "E",
    title: "Awakening",
    imagePath: "/art/rank-e-1.jpg",
    accentHex: "#64748b",
    outfitSpec: "Dormant potential, everyday hoodie, building foundational discipline.",
  },
  {
    rankNumber: 2,
    code: "D",
    title: "Foundation",
    imagePath: "/art/rank-d-1.jpg",
    accentHex: "#3b82f6",
    outfitSpec: "Upright posture, consistent routines, steady blue energy.",
  },
  {
    rankNumber: 3,
    code: "C",
    title: "Rising",
    imagePath: "/art/rank-c-1.jpg",
    accentHex: "#22d3ee",
    outfitSpec: "Athletic build, tactical vest, electric cyan momentum.",
  },
  {
    rankNumber: 4,
    code: "B",
    title: "Vanguard",
    imagePath: "/art/rank-b-1.jpg",
    accentHex: "#8b5cf6",
    outfitSpec: "Armored trench coat, metallic pauldrons, surging violet-cyan aura.",
  },
  {
    rankNumber: 5,
    code: "A",
    title: "Awakened",
    imagePath: "/art/rank-a-1.jpg",
    accentHex: "#a855f7",
    outfitSpec: "Sculpted physique, battle coat, storming cyan-violet aura.",
  },
  {
    rankNumber: 6,
    code: "S",
    title: "Ascendant",
    imagePath: "/art/rank-s-1.jpg",
    accentHex: "#f59e0b",
    outfitSpec: "Peak seasonal mastery, commanding armored aura, sovereign status.",
  },
];

export const SUB_LEVEL_COLORS = [
  { level: 1, label: "Lv 1 · Spark", hex: "#64748b" },
  { level: 2, label: "Lv 2 · Surge", hex: "#38bdf8" },
  { level: 3, label: "Lv 3 · Edge", hex: "#6366f1" },
  { level: 4, label: "Lv 4 · Apex", hex: "#a855f7" },
  { level: 5, label: "Lv 5 · Overload", hex: "#f59e0b" },
];

export function getRankImagePath(
  rankCode: string | undefined,
  subLevel = 1,
  fallbackPath?: string
): string {
  const code = (rankCode || "E").trim().toUpperCase();
  const lvl = Math.min(5, Math.max(1, Math.trunc(subLevel || 1)));
  if (code === "E" || code === "D" || code === "C" || code === "B" || code === "A" || code === "S") {
    return `/art/rank-${code.toLowerCase()}-${lvl}.jpg`;
  }
  const found = SEASONAL_RANKS.find((r) => r.code === code);
  return found?.imagePath || fallbackPath || "/art/rank-e-1.jpg";
}

export interface AttributeMeta {
  key: "strength" | "vitality" | "discipline" | "focus" | "wisdom" | "wealth";
  short: string;
  label: string;
  accent: string;
  covers: string;
  modules: string;
}

export const ATTRIBUTE_GUIDE: AttributeMeta[] = [
  {
    key: "strength",
    short: "STR",
    label: "Strength",
    accent: "from-rose-500 to-orange-400",
    covers: "Lifting, workouts, running, cycling, swimming, athletic PRs",
    modules: "Fitness, Strava, Physical Habits",
  },
  {
    key: "vitality",
    short: "VIT",
    label: "Vitality",
    accent: "from-lime-500 to-emerald-400",
    covers: "3L water intake, calorie surplus / nutrition, sleep by 11 PM, wake at 6 AM",
    modules: "Health & Recovery Habits",
  },
  {
    key: "discipline",
    short: "DIS",
    label: "Discipline",
    accent: "from-emerald-500 to-teal-400",
    covers: "Daily routines, streak consistency, to-do completion, zero skips",
    modules: "Habits, Overview, Quests",
  },
  {
    key: "focus",
    short: "FOC",
    label: "Focus",
    accent: "from-sky-500 to-cyan-400",
    covers: "60m deep work blocks, Pomodoro timer sessions, distraction-free study",
    modules: "Productivity (Focus Timer & Tasks)",
  },
  {
    key: "wisdom",
    short: "WIS",
    label: "Wisdom",
    accent: "from-amber-500 to-yellow-400",
    covers: "Reading books, skill learning, reviewing weekly/monthly reports",
    modules: "Productivity (Books), Reports",
  },
  {
    key: "wealth",
    short: "WLT",
    label: "Wealth",
    accent: "from-violet-500 to-indigo-400",
    covers: "Logging expenses, hitting monthly budgets, savings goals, investments",
    modules: "Finance, Money Quests",
  },
];

export interface AriseClassMeta {
  id: string;
  name: string;
  primaryAttrs: string;
  archetypeSummary: string;
  playstyleFocus: string;
  accentColor: string;
}

export const ARISE_CLASSES: AriseClassMeta[] = [
  {
    id: "vanguard",
    name: "Vanguard",
    primaryAttrs: "Strength + Discipline",
    archetypeSummary:
      "Relentless physical momentum paired with unwavering daily execution.",
    playstyleFocus: "Workouts, running, morning habits & streak consistency",
    accentColor: "#22d3ee",
  },
  {
    id: "tactician",
    name: "Tactician",
    primaryAttrs: "Focus + Wisdom",
    archetypeSummary:
      "Strategic thinker who turns deep work and smart money moves into leverage.",
    playstyleFocus: "Deep work blocks, coding/study, reading & budgeting",
    accentColor: "#3b82f6",
  },
  {
    id: "ascetic",
    name: "Ascetic",
    primaryAttrs: "Discipline + Focus",
    archetypeSummary:
      "Monk-like self-control built on unbroken routines and distraction-free hours.",
    playstyleFocus: "Long habit streaks, sugar-free days & Pomodoro mastery",
    accentColor: "#8b5cf6",
  },
  {
    id: "titan",
    name: "Titan",
    primaryAttrs: "Strength + Vitality",
    archetypeSummary:
      "High-output physical powerhouse pairing heavy training with elite sleep & nutrition recovery.",
    playstyleFocus: "Hypertrophy volume, PRs, 3L hydration, sleep & athletic quests",
    accentColor: "#06b6d4",
  },
  {
    id: "scholar",
    name: "Scholar",
    primaryAttrs: "Wisdom + Wealth",
    archetypeSummary:
      "Lifelong learner compounding knowledge and long-term financial reserves.",
    playstyleFocus: "Books read, skill acquisition & savings/investment milestones",
    accentColor: "#10b981",
  },
  {
    id: "striker",
    name: "Striker",
    primaryAttrs: "Strength + Focus",
    archetypeSummary:
      "Sharp mind-body sprinter balancing intense cardio/sports with sprint focus.",
    playstyleFocus: "Running, swimming, cycling & 25m sprint focus blocks",
    accentColor: "#6366f1",
  },
  {
    id: "guardian",
    name: "Guardian",
    primaryAttrs: "Vitality + Wealth",
    archetypeSummary:
      "Steward of health and wealth who keeps recovery, budgets, and accounts on target.",
    playstyleFocus: "Clean nutrition/sleep, nightly expense logs & steady savings",
    accentColor: "#14b8a6",
  },
  {
    id: "sovereign",
    name: "Sovereign",
    primaryAttrs: "All 6 Attributes Balanced",
    archetypeSummary:
      "Rare hybrid mastery achieved when physical, recovery, mental, and financial pillars align.",
    playstyleFocus: "High balanced score across all 6 life pillars",
    accentColor: "#f59e0b",
  },
];

export const INDIAN_CITIES = [
  "Chennai",
  "Coimbatore",
  "Madurai",
  "Tiruchirappalli",
  "Salem",
  "Tirunelveli",
  "Erode",
  "Vellore",
  "Thoothukudi",
  "Thanjavur",
  "Bengaluru",
  "Hyderabad",
  "Mumbai",
  "Delhi NCR",
  "Pune",
  "Kochi",
  "Kolkata",
  "Ahmedabad",
  "Jaipur",
  "Other",
];
