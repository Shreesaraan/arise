"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  Check,
  Flame,
  MapPin,
  Search,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Attributes } from "@/lib/api";
import { getCachedData } from "@/lib/cache";
import { runWithOverlay } from "@/lib/loadingBus";
import {
  FriendCompetitiveProfile,
  FriendSummary,
  FriendsOverviewData,
  acceptFriendRequest,
  fetchFriendProfile,
  fetchFriends,
  removeFriendConnection,
  searchFriendUsers,
  sendFriendRequest,
} from "@/lib/modulesApi";
import AttributeRadarChart from "./AttributeRadarChart";
import { useConfirm } from "./ConfirmDialog";

interface FriendsPanelProps {
  accessToken: string;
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

export default function FriendsPanel({ accessToken }: FriendsPanelProps) {
  const confirm = useConfirm();
  const [data, setData] = useState<FriendsOverviewData | null>(() =>
    getCachedData<FriendsOverviewData>(accessToken, "friends")
  );
  const [searchQ, setSearchQ] = useState("");
  const [searchHits, setSearchHits] = useState<FriendSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedFriend, setSelectedFriend] = useState<FriendCompetitiveProfile | null>(null);
  const [loadingFriend, setLoadingFriend] = useState(false);

  async function refresh() {
    const res = await fetchFriends(accessToken);
    setData(res);
  }

  useEffect(() => {
    refresh().catch(() => null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQ.trim()) return;
    setSearching(true);
    setNotice(null);
    try {
      const hits = await searchFriendUsers(accessToken, searchQ.trim());
      setSearchHits(hits);
      if (hits.length === 0) setNotice("No hunters found matching that ID or name.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  }

  async function openFriendView(friendUserId: string) {
    setLoadingFriend(true);
    setNotice(null);
    try {
      const profile = await runWithOverlay(
        "Loading profile...",
        () => fetchFriendProfile(accessToken, friendUserId),
        `friend-profile:${friendUserId}`
      );
      setSelectedFriend(profile);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Unable to load friend profile.");
    } finally {
      setLoadingFriend(false);
    }
  }

  if (selectedFriend) {
    const { profile, character, daily_momentum, attributes } = selectedFriend;
    const ringRadius = 32;
    const ringCirc = 2 * Math.PI * ringRadius;
    const ringOffset = ringCirc - (daily_momentum.daily_pct / 100) * ringCirc;

    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSelectedFriend(null)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-[#0b1120] dark:text-slate-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Friends
        </button>

        {/* Single-Page Friend View: Profile (Name, User ID, Level, City, DOB), Character, Rank, Daily Momentum & Attributes Web */}
        <section className="arise-glass rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              {profile.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={profile.name}
                  className="h-14 w-14 rounded-full border border-sky-400/30 object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-sky-500/15 font-mono text-base font-bold text-sky-600 dark:text-cyan-300">
                  {profile.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {profile.name}
                </h2>
                <p className="font-mono text-xs text-sky-600 dark:text-cyan-400">
                  @{profile.user_name} · {profile.class_archetype}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {profile.city}
                  </span>
                  {profile.dob && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3" /> {profile.dob}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 font-mono">
              <span className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                Level {profile.level}
              </span>
              <span
                className="rounded-xl border px-3 py-1.5 text-xs font-semibold"
                style={{
                  borderColor: `${character.accent_hex}55`,
                  backgroundColor: `${character.accent_hex}18`,
                  color: character.accent_hex,
                }}
              >
                Rank {character.rank_number} · {character.rank_title} (Lv {character.sub_level}/5)
              </span>
            </div>
          </div>
        </section>

        {/* Character + Daily Momentum Card (Matching Home Page) */}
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
              src={character.image_path}
              alt={`Rank ${character.rank_number} ${character.rank_title}`}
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
                {daily_momentum.daily_pct}%
              </span>
            </div>

            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-600 dark:text-cyan-400">
                Daily Momentum
              </p>
              <div className="mt-0.5 flex items-baseline gap-1">
                <span className="font-mono text-3xl font-bold leading-none text-slate-900 dark:text-white">
                  {daily_momentum.completed_habits}
                </span>
                <span className="font-mono text-base font-medium text-slate-500 dark:text-slate-400">
                  /{daily_momentum.total_habits}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-300">
                {character.season_label}
              </p>
            </div>
          </div>

          <div className="relative z-10 mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-lg border border-sky-500/30 bg-sky-500/15 px-2.5 py-1 font-mono font-semibold text-sky-700 dark:text-cyan-300">
              +{daily_momentum.today_xp_earned} XP today
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 font-mono font-medium text-amber-700 dark:text-amber-300">
              <Flame className="h-3.5 w-3.5" />
              {daily_momentum.streak_days}
            </span>
            <span className="rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1 font-mono text-indigo-700 dark:text-indigo-300">
              Rank {character.rank_number} · Lv {character.sub_level}/5
            </span>
          </div>
        </section>

        {/* Attributes & Growth Web */}
        <section className="arise-glass rounded-2xl p-4 sm:p-5">
          <div className="mb-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-600 dark:text-cyan-400">
              Status Matrix
            </p>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Attributes &amp; Growth Web
            </h3>
          </div>

          <div className="grid items-center gap-4 md:grid-cols-12">
            <div className="md:col-span-5">
              <AttributeRadarChart attributes={attributes} />
            </div>

            <div className="space-y-2.5 md:col-span-7">
              {ATTR_META.map((a) => {
                const val = attributes[a.key];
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
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-wider text-sky-600 dark:text-cyan-400">
          Competitive Circle
        </p>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
          Friends &amp; Rivals
        </h2>
      </div>

      {/* Add / Search Friends by User ID */}
      <section className="arise-glass rounded-2xl p-4">
        <form onSubmit={handleSearch} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search hunter by @user_id or name..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
          >
            {searching ? "..." : "Find"}
          </button>
        </form>

        {notice && (
          <p className="mt-2 text-xs text-sky-600 dark:text-cyan-300">{notice}</p>
        )}

        {searchHits.length > 0 && (
          <div className="mt-3 space-y-2">
            {searchHits.map((u) => (
              <div
                key={u.user_id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white/70 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900 dark:text-white">
                    {u.name}{" "}
                    <span className="font-mono text-[11px] font-normal text-sky-600 dark:text-cyan-400">
                      @{u.user_name}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Level {u.level} · Rank {u.rank_number} ({u.rank_title}) · {u.city}
                  </p>
                </div>

                {u.relationship === "accepted" ? (
                  <button
                    type="button"
                    onClick={() => openFriendView(u.user_id)}
                    className="cursor-pointer rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 font-medium text-sky-700 dark:text-cyan-300"
                  >
                    View
                  </button>
                ) : u.relationship === "outgoing" ? (
                  <span className="rounded-lg bg-slate-200/70 px-2.5 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    Requested
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await sendFriendRequest(accessToken, u.user_name);
                      setNotice(res.detail);
                      await refresh();
                      const hits = await searchFriendUsers(accessToken, searchQ.trim());
                      setSearchHits(hits);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> Add
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Incoming Friend Requests */}
      {data && data.incoming_requests.length > 0 && (
        <section className="arise-glass rounded-2xl p-4">
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Incoming Requests ({data.incoming_requests.length})
          </h3>
          <div className="space-y-2">
            {data.incoming_requests.map((req) => (
              <div
                key={req.user_id}
                className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900 dark:text-white">
                    {req.name} (@{req.user_name})
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Level {req.level} · {req.city}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!req.connection_id) return;
                      await acceptFriendRequest(accessToken, req.connection_id);
                      await refresh();
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-medium text-white"
                  >
                    <Check className="h-3.5 w-3.5" /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!req.connection_id) return;
                      const ok = await confirm({
                        title: "Decline friend request?",
                        message: `Decline request from ${req.name} (@${req.user_name})?`,
                        confirmLabel: "Decline",
                      });
                      if (!ok) return;
                      await removeFriendConnection(accessToken, req.connection_id);
                      await refresh();
                    }}
                    className="cursor-pointer rounded-lg border border-slate-300 p-1.5 text-slate-500 dark:border-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Connected Friends List */}
      <section className="arise-glass rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Users className="h-4 w-4 text-sky-500" />
            Connected Friends ({data?.friends.length ?? 0})
          </h3>
          {loadingFriend && <span className="text-xs text-slate-400">Opening...</span>}
        </div>

        <div className="space-y-2.5">
          {data?.friends.map((f) => (
            <div
              key={f.user_id}
              className="flex items-center justify-between gap-3 rounded-xl border border-sky-400/20 bg-white/60 p-3 dark:bg-slate-900/50"
            >
              <button
                type="button"
                onClick={() => openFriendView(f.user_id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
              >
                <img
                  src={f.image_path}
                  alt={f.rank_title}
                  className="h-11 w-11 shrink-0 rounded-xl border border-sky-400/30 object-cover object-top"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {f.name}{" "}
                    <span className="font-mono text-xs font-normal text-sky-600 dark:text-cyan-400">
                      @{f.user_name}
                    </span>
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    Level {f.level} · Rank {f.rank_number} ({f.rank_title}) · {f.streak_days}d streak · {f.city}
                  </p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openFriendView(f.user_id)}
                  className="cursor-pointer rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-700 dark:text-cyan-300"
                >
                  Compare
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!f.connection_id) return;
                    const ok = await confirm({
                      title: "Remove friend?",
                      message: `Remove ${f.name} (@${f.user_name}) from your connected friends?`,
                      confirmLabel: "Remove",
                    });
                    if (!ok) return;
                    await removeFriendConnection(accessToken, f.connection_id);
                    await refresh();
                  }}
                  title="Remove friend"
                  className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:text-rose-500"
                >
                  <UserMinus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}

          {data && data.friends.length === 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No friends connected yet. Search by your friend&apos;s unique User ID above to compare ranks, Daily Momentum, and Growth Webs.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
