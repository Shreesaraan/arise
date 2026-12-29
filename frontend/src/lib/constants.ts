export interface SeasonalRankMeta {
  rankNumber: 1 | 2 | 3 | 4 | 5 | 6;
  code: "E" | "D" | "C" | "A" | "S" | "SS";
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
    imagePath: "/art/rank-e.jpg",
    accentHex: "#64748b",
    outfitSpec: "Dormant potential, everyday hoodie, building foundational discipline.",
  },
  {
    rankNumber: 2,
    code: "D",
    title: "Foundation",
    imagePath: "/art/rank-d.jpg",
    accentHex: "#3b82f6",
    outfitSpec: "Upright posture, consistent routines, steady blue energy.",
  },
  {
    rankNumber: 3,
    code: "C",
    title: "Rising",
    imagePath: "/art/rank-c.jpg",
    accentHex: "#22d3ee",
    outfitSpec: "Athletic build, tactical vest, electric cyan momentum.",
  },
  {
    rankNumber: 4,
    code: "A",
    title: "Awakened",
    imagePath: "/art/rank-a.jpg",
    accentHex: "#8b5cf6",
    outfitSpec: "Sculpted physique, battle coat, storming cyan-violet aura.",
  },
  {
    rankNumber: 5,
    code: "S",
    title: "Ascendant",
    imagePath: "/art/rank-s.jpg",
    accentHex: "#a855f7",
    outfitSpec: "Commanding armored trench, high-pressure astral energy.",
  },
  {
    rankNumber: 6,
    code: "SS",
    title: "Transcendent",
    imagePath: "/art/rank-ss.jpg",
    accentHex: "#f59e0b",
    outfitSpec: "Peak seasonal mastery, sovereign golden-violet aura.",
  },
];

export const SUB_LEVEL_COLORS = [
  { level: 1, label: "Lv 1 · Spark", hex: "#64748b" },
  { level: 2, label: "Lv 2 · Surge", hex: "#38bdf8" },
  { level: 3, label: "Lv 3 · Edge", hex: "#6366f1" },
  { level: 4, label: "Lv 4 · Apex", hex: "#a855f7" },
  { level: 5, label: "Lv 5 · Overload", hex: "#f59e0b" },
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
    primaryAttrs: "Strength + Confidence",
    archetypeSummary:
      "High-output physical powerhouse conquering heavy strength & endurance goals.",
    playstyleFocus: "Hypertrophy volume, PRs, sports matches & athletic quests",
    accentColor: "#06b6d4",
  },
  {
    id: "scholar",
    name: "Scholar",
    primaryAttrs: "Wisdom + Confidence",
    archetypeSummary:
      "Lifelong learner compounding knowledge and long-term financial reserves.",
    playstyleFocus: "Books read, skill acquisition & savings milestones",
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
    primaryAttrs: "Discipline + Wisdom",
    archetypeSummary:
      "Steward of health and wealth who keeps every account and budget on target.",
    playstyleFocus: "Nightly expense logs, zero overspend & steady savings",
    accentColor: "#14b8a6",
  },
  {
    id: "sovereign",
    name: "Sovereign",
    primaryAttrs: "All 5 Attributes Balanced",
    archetypeSummary:
      "Rare hybrid mastery achieved when physical, mental, and financial pillars align.",
    playstyleFocus: "High balanced score across all 5 life pillars",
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
