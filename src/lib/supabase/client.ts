import { createBrowserClient } from "@supabase/ssr";
import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import type { Database } from "./types";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder-project.supabase.co";
const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-anon-key-for-build-prerendering";

export function createClient() {
  return createBrowserClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY);
}

/**
 * Stateless implicit-flow browser client for dispatching password-recovery and
 * email-OTP emails without embedding a single-browser PKCE `code_verifier`
 * requirement. Verification links and 6-digit OTPs then work reliably across
 * any browser, device, or email webview via `/auth/confirm` (`verifyOtp`).
 */
export function createImplicitAuthClient() {
  return createSupabaseJsClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      flowType: "implicit",
      storageKey: "rhythmzz-implicit-dispatch",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
