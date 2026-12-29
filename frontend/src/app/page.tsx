"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import DashboardAuthShell from "@/components/DashboardAuthShell";

interface AuthState {
  email: string;
  displayName: string;
  accessToken: string;
}

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

function decodeJwtEmail(token: string): { email: string; name: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const jsonStr = decodeURIComponent(
      Array.from(atob(padded), (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, "0")}`).join("")
    );
    const payload = JSON.parse(jsonStr);
    const email = typeof payload.email === "string" ? payload.email : "";
    const metaName =
      typeof payload?.user_metadata?.full_name === "string"
        ? payload.user_metadata.full_name
        : "";
    if (!email) return null;
    return {
      email,
      name: metaName || email.split("@")[0].replace(/[._]/g, " "),
    };
  } catch {
    return null;
  }
}

export default function HomePage() {
  const router = useRouter();
  const [auth, setAuth] = useState<AuthState | null>(null);

  useEffect(() => {
    let active = true;

    async function resolveAuth() {
      const sessionToken = getCookie("arise_session_token");
      if (sessionToken) {
        const decoded = decodeJwtEmail(sessionToken);
        if (decoded) {
          if (active) {
            setAuth({
              email: decoded.email,
              displayName: decoded.name,
              accessToken: sessionToken,
            });
          }
          return;
        }
      }

      if (!isSupabaseConfigured()) {
        const devEmail = getCookie("arise_dev_email");
        if (!devEmail) {
          router.replace("/login");
          return;
        }
        const displayName = devEmail.split("@")[0].replace(/[._]/g, " ");
        if (active) {
          setAuth({
            email: devEmail,
            displayName,
            accessToken: `local-dev:${devEmail}`,
          });
        }
        return;
      }

      const supabase = createClient();
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code");

      let {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session && code) {
        const exchanged = await supabase.auth.exchangeCodeForSession(code);
        session = exchanged.data.session;
      }

      if (!session) {
        router.replace("/login");
        return;
      }

      if (code) {
        params.delete("code");
        const cleanQs = params.toString();
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${cleanQs ? `?${cleanQs}` : ""}`
        );
      }

      const meta = session.user.user_metadata as Record<string, unknown> | undefined;
      const displayName =
        (typeof meta?.full_name === "string" && meta.full_name) ||
        (typeof meta?.name === "string" && meta.name) ||
        session.user.email?.split("@")[0] ||
        "Hunter";

      if (active) {
        setAuth({
          email: session.user.email ?? "",
          displayName,
          accessToken: session.access_token,
        });
      }
    }

    resolveAuth();
    return () => {
      active = false;
    };
  }, [router]);

  if (!auth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#050811] text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
          <p className="font-mono text-xs tracking-wider text-slate-400">
            INITIALIZING ARISE...
          </p>
        </div>
      </div>
    );
  }

  return (
    <DashboardAuthShell
      initialEmail={auth.email}
      initialDisplayName={auth.displayName}
      accessToken={auth.accessToken}
    />
  );
}
