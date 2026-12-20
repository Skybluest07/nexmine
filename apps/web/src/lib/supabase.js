// Supabase browser client. We use the anon key + a JWT minted by our API
// (which validates Telegram initData server-side). When env vars are not set,
// a safe no-op stub is exported so the app runs cleanly without external keys.
import { createClient } from "@supabase/supabase-js";

const url = String(import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

function isPlaceholderSupabaseUrl(rawUrl) {
  if (!rawUrl) return true;
  try {
    const parsed = new URL(rawUrl);
    if (!/^https?:$/i.test(parsed.protocol)) return true;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "placeholder.supabase.co" ||
      host === "your-project.supabase.co" ||
      host === "your-project-ref.supabase.co" ||
      host === "example.supabase.co" ||
      host.includes("<project")
    );
  } catch {
    return true;
  }
}

const hasSupabaseConfig = Boolean(url && anonKey && !isPlaceholderSupabaseUrl(url));

if (!hasSupabaseConfig) {
  console.warn(
    "[nexmine] Missing or placeholder VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — using no-op Supabase client stub"
  );
}

function createNoopClient() {
  const noopChannel = {
    on() {
      return noopChannel;
    },
    subscribe() {
      return noopChannel;
    },
  };
  return {
    auth: {
      async setSession() {
        return { data: { session: null, user: null }, error: null };
      },
      async getSession() {
        return { data: { session: null }, error: null };
      },
    },
    channel() {
      return noopChannel;
    },
    removeChannel() {},
  };
}

export const supabase = hasSupabaseConfig
  ? createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storageKey: "novamine.auth",
        // We sign in with a custom JWT minted by our API (not email/password)
        detectSessionInUrl: false,
      },
    })
  : createNoopClient();

/**
 * Set the Supabase session using a JWT minted by our backend.
 * The JWT must be signed with the project's JWT secret so RLS can read auth.uid().
 */
export async function setSupabaseSession(accessToken, refreshToken) {
  if (!hasSupabaseConfig) return { session: null, user: null };
  const { data, error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken ?? accessToken, // refresh equals access for now; rotated later
  });
  if (error) throw error;
  return data;
}
