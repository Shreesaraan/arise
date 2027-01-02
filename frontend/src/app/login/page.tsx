"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";
import EnterpriseAuthShell from "@/components/EnterpriseAuthShell";
import { emailLogin, getGoogleOAuthUrl, googlePreviewLogin } from "@/lib/api";
import { runWithOverlay } from "@/lib/loadingBus";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [showGmailPrompt, setShowGmailPrompt] = useState(false);
  const [gmailPreviewInput, setGmailPreviewInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const err = new URLSearchParams(window.location.search).get("error");
    if (err) setErrorMsg(err);
    const apiBase = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
    fetch(`${apiBase}/health`).catch(() => {});
  }, []);

  const supabaseReady = isSupabaseConfigured();

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (supabaseReady) {
        const supabase = createClient();
        const { error } = await runWithOverlay(
          "Signing in...",
          () =>
            supabase.auth.signInWithPassword({
              email: cleanEmail,
              password,
            }),
          `sb-login:${cleanEmail}`
        );
        if (!error) {
          document.cookie = "arise_session_token=; path=/; max-age=0";
          document.cookie = "arise_dev_email=; path=/; max-age=0";
          router.push("/");
          router.refresh();
          return;
        }
        // Fall back to ARISE backend credential verification (e.g. accounts created/reset via ARISE auth)
        try {
          const res = await emailLogin({ email: cleanEmail, password });
          document.cookie = `arise_session_token=${encodeURIComponent(
            res.access_token
          )}; path=/; max-age=1209600; SameSite=Lax`;
          document.cookie = "arise_dev_email=; path=/; max-age=0";
          router.push("/");
          router.refresh();
          return;
        } catch {
          throw new Error(error.message);
        }
      }
      const res = await emailLogin({ email: cleanEmail, password });
      document.cookie = `arise_session_token=${encodeURIComponent(
        res.access_token
      )}; path=/; max-age=1209600; SameSite=Lax`;
      document.cookie = "arise_dev_email=; path=/; max-age=0";
      router.push("/");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Invalid email or password.");
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleLogin() {
    setErrorMsg(null);
    setOauthLoading(true);
    try {
      if (supabaseReady) {
        const supabase = createClient();
        const { error } = await runWithOverlay(
          "Connecting Google Sign-In...",
          () =>
            supabase.auth.signInWithOAuth({
              provider: "google",
              options: {
                redirectTo: `${window.location.origin}/auth/callback`,
                queryParams: { access_type: "offline", prompt: "select_account" },
              },
            }),
          "sb-google-login"
        );
        if (error) throw new Error(error.message);
        return;
      }

      const oauth = await getGoogleOAuthUrl();
      if (oauth.configured && oauth.authorize_url) {
        window.location.href = oauth.authorize_url;
        return;
      }

      if (oauth.local_preview_allowed) {
        setShowGmailPrompt(true);
        setOauthLoading(false);
        return;
      }

      setErrorMsg("Google OAuth client credentials are not configured on the server.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Google login failed.");
    } finally {
      setOauthLoading(false);
    }
  }

  async function handleGmailPreviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setOauthLoading(true);
    try {
      const res = await googlePreviewLogin({ email: gmailPreviewInput.trim().toLowerCase() });
      document.cookie = `arise_session_token=${encodeURIComponent(
        res.access_token
      )}; path=/; max-age=1209600; SameSite=Lax`;
      document.cookie = "arise_dev_email=; path=/; max-age=0";
      router.push("/");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not sign in with Gmail.");
    } finally {
      setOauthLoading(false);
    }
  }

  return (
    <EnterpriseAuthShell
      title="Welcome back"
      subtitle="Sign in to your ARISE account to continue your daily progression."
    >
      {errorMsg && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleEmailLogin} className="space-y-4">
        <label className="block text-xs">
          <span className="font-medium text-slate-300">Email Address</span>
          <div className="relative mt-1.5">
            <Mail className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@gmail.com"
              className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
            />
          </div>
        </label>

        <label className="block text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-300">Password</span>
            <Link
              href="/forgot-password"
              className="text-[11px] font-medium text-sky-400 hover:text-sky-300"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative mt-1.5">
            <Lock className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
            <input
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-10 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute top-2.5 right-3 cursor-pointer p-0.5 text-slate-400 hover:text-slate-200"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </label>

        <button
          type="submit"
          disabled={loading}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span>{loading ? "Signing in..." : "Sign in"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-slate-800" />
        <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
          OR
        </span>
        <div className="h-px flex-1 bg-slate-800" />
      </div>

      <button
        type="button"
        onClick={handleGoogleLogin}
        disabled={oauthLoading}
        className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900/70 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:bg-slate-800 disabled:opacity-50"
      >
        <span>{oauthLoading ? "Connecting Google..." : "Continue with Google / Gmail"}</span>
      </button>

      {showGmailPrompt && (
        <form
          onSubmit={handleGmailPreviewSubmit}
          className="mt-3 space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs"
        >
          <p className="font-medium text-sky-300">
            Gmail Sign-In (Preview Mode)
          </p>
          <div className="flex gap-2">
            <input
              type="email"
              required
              value={gmailPreviewInput}
              onChange={(e) => setGmailPreviewInput(e.target.value)}
              placeholder="yourname@gmail.com"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={oauthLoading}
              className="cursor-pointer rounded-lg bg-sky-600 px-3.5 py-2 font-semibold text-white hover:bg-sky-500"
            >
              Continue
            </button>
          </div>
          <p className="text-[10px] text-slate-400">
            For live Google OAuth popup without this prompt, configure{" "}
            <code className="font-mono">GOOGLE_CLIENT_ID</code> &amp;{" "}
            <code className="font-mono">GOOGLE_CLIENT_SECRET</code> in backend{" "}
            <code className="font-mono">.env</code> (or Supabase keys in{" "}
            <code className="font-mono">.env.local</code>).
          </p>
        </form>
      )}

      <p className="mt-6 text-center text-xs text-slate-400">
        New to ARISE?{" "}
        <Link href="/signup" className="font-semibold text-sky-400 hover:text-sky-300">
          Create an account
        </Link>
      </p>
    </EnterpriseAuthShell>
  );
}
