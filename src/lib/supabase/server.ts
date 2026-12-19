// src/lib/supabase/server.ts
// Server-side Supabase helper. Uses secret/service key if provided, otherwise falls back to publishable/anon key.
import { createClient, SupabaseClient } from "@supabase/supabase-js";

let serverClient: SupabaseClient | null = null;

export function getSupabaseUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
}

export function getSupabaseSecretKey(): string | undefined {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export function getSupabasePublishableKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY
  );
}

export function getSupabaseServerKey(): string | undefined {
  return getSupabaseSecretKey() || getSupabasePublishableKey();
}

export function getSupabaseServerClient() {
  if (serverClient) return serverClient;

  const url = getSupabaseUrl();
  const key = getSupabaseServerKey();

  if (!url || !key) {
    // eslint-disable-next-line no-console
    console.warn(
      "Supabase env vars are missing. Provide NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)"
    );
  }

  serverClient = createClient(url as string, key as string, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return serverClient;
}

export default getSupabaseServerClient;
