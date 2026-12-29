"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";

export default function AuthCallbackPage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    async function handleCallback() {
      const params = new URLSearchParams(window.location.search);
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const errParam =
        params.get("error_description") ||
        params.get("error") ||
        hashParams.get("error_description") ||
        hashParams.get("error");
      if (errParam) {
        router.replace(`/login?error=${encodeURIComponent(errParam)}`);
        return;
      }

      const code = params.get("code");
      const next = params.get("next") ?? "/";
      const safeNext = next.startsWith("/") ? next : "/";

      if (!isSupabaseConfigured()) {
        router.replace(`/login?error=${encodeURIComponent("Supabase is not configured")}`);
        return;
      }

      const supabase = createClient();

      // getSession() awaits Supabase client initialization (including detectSessionInUrl PKCE/hash handling)
      let { data, error } = await supabase.auth.getSession();

      if (!data.session && code) {
        const exchanged = await supabase.auth.exchangeCodeForSession(code);
        data = { session: exchanged.data.session };
        error = exchanged.error;
      }

      if (!data.session) {
        // Give any in-flight SIGNED_IN auth state transition a brief moment to settle
        await new Promise((resolve) => setTimeout(resolve, 350));
        const retry = await supabase.auth.getSession();
        data = retry.data;
        if (!error) error = retry.error;
      }

      if (error || !data.session) {
        if (active) {
          router.replace(
            `/login?error=${encodeURIComponent(error?.message || "Authentication callback failed")}`
          );
        }
        return;
      }

      document.cookie = "arise_session_token=; path=/; max-age=0";
      document.cookie = "arise_dev_email=; path=/; max-age=0";
      if (window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      if (active) {
        router.replace(safeNext);
      }
    }

    handleCallback();
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#050811] text-slate-300">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
        <p className="font-mono text-xs tracking-wider text-slate-400">
          COMPLETING SIGN-IN...
        </p>
      </div>
    </div>
  );
}
