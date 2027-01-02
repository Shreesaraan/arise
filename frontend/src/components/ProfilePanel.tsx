"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Award,
  Calendar,
  History,
  Info,
  Laptop,
  Link2,
  Moon,
  RefreshCw,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  AuthHydration,
  SeasonHistoryResponse,
  deleteMyAccount,
  fetchSeasonHistory,
  revokeDevice,
  updatePreferences,
  updateProfile,
} from "@/lib/api";
import { getCachedData } from "@/lib/cache";
import {
  ARISE_CLASSES,
  ATTRIBUTE_GUIDE,
  AriseClassMeta,
  INDIAN_CITIES,
  getRankImagePath,
} from "@/lib/constants";
import {
  StravaStatus,
  disconnectStrava,
  fetchStravaStatus,
  getStravaConnectUrl,
  syncStravaActivities,
} from "@/lib/modulesApi";
import CharacterEvolutionCard from "./CharacterEvolutionCard";
import { useConfirm } from "./ConfirmDialog";

interface ProfilePanelProps {
  accessToken: string;
  hydration: AuthHydration;
  onHydrationUpdated: (next: AuthHydration) => void;
}

export default function ProfilePanel({
  accessToken,
  hydration,
  onHydrationUpdated,
}: ProfilePanelProps) {
  const confirm = useConfirm();
  const { profile, preferences, devices } = hydration;
  const [name, setName] = useState(profile.name);
  const [dob, setDob] = useState(profile.dob ?? "");
  const [city, setCity] = useState(profile.city);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedClassModal, setSelectedClassModal] =
    useState<AriseClassMeta | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [strava, setStrava] = useState<StravaStatus | null>(() =>
    getCachedData<StravaStatus>(accessToken, "strava_status")
  );
  const [stravaBusy, setStravaBusy] = useState(false);
  const [stravaNotice, setStravaNotice] = useState<string | null>(null);
  const [profileSubTab, setProfileSubTab] = useState<"settings" | "history">("settings");
  const [seasonHistory, setSeasonHistory] = useState<SeasonHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  useEffect(() => {
    fetchStravaStatus(accessToken).then(setStrava).catch(() => null);
  }, [accessToken]);

  useEffect(() => {
    if (profileSubTab !== "history") return;
    setHistoryLoading(true);
    fetchSeasonHistory(accessToken)
      .then(setSeasonHistory)
      .catch(() => null)
      .finally(() => setHistoryLoading(false));
  }, [accessToken, profileSubTab]);

  async function handleSaveIdentity(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const updated = await updateProfile(accessToken, {
        name: name.trim(),
        dob: dob || null,
        city,
      });
      onHydrationUpdated(updated);
      setMessage("Profile synced across your devices.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSelectClass(className: string) {
    setMessage(null);
    setError(null);
    try {
      const updated = await updateProfile(accessToken, {
        class_archetype: className,
      });
      onHydrationUpdated(updated);
      setMessage(`Active ARISE Class switched to ${className}.`);
      setSelectedClassModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update class.");
    }
  }

  function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/gif"];
    if (!allowed.includes(file.type)) {
      setError("Please select a PNG, JPEG, WebP, or GIF image.");
      return;
    }
    if (file.size > 1_000_000) {
      setError("Image must be smaller than 1 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === "string") {
        try {
          const updated = await updateProfile(accessToken, {
            avatar_url: reader.result,
          });
          onHydrationUpdated(updated);
          setMessage("Avatar uploaded and synced.");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed to upload avatar.");
        }
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleToggleTheme() {
    const nextTheme = preferences.theme === "dark" ? "light" : "dark";
    const updated = await updatePreferences(accessToken, { theme: nextTheme });
    onHydrationUpdated(updated);
  }

  async function handleToggleReducedMotion() {
    const updated = await updatePreferences(accessToken, {
      reduced_motion: !preferences.reduced_motion,
    });
    onHydrationUpdated(updated);
  }

  async function handleRevokeDevice(id: string) {
    const ok = await confirm({
      title: "Remove synced device?",
      message: "This device session will be revoked from your active devices list.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    await revokeDevice(accessToken, id);
    onHydrationUpdated({
      ...hydration,
      devices: hydration.devices.filter((d) => d.id !== id),
    });
  }

  return (
    <div className="space-y-6">
      {/* Profile Sub-Navigation: Profile & Settings | Season History */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-sky-400/20 bg-white/80 p-1 dark:bg-[#0b1120]/85">
          <button
            type="button"
            onClick={() => setProfileSubTab("settings")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              profileSubTab === "settings"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-sky-500/10 dark:text-slate-300"
            }`}
          >
            <UserIcon className="h-3.5 w-3.5" />
            Profile &amp; Settings
          </button>
          <button
            type="button"
            onClick={() => setProfileSubTab("history")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              profileSubTab === "history"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-sky-500/10 dark:text-slate-300"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Season History
          </button>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {profileSubTab === "history" ? (
        <div className="space-y-4">
          <section className="arise-glass rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-sky-600 dark:text-cyan-400">
                  Competitive Archive
                </p>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Seasonal Rank History
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Your achieved Rank and progression across every 3-month ARISE season.
                </p>
              </div>
              {seasonHistory && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Peak Rank: </span>
                    <span className="font-semibold text-amber-600 dark:text-amber-300">
                      Rank {seasonHistory.highest_rank_code} ({seasonHistory.highest_rank_title})
                    </span>
                  </div>
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Seasons: </span>
                    <span className="font-mono font-semibold text-sky-600 dark:text-sky-300">
                      {seasonHistory.seasons.length}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </section>

          {historyLoading && !seasonHistory ? (
            <div className="arise-glass rounded-2xl p-6 text-xs text-slate-500">
              Loading seasonal rank history...
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {(seasonHistory?.seasons ?? []).map((entry) => {
                const startFmt = new Date(`${entry.start_date}T00:00:00`).toLocaleDateString("en-IN", {
                  month: "short",
                  day: "numeric",
                });
                const endFmt = new Date(`${entry.end_date}T00:00:00`).toLocaleDateString("en-IN", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                });
                return (
                  <div
                    key={entry.season_code}
                    className="arise-glass flex items-center gap-3.5 rounded-2xl p-4"
                    style={{ borderColor: `${entry.accent_hex}44` }}
                  >
                    <img
                      src={getRankImagePath(entry.rank_code, entry.sub_level, entry.image_path)}
                      alt={`Rank ${entry.rank_code}`}
                      className="h-16 w-16 shrink-0 rounded-xl border object-cover"
                      style={{ borderColor: entry.accent_hex }}
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {entry.season_label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                            entry.is_current
                              ? "border border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                              : "border border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          }`}
                        >
                          {entry.is_current ? "Active" : "Completed"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-xs font-semibold text-white"
                          style={{ backgroundColor: entry.accent_hex }}
                        >
                          <Award className="h-3 w-3" />
                          Rank {entry.rank_code} · Lvl {entry.sub_level}
                        </span>
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          {entry.rank_title}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {startFmt} – {endFmt}
                        </span>
                        <span>
                          {entry.season_xp.toLocaleString("en-IN")} XP · {entry.tasks_completed}/
                          {entry.tasks_total} ({entry.completion_pct}%)
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Character Evolution Slider (6 Ranks x 5 Levels — No 20 cards, No rank preview buttons) */}
        <div className="lg:col-span-5">
          <CharacterEvolutionCard
            season={profile.season}
            reducedMotion={preferences.reduced_motion}
          />
        </div>

        {/* Identity & Preferences (Free, no subscription card) */}
        <div className="space-y-6 lg:col-span-7">

          {/* Identity & Preferences */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {profile.avatar_url ? (
                  <img
                    src={profile.avatar_url}
                    alt={profile.name}
                    className="h-12 w-12 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-sky-500/15 font-semibold text-sky-600 dark:text-sky-400">
                    {profile.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {profile.name}
                  </h3>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    ID: {profile.user_id_tag ?? profile.handle} · {hydration.email}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Photo
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveIdentity} className="mt-4 space-y-4">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Name
                  </span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
                  />
                </label>

                <label className="block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Date of Birth
                  </span>
                  <input
                    type="date"
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    className="mt-1 box-border block w-full min-w-0 max-w-full appearance-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500 [&::-webkit-date-and-time-value]:text-left dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
                  />
                </label>

                <label className="block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    City
                  </span>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
                  >
                    {INDIAN_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleTheme}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-800"
                  >
                    {preferences.theme === "dark" ? (
                      <Sun className="h-3.5 w-3.5 text-amber-400" />
                    ) : (
                      <Moon className="h-3.5 w-3.5 text-indigo-500" />
                    )}
                    <span className="capitalize">{preferences.theme} Theme</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleReducedMotion}
                    className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-800"
                  >
                    Reduced Motion: {preferences.reduced_motion ? "On" : "Off"}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Profile"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      {/* Attributes Matrix Guide Table */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Attributes Guide
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              How every real-world habit and ARISE module builds your 6 core attributes.
            </p>
          </div>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-0.5 font-mono text-[11px] font-medium text-sky-600 dark:text-cyan-300">
            6 Life Pillars
          </span>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
          <table className="w-full min-w-[520px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200/80 bg-slate-50/90 font-mono text-[10px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                <th className="px-3.5 py-2.5">Stat</th>
                <th className="px-3 py-2.5">Short</th>
                <th className="px-3.5 py-2.5">Covers Real-World Habits &amp; Modules</th>
                <th className="px-3.5 py-2.5 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {ATTRIBUTE_GUIDE.map((attr) => {
                const score = profile.attributes[attr.key] ?? 10;
                return (
                  <tr
                    key={attr.key}
                    className="bg-white/60 transition hover:bg-sky-50/60 dark:bg-transparent dark:hover:bg-slate-900/40"
                  >
                    <td className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block h-2 w-2 rounded-full bg-gradient-to-r ${attr.accent}`}
                        />
                        {attr.label}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-sky-600 dark:text-cyan-400">
                      {attr.short}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300">
                      <span>{attr.covers}</span>
                      <span className="ml-1.5 inline-block rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        {attr.modules}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-900 dark:text-white">
                      {score}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ARISE Classes (Kept Intact with Explanation Modal) */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              ARISE Classes
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any class card to view its playstyle synergy and equip it.
            </p>
          </div>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-400">
            Active: {profile.class_archetype}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {ARISE_CLASSES.map((cls) => {
            const isActive = profile.class_archetype === cls.name;
            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => setSelectedClassModal(cls)}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  isActive
                    ? "border-sky-500 bg-sky-500/10"
                    : "border-slate-200/80 bg-slate-50/70 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="text-xs font-semibold"
                    style={{ color: cls.accentColor }}
                  >
                    {cls.name}
                  </span>
                  <Info className="h-3.5 w-3.5 text-slate-400" />
                </div>
                <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {cls.primaryAttrs}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Connected Apps: Strava */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-600 dark:text-orange-400">
              <Link2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Strava Connectivity
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {strava?.connected
                  ? `Connected as ${strava.athlete_name} · ${strava.synced_activities_count} synced`
                  : "Sync real-world runs, rides, swims & workouts into Fitness"}
              </p>
            </div>
          </div>
          {strava?.connected ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={stravaBusy}
                onClick={async () => {
                  setStravaBusy(true);
                  setStravaNotice(null);
                  try {
                    const res = await syncStravaActivities(accessToken);
                    setStrava(res);
                    if (res.hydration) onHydrationUpdated(res.hydration);
                    setStravaNotice(`Synced ${res.imported_count ?? 0} new activities.`);
                  } catch (err) {
                    setStravaNotice(err instanceof Error ? err.message : "Sync failed.");
                  } finally {
                    setStravaBusy(false);
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-500"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${stravaBusy ? "animate-spin" : ""}`} />
                Sync
              </button>
              <button
                type="button"
                disabled={stravaBusy}
                onClick={async () => {
                  const ok = await confirm({
                    title: "Disconnect Strava?",
                    message: "Automatic Strava run, swim, and ride syncing will stop until you reconnect.",
                    confirmLabel: "Disconnect",
                  });
                  if (!ok) return;
                  setStravaBusy(true);
                  try {
                    setStrava(await disconnectStrava(accessToken));
                    setStravaNotice("Disconnected Strava.");
                  } finally {
                    setStravaBusy(false);
                  }
                }}
                className="cursor-pointer rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs text-rose-600 dark:text-rose-400"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={async () => {
                setStravaNotice(null);
                try {
                  const res = await getStravaConnectUrl(accessToken);
                  if (res.authorize_url) {
                    window.location.href = res.authorize_url;
                  }
                } catch (err) {
                  setStravaNotice(
                    err instanceof Error
                      ? err.message
                      : "Strava OAuth is not enabled on this server yet."
                  );
                }
              }}
              className="cursor-pointer rounded-lg bg-orange-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-orange-500"
            >
              Connect Strava
            </button>
          )}
        </div>

        {stravaNotice && (
          <p className="mt-2 text-xs text-sky-600 dark:text-cyan-400">{stravaNotice}</p>
        )}
      </section>

      {/* Active Synced Devices */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120]">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Synced Devices ({devices.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sessions active under {hydration.email}
            </p>
          </div>
          <Shield className="h-4 w-4 text-sky-500" />
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {devices.map((d) => {
            const isMobile =
              d.platform.toLowerCase().includes("mobile") ||
              d.device_name.toLowerCase().includes("mobile");
            return (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/50"
              >
                <div className="flex items-center gap-2.5">
                  {isMobile ? (
                    <Smartphone className="h-4 w-4 text-sky-500" />
                  ) : (
                    <Laptop className="h-4 w-4 text-sky-500" />
                  )}
                  <div>
                    <p className="text-xs font-medium text-slate-900 dark:text-white">
                      {d.device_name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {d.platform} · {new Date(d.last_seen_at).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevokeDevice(d.id)}
                  className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                  title="Remove device"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Danger Zone: Delete Account with 14-Day Recovery Timer */}
      <section className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-5 shadow-sm dark:bg-rose-950/15">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                Delete Account
              </h3>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Starts a 14-day deletion timer. You can sign back in and recover your account within 14 days; after 14 days all your ARISE database data is permanently deleted.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setDeleteConfirmText("");
              setDeleteModalOpen(true);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Account
          </button>
        </div>
      </section>

      {/* Delete Account Confirmation Modal */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-white p-5 shadow-2xl dark:bg-[#0b1120]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <AlertTriangle className="h-5 w-5" />
                <h4 className="text-base font-semibold">Schedule Account Deletion?</h4>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Your account will be deactivated immediately for <strong>14 days</strong>. If you change your mind within 14 days, simply sign back in and click <strong>Recover My Account</strong>. After 14 days, all profile, habit, fitness, finance, productivity, quest, and friend records will be permanently erased from our database.
            </p>

            <label className="mt-4 block text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Type <code className="font-mono font-semibold text-rose-500">DELETE</code> to confirm
              </span>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-rose-500 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
              />
            </label>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                className="cursor-pointer rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteConfirmText.trim().toUpperCase() !== "DELETE" || deletingAccount}
                onClick={async () => {
                  setDeletingAccount(true);
                  setError(null);
                  try {
                    const updated = await deleteMyAccount(accessToken);
                    setDeleteModalOpen(false);
                    onHydrationUpdated(updated);
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : "Could not schedule account deletion."
                    );
                  } finally {
                    setDeletingAccount(false);
                  }
                }}
                className="cursor-pointer rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingAccount ? "Scheduling..." : "Confirm Delete (14-Day Timer)"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Class Detail Popup */}
      {selectedClassModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                  ARISE Class Archetype
                </p>
                <h4
                  className="text-lg font-semibold"
                  style={{ color: selectedClassModal.accentColor }}
                >
                  {selectedClassModal.name}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClassModal(null)}
                className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              Primary Attributes: {selectedClassModal.primaryAttrs}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {selectedClassModal.archetypeSummary}
            </p>
            <p className="mt-2 rounded-xl border border-slate-200/80 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
              Focus: {selectedClassModal.playstyleFocus}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedClassModal(null)}
                className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => handleSelectClass(selectedClassModal.name)}
                className="cursor-pointer rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Equip {selectedClassModal.name}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
