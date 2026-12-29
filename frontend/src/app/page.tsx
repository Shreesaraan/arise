import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  createServerSupabase,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import DashboardAuthShell from "@/components/DashboardAuthShell";

function decodeJwtEmail(token: string): { email: string; name: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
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

export default async function HomePage() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get("arise_session_token")?.value;
  if (sessionToken) {
    const decoded = decodeJwtEmail(decodeURIComponent(sessionToken));
    if (decoded) {
      return (
        <DashboardAuthShell
          initialEmail={decoded.email}
          initialDisplayName={decoded.name}
          accessToken={decodeURIComponent(sessionToken)}
        />
      );
    }
  }

  if (!isServerSupabaseConfigured()) {
    const rawDevEmail = cookieStore.get("arise_dev_email")?.value;
    if (!rawDevEmail) {
      redirect("/login");
    }
    const devEmail = decodeURIComponent(rawDevEmail);
    const displayName = devEmail.split("@")[0].replace(/[._]/g, " ");
    return (
      <DashboardAuthShell
        initialEmail={devEmail}
        initialDisplayName={displayName}
        accessToken={`local-dev:${devEmail}`}
      />
    );
  }

  const supabase = await createServerSupabase();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    redirect("/login");
  }

  const meta = session.user.user_metadata as Record<string, unknown> | undefined;
  const displayName =
    (typeof meta?.full_name === "string" && meta.full_name) ||
    (typeof meta?.name === "string" && meta.name) ||
    session.user.email?.split("@")[0] ||
    "Hunter";

  return (
    <DashboardAuthShell
      initialEmail={session.user.email ?? ""}
      initialDisplayName={displayName}
      accessToken={session.access_token}
    />
  );
}
