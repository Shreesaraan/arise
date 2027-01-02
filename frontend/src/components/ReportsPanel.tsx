"use client";

import { useEffect, useState } from "react";
import { Activity, Briefcase, Dumbbell, Timer, TrendingUp, Wallet } from "lucide-react";
import { AuthHydration } from "@/lib/api";
import { getCachedData } from "@/lib/cache";
import { runWithOverlay } from "@/lib/loadingBus";
import { ReportsData, fetchReports } from "@/lib/modulesApi";

interface ReportsPanelProps {
  accessToken: string;
  onHydrationSync: (h: AuthHydration) => void;
}

function deltaText(cur: number, prev: number, suffix = ""): string {
  const diff = cur - prev;
  const sign = diff >= 0 ? "+" : "";
  return `${sign}${Math.round(diff).toLocaleString("en-IN")}${suffix}`;
}

export default function ReportsPanel({
  accessToken,
  onHydrationSync,
}: ReportsPanelProps) {
  const [period, setPeriod] = useState<"weekly" | "monthly">("weekly");
  const [data, setData] = useState<ReportsData | null>(() =>
    getCachedData<ReportsData>(accessToken, "reports:weekly")
  );

  useEffect(() => {
    const cached = getCachedData<ReportsData>(accessToken, `reports:${period}`);
    if (cached) setData(cached);
    const load = () =>
      fetchReports(accessToken, period).then((res) => {
        setData(res);
        onHydrationSync(res.hydration);
      });
    if (!cached) {
      runWithOverlay("Loading report...", load, `reports:${period}`).catch(() => {});
    } else {
      load().catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, period]);

  if (!data) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0b1120]">
        Loading Self-Comparison Reports...
      </div>
    );
  }

  const { current, previous, series } = data;
  const maxXp = Math.max(10, ...series.map((s) => s.xp));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-sky-600 dark:text-sky-400">
            Self-Comparison Only · {data.comparison_label}
          </p>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Reports
          </h2>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#0b1120]">
          {(["weekly", "monthly"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`cursor-pointer rounded-lg px-4 py-1.5 text-xs font-medium capitalize ${
                period === p
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Self-Comparison KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#0b1120]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>XP Earned</span>
            <TrendingUp className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-1.5 font-mono text-xl font-semibold">{current.xp}</p>
          <p className="text-[11px] text-slate-500">
            {deltaText(current.xp, previous.xp, " XP")} {data.comparison_label}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#0b1120]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Habits</span>
            <Activity className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 font-mono text-xl font-semibold">
            {current.habits_completed}
          </p>
          <p className="text-[11px] text-slate-500">
            {deltaText(current.habits_completed, previous.habits_completed)} {data.comparison_label}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#0b1120]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Focus Time</span>
            <Timer className="h-4 w-4 text-indigo-400" />
          </div>
          <p className="mt-1.5 font-mono text-xl font-semibold">
            {current.focus_minutes}m
          </p>
          <p className="text-[11px] text-slate-500">
            {deltaText(current.focus_minutes, previous.focus_minutes, "m")} {data.comparison_label}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#0b1120]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Net Saved</span>
            <Wallet className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 font-mono text-xl font-semibold">
            ₹{Math.round(current.net_saved).toLocaleString("en-IN")}
          </p>
          <p className="text-[11px] text-slate-500">
            ₹{Math.round(current.inflow).toLocaleString("en-IN")} in · ₹
            {Math.round(current.outflow).toLocaleString("en-IN")} out
          </p>
        </div>
      </div>

      {/* Wealth & Investments Link (Synced from Finance & Accounts) */}
      {data.finance_snapshot && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-[#0b1120]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Briefcase className="h-4 w-4 text-indigo-500" />
              Wealth &amp; Investments Snapshot ({data.finance_snapshot.holdings_count} holdings)
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                data.finance_snapshot.portfolio_pnl >= 0
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
              }`}
            >
              {data.finance_snapshot.portfolio_pnl >= 0 ? "+" : ""}
              {data.finance_snapshot.portfolio_pnl_pct.toFixed(2)}% P&amp;L
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500">Total Invested</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                ₹{Math.round(data.finance_snapshot.total_invested).toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500">Portfolio Value</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                ₹{Math.round(data.finance_snapshot.portfolio_value).toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500">Portfolio P&amp;L</p>
              <p
                className={`mt-0.5 font-mono text-sm font-bold ${
                  data.finance_snapshot.portfolio_pnl >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {data.finance_snapshot.portfolio_pnl >= 0 ? "+" : "-"}₹
                {Math.round(Math.abs(data.finance_snapshot.portfolio_pnl)).toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500">Net Worth</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">
                ₹{Math.round(data.finance_snapshot.net_worth).toLocaleString("en-IN")}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* XP Bar Distribution */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-[#0b1120]">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold">XP Output Breakdown ({period})</h3>
          <span className="flex items-center gap-1.5 text-xs text-slate-500">
            <Dumbbell className="h-3.5 w-3.5" />
            {current.fitness_sessions} workouts · {current.workout_volume_kg.toLocaleString()} kg · {current.distance_km} km
          </span>
        </div>

        <div className="grid h-44 grid-cols-7 items-end gap-2">
          {series.map((bar) => {
            const hPct = Math.max(6, Math.round((bar.xp / maxXp) * 100));
            return (
              <div key={bar.label} className="flex h-full flex-col items-center justify-end gap-1.5">
                <span className="font-mono text-[10px] text-slate-500">{bar.xp}</span>
                <div className="flex w-full flex-1 items-end rounded-t-lg bg-slate-100 p-0.5 dark:bg-slate-900">
                  <div
                    className="w-full rounded-t-md bg-gradient-to-t from-sky-600 to-cyan-400 transition-all"
                    style={{ height: `${hPct}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] text-slate-500">{bar.label}</span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
