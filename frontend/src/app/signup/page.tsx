"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, User } from "lucide-react";
import EnterpriseAuthShell from "@/components/EnterpriseAuthShell";
import { emailSignup, getGoogleOAuthUrl, googlePreviewLogin } from "@/lib/api";
import { runWithOverlay } from "@/lib/loadingBus";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";

export default function SignupPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [showGmailPrompt, setShowGmailPrompt] = useState(false);
  const [gmailPreviewInput, setGmailPreviewInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const supabaseReady = isSupabaseConfigured();

  async function handleGoogleSignup() {
    setErrorMsg(null);
    setOauthLoading(true);
    try {
      if (supabaseReady) {
        const supabase = createClient();
        const { error } = await runWithOverlay(
          "Connecting Google Sign-Up...",
          () =>
            supabase.auth.signInWithOAuth({
              provider: "google",
              options: {
                redirectTo: `${window.location.origin}/auth/callback`,
                queryParams: { access_type: "offline", prompt: "select_account" },
              },
            }),
          "sb-google-signup"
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
      setErrorMsg(err instanceof Error ? err.message : "Google signup failed.");
    } finally {
      setOauthLoading(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (supabaseReady) {
        const supabase = createClient();
        if (supabase) {
          const { data, error } = await runWithOverlay(
            "Creating account...",
            () =>
              supabase.auth.signUp({
                email: cleanEmail,
                password,
                options: {
                  data: { full_name: fullName.trim() },
                  emailRedirectTo: `${window.location.origin}/auth/callback`,
                },
              }),
            `sb-signup:${cleanEmail}`
          );
          if (error) throw error;
          if (data.session) {
            router.push("/");
            router.refresh();
            return;
          }
          setInfoMsg("Check your inbox to verify your email, then sign in.");
          setLoading(false);
          return;
        }
      }

      const res = await emailSignup({
        email: cleanEmail,
        password,
        full_name: fullName.trim(),
      });
      document.cookie = `arise_session_token=${encodeURIComponent(
        res.access_token
      )}; path=/; max-age=1209600; SameSite=Lax`;
      document.cookie = "arise_dev_email=; path=/; max-age=0";
      router.push("/");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <EnterpriseAuthShell
      title="Create your account"
      subtitle="Join ARISE for free. No subscriptions, no ads — pure progression."
    >
      {errorMsg && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {infoMsg && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {infoMsg}
        </div>
      )}

      <form onSubmit={handleSignup} className="space-y-3.5">
        <label className="block text-xs">
          <span className="font-medium text-slate-300">Full Name</span>
          <div className="relative mt-1.5">
            <User className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Kavin Sundaram"
              className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
            />
          </div>
        </label>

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

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs">
            <span className="font-medium text-slate-300">Password</span>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
              <input
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 8 characters"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-9 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute top-2.5 right-2.5 cursor-pointer p-0.5 text-slate-400"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-300">Confirm Password</span>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-500" />
              <input
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none transition focus:border-sky-500"
              />
            </div>
          </label>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="mt-1 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          <span>{loading ? "Creating account..." : "Create Account"}</span>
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
        onClick={handleGoogleSignup}
        disabled={oauthLoading}
        className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900/70 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:bg-slate-800 disabled:opacity-50"
      >
        <span>{oauthLoading ? "Connecting Google..." : "Continue with Google / Gmail"}</span>
      </button>

      {showGmailPrompt && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setErrorMsg(null);
            setOauthLoading(true);
            try {
              const res = await googlePreviewLogin({
                email: gmailPreviewInput.trim().toLowerCase(),
                full_name: fullName.trim(),
              });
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
          }}
          className="mt-3 space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs"
        >
          <p className="font-medium text-sky-300">Gmail Sign-Up (Preview Mode)</p>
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
        </form>
      )}

      <p className="mt-6 text-center text-xs text-slate-400">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-sky-400 hover:text-sky-300">
          Sign in
        </Link>
      </p>
    </EnterpriseAuthShell>
  );
}
