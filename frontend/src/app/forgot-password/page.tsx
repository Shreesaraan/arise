"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound, Lock, Mail } from "lucide-react";
import EnterpriseAuthShell from "@/components/EnterpriseAuthShell";
import { forgotPasswordRequest, resetPasswordConfirm } from "@/lib/api";
import { runWithOverlay } from "@/lib/loadingBus";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<"request" | "reset">("request");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const supabaseReady = isSupabaseConfigured();

  async function handleRequestReset(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (supabaseReady) {
        const supabase = createClient();
        if (supabase) {
          const { error } = await runWithOverlay(
            "Sending reset instructions...",
            () =>
              supabase.auth.resetPasswordForEmail(cleanEmail, {
                redirectTo: `${window.location.origin}/auth/callback`,
              }),
            `sb-reset:${cleanEmail}`
          );
          if (!error) {
            setInfoMsg("A password reset link has been sent to your email address.");
            setLoading(false);
            return;
          }
        }
      }

      const res = await forgotPasswordRequest(cleanEmail);
      setInfoMsg(
        res.dev_reset_code
          ? `${res.message} Verification code: ${res.dev_reset_code}`
          : res.message
      );
      setStep("reset");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to initiate password reset.");
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmReset(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      await resetPasswordConfirm({
        email: email.trim().toLowerCase(),
        code: code.trim(),
        new_password: newPassword,
      });
      setInfoMsg("Password updated! Redirecting to Sign in...");
      setTimeout(() => {
        router.push("/login");
      }, 1000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Invalid or expired code.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <EnterpriseAuthShell
      title="Reset your password"
      subtitle="Recover access to your ARISE account in two quick steps."
    >
      {errorMsg && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {infoMsg && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{infoMsg}</span>
        </div>
      )}

      {step === "request" ? (
        <form onSubmit={handleRequestReset} className="space-y-4">
          <label className="block text-xs">
            <span className="font-medium text-slate-300">Registered Email</span>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@gmail.com"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
              />
            </div>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full cursor-pointer items-center justify-center rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
          >
            {loading ? "Sending code..." : "Send Reset Code"}
          </button>
        </form>
      ) : (
        <form onSubmit={handleConfirmReset} className="space-y-4">
          <label className="block text-xs">
            <span className="font-medium text-slate-300">6-Digit Verification Code</span>
            <div className="relative mt-1.5">
              <KeyRound className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter verification code"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-3.5 pl-10 font-mono text-sm text-white outline-none transition focus:border-sky-500"
              />
            </div>
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-300">New Password</span>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
              />
            </div>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full cursor-pointer items-center justify-center rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
          >
            {loading ? "Updating Password..." : "Update Password"}
          </button>
        </form>
      )}

      <div className="mt-6 text-center">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-sky-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Sign in
        </Link>
      </div>
    </EnterpriseAuthShell>
  );
}
