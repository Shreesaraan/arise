import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | null = null;

function getSupabasePublicKey(): string {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ""
  );
}

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = getSupabasePublicKey();
  return (
    url.startsWith("https://") &&
    !url.includes("YOUR_PROJECT_REF") &&
    key.length > 20 &&
    !key.includes("your-supabase")
  );
}

export function createClient(): SupabaseClient {
  if (typeof window !== "undefined" && browserClient) {
    return browserClient;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
  const key = getSupabasePublicKey() || "placeholder-anon-key";
  const client = createSupabaseClient(url, key, {
    auth: {
      flowType: "implicit",
      detectSessionInUrl: typeof window !== "undefined",
      persistSession: true,
      autoRefreshToken: typeof window !== "undefined",
    },
  });
  if (typeof window !== "undefined") {
    browserClient = client;
  }
  return client;
}
