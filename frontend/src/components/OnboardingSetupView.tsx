"use client";

import { useEffect, useState } from "react";
import { Calendar, CheckCircle2, MapPin, ShieldCheck, UserCheck, XCircle } from "lucide-react";
import { AuthHydration, checkUserIdAvailability, completeOnboarding } from "@/lib/api";
import { INDIAN_CITIES } from "@/lib/constants";

interface OnboardingSetupViewProps {
  accessToken: string;
  email: string;
  defaultName: string;
  onCompleted: (hydration: AuthHydration) => void;
}

export default function OnboardingSetupView({
  accessToken,
  email,
  defaultName,
  onCompleted,
}: OnboardingSetupViewProps) {
  const [name, setName] = useState(defaultName);
  const [userIdTag, setUserIdTag] = useState("");
  const [dob, setDob] = useState("");
  const [city, setCity] = useState("Chennai");
  const [uidStatus, setUidStatus] = useState<{
    checking: boolean;
    available: boolean | null;
    reason: string | null;
  }>({ checking: false, available: null, reason: null });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const clean = userIdTag.trim().toLowerCase();
    if (!clean) {
      setUidStatus({ checking: false, available: null, reason: null });
      return;
    }
    if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
      setUidStatus({
        checking: false,
        available: false,
        reason: "Use 3–24 letters, numbers, or underscore (_)",
      });
      return;
    }

    const timer = setTimeout(async () => {
      setUidStatus({ checking: true, available: null, reason: null });
      try {
        const res = await checkUserIdAvailability(accessToken, clean);
        setUidStatus({
          checking: false,
          available: res.available,
          reason: res.reason,
        });
      } catch {
        setUidStatus({ checking: false, available: null, reason: null });
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [userIdTag, accessToken]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!uidStatus.available) {
      setError("Choose a valid, unique User ID before continuing.");
      return;
    }
    setSubmitting(true);
    try {
      const hydration = await completeOnboarding(accessToken, {
        name: name.trim(),
        user_id_tag: userIdTag.trim().toLowerCase(),
        dob,
        city,
      });
      onCompleted(hydration);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile setup.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 dark:bg-[#050811]">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.12),_transparent_45%)]" />
      <section className="relative w-full max-w-lg rounded-2xl border border-slate-200/80 bg-white/95 p-6 shadow-2xl dark:border-slate-800/80 dark:bg-[#0b1120]/95 sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.png"
              alt="ARISE Logo"
              className="h-9 w-9 rounded-xl border border-slate-200/40 object-cover"
            />
            <div>
              <p className="text-[11px] font-medium tracking-widest text-sky-500 uppercase">
                First-Time Profile Setup
              </p>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                Initialize your ARISE Hunter ID
              </h1>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="h-3 w-3" />
            Free Access
          </span>
        </div>

        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Account: <strong className="text-slate-700 dark:text-slate-200">{email}</strong>.
          Only one unique User ID is permitted per account.
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <label className="block text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Full Name</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kavin Sundaram"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Unique User ID (1 per Gmail)
            </span>
            <div className="relative mt-1.5">
              <input
                type="text"
                required
                value={userIdTag}
                onChange={(e) => setUserIdTag(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                placeholder="e.g. kavin_chennai"
                maxLength={24}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-9 pl-3.5 font-mono text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
              />
              <span className="absolute top-2.5 right-3">
                {uidStatus.available === true && (
                  <CheckCircle2 className="h-4.5 w-4.5 text-emerald-500" />
                )}
                {uidStatus.available === false && (
                  <XCircle className="h-4.5 w-4.5 text-rose-500" />
                )}
              </span>
            </div>
            {uidStatus.checking && (
              <p className="mt-1 text-[11px] text-slate-400">Checking availability...</p>
            )}
            {uidStatus.reason && (
              <p className="mt-1 text-[11px] text-rose-500">{uidStatus.reason}</p>
            )}
            {uidStatus.available && (
              <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                @{userIdTag} is available and will bind permanently to {email}.
              </p>
            )}
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                <Calendar className="h-3.5 w-3.5 text-sky-500" />
                Date of Birth
              </span>
              <input
                type="date"
                required
                value={dob}
                max={new Date().toISOString().split("T")[0]}
                onChange={(e) => setDob(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
              />
            </label>

            <label className="block text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                <MapPin className="h-3.5 w-3.5 text-sky-500" />
                City
              </span>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-white"
              >
                {INDIAN_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting || !uidStatus.available}
            className="mt-2 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <UserCheck className="h-4 w-4" />
            <span>{submitting ? "Initializing Profile..." : "Complete Setup & Enter ARISE"}</span>
          </button>
        </form>
      </section>
    </main>
  );
}
