"use client";

import { ReactNode } from "react";
import { ShieldCheck, Sparkles, TrendingUp, Users } from "lucide-react";

interface EnterpriseAuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export default function EnterpriseAuthShell({
  title,
  subtitle,
  children,
}: EnterpriseAuthShellProps) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 px-4 py-8 text-slate-100">
      {/* Subtle enterprise ambient lighting */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_15%,rgba(14,165,233,0.16),transparent_42%),radial-gradient(circle_at_85%_85%,rgba(99,102,241,0.16),transparent_45%)]" />

      <div className="relative z-10 grid w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-800/80 bg-[#0b1120]/90 shadow-2xl backdrop-blur-xl lg:grid-cols-12">
        {/* Left Brand / Positioning Column */}
        <aside className="hidden flex-col justify-between border-r border-slate-800/80 bg-gradient-to-b from-[#0f172a] to-[#070b14] p-8 lg:col-span-5 lg:flex">
          <div>
            <div className="flex items-center gap-3">
              <img
                src="/logo.png"
                alt="ARISE Logo"
                className="h-10 w-10 rounded-xl border border-sky-400/30 object-cover shadow-lg shadow-sky-500/15"
              />
              <div>
                <h1 className="text-base font-bold tracking-[0.2em] text-white">
                  ARISE
                </h1>
                <p className="font-mono text-[10px] tracking-[0.18em] text-sky-400 uppercase">
                  Build · Evolve · Ascend
                </p>
              </div>
            </div>

            <div className="mt-10 space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 font-mono text-[10px] tracking-wider text-sky-300 uppercase">
                <Sparkles className="h-3 w-3" />
                Free Forever Access
              </span>
              <h2 className="text-2xl font-semibold leading-snug text-white">
                Turn daily discipline into measurable evolution.
              </h2>
              <p className="text-xs leading-relaxed text-slate-400">
                Track habits, Strava workouts, real-world investment portfolios, and deep work — unified in one synced workspace across all your devices.
              </p>
            </div>
          </div>

          <div className="space-y-3 border-t border-slate-800/80 pt-6 text-xs text-slate-300">
            <div className="flex items-center gap-2.5">
              <TrendingUp className="h-4 w-4 shrink-0 text-sky-400" />
              <span>6 Seasonal Ranks · 3-Month Evolution Cycles</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Users className="h-4 w-4 shrink-0 text-indigo-400" />
              <span>Friend Rivals · Daily Momentum &amp; Growth Web</span>
            </div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>Encrypted multi-device sync · Unique Hunter ID</span>
            </div>
          </div>
        </aside>

        {/* Right Form Column */}
        <section className="p-6 sm:p-8 lg:col-span-7">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <img
              src="/logo.png"
              alt="ARISE Logo"
              className="h-9 w-9 rounded-xl border border-sky-400/30 object-cover"
            />
            <div>
              <span className="text-sm font-bold tracking-[0.18em] text-white">
                ARISE
              </span>
              <p className="font-mono text-[10px] tracking-widest text-sky-400 uppercase">
                Build · Evolve · Ascend
              </p>
            </div>
          </div>

          <h2 className="text-xl font-semibold tracking-tight text-white">
            {title}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {subtitle}
          </p>

          <div className="mt-6">{children}</div>
        </section>
      </div>
    </main>
  );
}
