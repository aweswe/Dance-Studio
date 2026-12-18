"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * Forwards Supabase implicit hash-fragment callbacks (`#access_token=...` or `#error=...`)
 * that land on `/` (Site URL fallback) or `/login` directly to `/auth/confirm`
 * while preserving the hash fragment.
 */
export function AuthFragmentCatcher() {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (pathname === "/auth/confirm") return;
    const hash = window.location.hash;
    if (!hash || hash.length < 2) return;

    const params = new URLSearchParams(hash.slice(1));
    const hasAuthFragment =
      params.has("access_token") ||
      params.has("error_code") ||
      (params.has("error") && params.has("error_description"));

    if (hasAuthFragment) {
      const nextParam =
        pathname === "/admin-login" ? "?next=%2Fadmin-login%3Fmode%3Dreset-password" : "";
      router.replace(`/auth/confirm${nextParam}${hash}`);
    }
  }, [pathname, router]);

  return null;
}
