"use client";

import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { resolvePostLoginDestination } from "@/actions/profile";
import { ACADEMY } from "@/lib/utils/constants";
import { ArrowRight, CheckCircle2, KeyRound, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";

const VALID_OTP_TYPES = new Set<string>([
  "recovery",
  "email",
  "signup",
  "magiclink",
  "invite",
  "email_change",
]);

function sanitizeNext(nextRaw: string | null): string | null {
  if (!nextRaw) return null;
  if (nextRaw.startsWith("/") && !nextRaw.startsWith("//")) return nextRaw;
  return null;
}

function getCopyForType(otpType: string | null) {
  switch (otpType) {
    case "recovery":
      return {
        eyebrow: "Password Recovery",
        title: "Reset your password",
        description:
          "Click below to verify your reset request and choose a new password for your Rhythmzz Academy account.",
        cta: "Verify & Set New Password",
      };
    case "invite":
      return {
        eyebrow: "Portal Invitation",
        title: "Accept your invite",
        description:
          "Confirm your invitation to activate your Rhythmzz Academy portal account and set your password.",
        cta: "Accept Invite & Continue",
      };
    case "email_change":
      return {
        eyebrow: "Email Update",
        title: "Confirm new email",
        description:
          "Click below to confirm this email address for your Rhythmzz Academy portal account.",
        cta: "Confirm Email Change",
      };
    default:
      return {
        eyebrow: "Rhythmzz Portal Verification",
        title: "Verify your email",
        description:
          "Click below to confirm your verification link and continue into your Rhythmzz Academy portal.",
        cta: "Verify & Continue",
      };
  }
}

const emptySubscribe = () => () => {};

function ConfirmContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const tokenHash = searchParams.get("token_hash") || searchParams.get("token");
  const rawType = searchParams.get("type");
  const code = searchParams.get("code");
  const safeNext = sanitizeNext(searchParams.get("next"));
  const urlError = searchParams.get("error_description") || searchParams.get("error");

  const [hashParams, setHashParams] = useState<{
    accessToken: string | null;
    refreshToken: string | null;
    type: string | null;
    errorDescription: string | null;
  }>({
    accessToken: null,
    refreshToken: null,
    type: null,
    errorDescription: null,
  });

  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState(urlError || "");
  const [successMsg, setSuccessMsg] = useState("");
  const autoExchangedRef = useRef(false);

  const effectiveType = rawType || hashParams.type;
  const copy = getCopyForType(effectiveType);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;
    const rawHash = window.location.hash.replace(/^#/, "");
    if (!rawHash) return;
    const hp = new URLSearchParams(rawHash);
    const accessToken = hp.get("access_token");
    const refreshToken = hp.get("refresh_token");
    const type = hp.get("type");
    const errDesc = hp.get("error_description") || hp.get("error");

    Promise.resolve().then(() => {
      if (!active) return;
      setHashParams({
        accessToken,
        refreshToken,
        type,
        errorDescription: errDesc,
      });
      if (errDesc) {
        setErrorMsg(errDesc);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function routeAfterVerification(resolvedType: string | null) {
    const resolved = await resolvePostLoginDestination();

    if (resolvedType === "recovery" || resolvedType === "invite") {
      if (safeNext) {
        router.replace(safeNext);
        router.refresh();
        return;
      }
      const base = resolved.role === "admin" || resolved.role === "instructor" ? "/admin-login" : "/login";
      router.replace(`${base}?mode=reset-password`);
      router.refresh();
      return;
    }

    if (resolvedType === "email_change") {
      setSuccessMsg("Your email address has been updated! Redirecting to your portal…");
      setTimeout(() => {
        router.replace(safeNext || resolved.destination);
        router.refresh();
      }, 900);
      return;
    }

    if (safeNext) {
      router.replace(safeNext);
      router.refresh();
      return;
    }

    if (resolved.role === "student" && resolved.needsPhone) {
      router.replace("/login?step=phone");
      router.refresh();
      return;
    }

    router.replace(resolved.destination);
    router.refresh();
  }

  // If OAuth / PKCE `?code=...` arrived directly here, wait for browser client init first so we never double-exchange
  useEffect(() => {
    if (!code || tokenHash || autoExchangedRef.current) return;
    autoExchangedRef.current = true;
    let active = true;

    async function exchangeCode() {
      setVerifying(true);
      setErrorMsg("");
      try {
        const { data: userData } = await supabase.auth.getUser();
        if (!active) return;
        if (userData?.user) {
          await routeAfterVerification(rawType);
          return;
        }
        const { error } = await supabase.auth.exchangeCodeForSession(code!);
        if (error) throw error;
        if (!active) return;
        await routeAfterVerification(rawType);
      } catch (err) {
        if (!active) return;
        const raw = err instanceof Error ? err.message : "Could not verify link.";
        if (raw.toLowerCase().includes("code verifier")) {
          setErrorMsg(
            "This verification link was opened in a different browser or session than where it was requested. Please use the email OTP code or request a fresh link here.",
          );
        } else {
          setErrorMsg(raw);
        }
        setVerifying(false);
      }
    }

    exchangeCode();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, tokenHash]);

  async function handleConfirmClick() {
    setErrorMsg("");
    setVerifying(true);
    try {
      if (tokenHash) {
        const otpType: EmailOtpType =
          effectiveType && VALID_OTP_TYPES.has(effectiveType)
            ? (effectiveType as EmailOtpType)
            : "recovery";

        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: otpType,
        });
        if (error) throw error;
        await routeAfterVerification(otpType);
        return;
      }

      if (hashParams.accessToken && hashParams.refreshToken) {
        const { error } = await supabase.auth.setSession({
          access_token: hashParams.accessToken,
          refresh_token: hashParams.refreshToken,
        });
        if (error) throw error;
        await routeAfterVerification(effectiveType);
        return;
      }

      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) throw error;
        await routeAfterVerification(effectiveType);
        return;
      }

      throw new Error("Verification token is missing or invalid. Please request a fresh link or use the email OTP code.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Verification link expired or invalid.";
      if (msg.toLowerCase().includes("expired") || msg.toLowerCase().includes("invalid")) {
        setErrorMsg(
          "This verification link has expired or was already used. Please request a fresh reset code or link.",
        );
      } else {
        setErrorMsg(msg);
      }
      setVerifying(false);
    }
  }

  const hasToken = Boolean(tokenHash || code || (hashParams.accessToken && hashParams.refreshToken));
  const retryHref =
    safeNext?.startsWith("/admin-login")
      ? "/admin-login?mode=forgot"
      : effectiveType === "recovery"
        ? "/login?mode=forgot"
        : "/login";

  return (
    <AuthShell
      eyebrow={copy.eyebrow}
      title={copy.title}
      footer={
        <>
          {ACADEMY.name}
          <br />
          Need help? Contact Neredmet desk on WhatsApp ({ACADEMY.phoneDisplay}).
        </>
      }
    >
      {successMsg ? (
        <div className="space-y-4 text-center py-2">
          <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto text-emerald-700">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <p className="text-sm font-medium text-ink">{successMsg}</p>
        </div>
      ) : errorMsg ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-red-50 border border-red-200 p-4 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-danger shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink">Link could not be verified</p>
              <p className="text-xs text-danger leading-relaxed">{errorMsg}</p>
            </div>
          </div>

          <Link
            href={retryHref}
            className="w-full min-h-11 rounded-md bg-bl hover:bg-bl-hover text-ink-inv font-semibold text-sm flex items-center justify-center gap-2 transition-colors px-4"
          >
            <KeyRound className="w-4 h-4" /> Request Fresh Code or Link <ArrowRight className="w-3.5 h-3.5" />
          </Link>

          <Link
            href="/login"
            className="block text-center text-xs text-ink-3 hover:text-ink py-1"
          >
            &larr; Back to Portal Sign In
          </Link>
        </div>
      ) : !hasToken ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-canvas-muted border border-line p-4 text-xs text-ink-2 leading-relaxed">
            No active verification token was found in this URL. If you already requested a code, you can enter the OTP code directly on the sign-in page.
          </div>
          <Link
            href="/login?mode=forgot"
            className="w-full min-h-11 rounded-md bg-bl hover:bg-bl-hover text-ink-inv font-semibold text-sm flex items-center justify-center gap-2 transition-colors px-4"
          >
            Go to Password Reset <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      ) : (
        <div className="space-y-5" data-hydrated={isHydrated ? "true" : "false"}>
          <div className="rounded-lg bg-canvas-muted border border-line p-4 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-bl shrink-0 mt-0.5" />
            <p className="text-xs text-ink-2 leading-relaxed">{copy.description}</p>
          </div>

          <Button
            type="button"
            onClick={handleConfirmClick}
            disabled={verifying}
            isLoading={verifying}
            className="w-full"
          >
            {verifying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Verifying…
              </>
            ) : (
              <>
                {copy.cta} <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </Button>

          <p className="text-[11px] text-ink-3 text-center">
            This extra step protects your single-use link from automated email security scanners.
          </p>
        </div>
      )}
    </AuthShell>
  );
}

export default function AuthConfirmPage() {
  return (
    <Suspense
      fallback={
        <AuthShell eyebrow="Rhythmzz Portal Verification" title="Verify your email">
          <p className="text-sm text-ink-2">Loading verification…</p>
        </AuthShell>
      }
    >
      <ConfirmContent />
    </Suspense>
  );
}
