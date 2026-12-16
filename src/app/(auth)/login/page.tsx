"use client";

import { Suspense, useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { completeStudentOnboarding, resolvePostLoginDestination } from "@/actions/profile";
import { recordTermsAcceptance } from "@/actions/terms";
import { ACADEMY } from "@/lib/utils/constants";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  LayoutDashboard,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { AuthShell } from "@/components/auth/auth-shell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TermsAcceptanceModal } from "@/components/auth/terms-acceptance-modal";
import { triggerActionLoader, dismissActionLoader } from "@/components/shared/navigation-progress";

type AuthMode = "signin" | "signup" | "otp_login" | "forgot";
type StepState = "main" | "otp_verify" | "reset_password" | "phone_prompt";

const DRAFT_KEY = "rhy_login_draft_v1";

function authErrorFromSearch(params: URLSearchParams): string {
  const err = params.get("error_description") || params.get("error");
  if (!err) return "";
  if (err.toLowerCase().includes("unsupported") || err.toLowerCase().includes("not enabled")) {
    return "Google Sign-In is not enabled in Supabase Auth Providers. Use Email + Password or 6-Digit Email OTP below.";
  }
  return err;
}

function LoginForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();

  const initialModeParam = searchParams.get("mode");
  const initialStepParam = searchParams.get("step");

  const [mode, setMode] = useState<AuthMode>(() => {
    if (initialModeParam === "signup") return "signup";
    if (initialModeParam === "otp") return "otp_login";
    if (initialModeParam === "forgot") return "forgot";
    return "signin";
  });

  const [step, setStep] = useState<StepState>(() => {
    if (initialStepParam === "phone") return "phone_prompt";
    if (initialModeParam === "reset-password" || initialModeParam === "set-password") {
      return "reset_password";
    }
    return "main";
  });

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpFlowType, setOtpFlowType] = useState<"email" | "recovery">("email");
  const [recoverySent, setRecoverySent] = useState(false);

  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [postAcceptAction, setPostAcceptAction] = useState<"none" | "google" | "submit_signup" | "submit_otp">("none");

  const [error, setError] = useState(() => authErrorFromSearch(searchParams));
  const [infoMsg, setInfoMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [redirecting, setRedirecting] = useState(false);

  // Restore draft if user opened /terms?returnTo=/login and returned
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const raw = sessionStorage.getItem(DRAFT_KEY);
        if (raw) {
          const draft = JSON.parse(raw);
          if (draft.email) setEmail(draft.email);
          if (draft.name) setName(draft.name);
          if (draft.phone) setPhone(draft.phone);
          if (draft.mode) setMode(draft.mode);
        }
      } catch {
        // ignore
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Persist draft when email/name/phone changes
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ email, name, phone, mode }));
    } catch {
      // ignore
    }
  }, [email, name, phone, mode]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  // Handle PASSWORD_RECOVERY auth event & existing session checks
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setStep("reset_password");
        setInfoMsg("Verify by entering your new password below.");
      }
    });

    let cancelled = false;

    async function syncSession() {
      const urlMode = searchParams.get("mode");
      const urlStep = searchParams.get("step");

      // Let user finish explicit recovery / password-setup screens cleanly
      if (urlMode === "reset-password" || urlMode === "set-password") {
        setStep("reset_password");
        return;
      }

      const { data } = await supabase.auth.getUser();
      if (cancelled || !data?.user) return;

      if (urlStep === "phone") {
        setStep("phone_prompt");
        return;
      }

      // If arriving from email confirmation link while signing up with draft data, finish saving password/terms/phone
      if (urlMode === "complete-signup") {
        try {
          if (termsAccepted) {
            await recordTermsAcceptance("student");
          }
        } catch {}
      }

      const resolved = await resolvePostLoginDestination();
      if (cancelled) return;

      if (resolved.role === "student" && resolved.needsPhone) {
        setStep("phone_prompt");
        return;
      }

      setRedirecting(true);
      triggerActionLoader("Welcome back · Loading your portal…");
      router.replace(resolved.destination);
    }

    syncSession();
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [supabase, searchParams, router]);

  async function finalizeAuthenticatedNavigation(opts?: {
    recordTerms?: boolean;
    saveNewPassword?: string;
    phoneValue?: string;
    nameValue?: string;
  }) {
    if (opts?.saveNewPassword && opts.saveNewPassword.length >= 6) {
      await supabase.auth.updateUser({ password: opts.saveNewPassword });
    }

    // Resolve role first (handles admins, instructors, and students cleanly)
    let resolved = await resolvePostLoginDestination();

    if (opts?.recordTerms) {
      await recordTermsAcceptance(resolved.role === "instructor" ? "instructor" : "student");
    }

    if (resolved.role !== "admin" && resolved.role !== "instructor" && opts?.phoneValue) {
      const { normalizeIndianPhone } = await import("@/lib/utils/format");
      const cleaned = normalizeIndianPhone(opts.phoneValue);
      if (/^[6-9]\d{9}$/.test(cleaned)) {
        await completeStudentOnboarding(cleaned, opts.nameValue?.trim() || undefined);
        resolved = await resolvePostLoginDestination();
      }
    }

    if (resolved.role === "student" && resolved.needsPhone) {
      setStep("phone_prompt");
      dismissActionLoader();
      setIsLoading(false);
      return;
    }

    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {}

    triggerActionLoader("Signing in · Opening your portal…");
    router.replace(resolved.destination);
    router.refresh();
  }

  // 1. Google OAuth
  async function startGoogleLogin() {
    setError("");
    if (!termsAccepted) {
      setPostAcceptAction("google");
      setTermsModalOpen(true);
      return;
    }
    setOauthLoading(true);
    triggerActionLoader("Connecting to Google…");
    try {
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/api/auth/callback`,
        },
      });
      if (oauthErr) throw oauthErr;
    } catch (err) {
      dismissActionLoader();
      setOauthLoading(false);
      setError(err instanceof Error ? err.message : "Could not connect Google login");
    }
  }

  // 2. Email + Password Sign In
  async function handlePasswordSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError("Enter both your registered email and password.");
      return;
    }
    setIsLoading(true);
    try {
      const { data: signData, error: authErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (authErr) throw authErr;

      const userHasTerms = Boolean(signData.user?.user_metadata?.terms_accepted_at);
      await finalizeAuthenticatedNavigation({
        recordTerms: termsAccepted && !userHasTerms,
      });
    } catch (err) {
      dismissActionLoader();
      setIsLoading(false);
      const raw = err instanceof Error ? err.message : "Could not sign in";
      setError(
        raw.toLowerCase().includes("invalid login")
          ? "Incorrect email or password. Use 'Forgot password?' or sign in via 6-Digit Email OTP if you haven't created a password yet."
          : raw,
      );
    }
  }

  // 3. Send 6-Digit Email OTP (for Signup with Password OR Quick OTP Login)
  async function sendEmailOtpFlow(flowMode: "signup" | "otp_login") {
    setError("");
    setInfoMsg("");
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter a valid email address.");
      return;
    }

    if (flowMode === "signup") {
      if (!name.trim()) {
        setError("Enter full name.");
        return;
      }
      const { normalizeIndianPhone } = await import("@/lib/utils/format");
      if (!/^[6-9]\d{9}$/.test(normalizeIndianPhone(phone))) {
        setError("Enter a valid 10-digit Indian mobile number.");
        return;
      }
      if (newPassword.length < 6) {
        setError("Create a password of at least 6 characters.");
        return;
      }
    }

    if (!termsAccepted) {
      setPostAcceptAction(flowMode === "signup" ? "submit_signup" : "submit_otp");
      setTermsModalOpen(true);
      return;
    }

    setIsLoading(true);
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(
            flowMode === "signup" ? "/login?mode=complete-signup" : "/student",
          )}`,
        },
      });
      if (otpErr) throw otpErr;
      setOtpFlowType("email");
      setOtp("");
      setStep("otp_verify");
      setResendCooldown(45);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send verification code");
    } finally {
      setIsLoading(false);
    }
  }

  // 4. Verify 6-Digit Email OTP
  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setIsLoading(true);
    const cleanEmail = email.trim().toLowerCase();
    try {
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: otp.trim(),
        type: otpFlowType,
      });
      if (verifyErr) throw verifyErr;

      if (otpFlowType === "recovery") {
        setStep("reset_password");
        setInfoMsg("Code verified! Choose your new password below.");
        setIsLoading(false);
        return;
      }

      await finalizeAuthenticatedNavigation({
        recordTerms: termsAccepted,
        saveNewPassword: mode === "signup" ? newPassword : newPassword || undefined,
        phoneValue: phone,
        nameValue: name,
      });
    } catch (err) {
      dismissActionLoader();
      setIsLoading(false);
      setError(err instanceof Error ? err.message : "Invalid or expired verification code.");
    }
  }

  // 5. Forgot Password -> Send Recovery Email / Code
  async function handleSendRecovery(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter your registered email address.");
      return;
    }
    setIsLoading(true);
    try {
      const { error: recErr } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(
          "/login?mode=reset-password",
        )}`,
      });
      if (recErr) throw recErr;
      setRecoverySent(true);
      setInfoMsg(
        `Password reset instructions sent to ${cleanEmail}. Enter the 6-digit recovery code OR click the reset link in your email.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send password reset email");
    } finally {
      setIsLoading(false);
    }
  }

  // 6. Verify Recovery OTP + New Password in one clean submit
  async function handleRecoveryOtpReset(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (otp.trim().length !== 6) {
      setError("Enter the 6-digit recovery code from your email.");
      return;
    }
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setIsLoading(true);
    try {
      const { error: verErr } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: otp.trim(),
        type: "recovery",
      });
      if (verErr) throw verErr;
      await finalizeAuthenticatedNavigation({
        saveNewPassword: newPassword,
        recordTerms: termsAccepted,
      });
    } catch (err) {
      dismissActionLoader();
      setIsLoading(false);
      setError(err instanceof Error ? err.message : "Invalid recovery code or password update failed.");
    }
  }

  // 7. Save New Password after Email Recovery Link landed directly in session
  async function handleSaveNewPassword(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setIsLoading(true);
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updErr) throw updErr;
      await finalizeAuthenticatedNavigation({ recordTerms: termsAccepted });
    } catch (err) {
      dismissActionLoader();
      setIsLoading(false);
      setError(err instanceof Error ? err.message : "Could not save new password.");
    }
  }

  // 8. Save Mandatory Mobile + Terms during phone_prompt
  async function handleSavePhone(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!termsAccepted) {
      setTermsModalOpen(true);
      return;
    }
    setIsLoading(true);

    const { normalizeIndianPhone } = await import("@/lib/utils/format");
    const cleanedPhone = normalizeIndianPhone(phone);
    if (!/^[6-9]\d{9}$/.test(cleanedPhone)) {
      setError("Please enter a valid 10-digit Indian mobile number (e.g. 90529 80859 or +91 90529 80859)");
      setIsLoading(false);
      return;
    }

    try {
      triggerActionLoader("Saving account · Preparing your portal…");
      await recordTermsAcceptance("student");
      const res = await completeStudentOnboarding(cleanedPhone, name.trim() || undefined);
      if (!res.success) {
        throw new Error(res.error || "Failed to save phone number");
      }
      if (newPassword && newPassword.length >= 6) {
        await supabase.auth.updateUser({ password: newPassword });
      }
      router.replace("/student");
      router.refresh();
    } catch (err) {
      dismissActionLoader();
      setError(err instanceof Error ? err.message : "Could not complete registration");
      setIsLoading(false);
    }
  }

  const title =
    step === "phone_prompt"
      ? "Complete your profile"
      : step === "reset_password"
        ? "Set new password"
        : step === "otp_verify"
          ? "Verify email code"
          : mode === "signup"
            ? "Create account"
            : mode === "forgot"
              ? "Reset password"
              : mode === "otp_login"
                ? "Email OTP login"
                : "Portal sign in";

  const eyebrow =
    step === "phone_prompt"
      ? "Mobile & Terms Required"
      : "Student & Instructor Portal";

  const returnToPath = `/login${mode !== "signin" ? `?mode=${mode}` : ""}`;

  return (
    <AuthShell
      eyebrow={eyebrow}
      title={title}
      footer={
        <>
          {ACADEMY.name}
          <br />
          Need help? Contact Neredmet desk on WhatsApp.
        </>
      }
    >
      {redirecting ? (
        <div className="py-8 flex flex-col items-center justify-center text-center gap-3">
          <div className="w-12 h-12 rounded-full bg-bl/10 flex items-center justify-center text-bl">
            <LayoutDashboard className="w-6 h-6 animate-pulse" />
          </div>
          <p className="text-sm font-medium text-ink">Signed in cleanly!</p>
          <p className="text-xs text-ink-3 flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-bl" /> Opening your dashboard…
          </p>
        </div>
      ) : (
        <>
          {step === "main" && (
            <div className="space-y-4">
              {/* Top Mode Switcher */}
              {mode !== "forgot" && (
                <div className="grid grid-cols-3 rounded-lg border border-line bg-canvas-muted p-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("signin");
                      setError("");
                      setInfoMsg("");
                    }}
                    className={`py-2 rounded-md transition-colors cursor-pointer ${
                      mode === "signin" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                    }`}
                  >
                    Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("otp_login");
                      setError("");
                      setInfoMsg("");
                    }}
                    className={`py-2 rounded-md transition-colors cursor-pointer ${
                      mode === "otp_login" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                    }`}
                  >
                    Email OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("signup");
                      setError("");
                      setInfoMsg("");
                    }}
                    className={`py-2 rounded-md transition-colors cursor-pointer ${
                      mode === "signup" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                    }`}
                  >
                    First-Time Setup
                  </button>
                </div>
              )}

              {/* MODE: Password Sign In */}
              {mode === "signin" && (
                <form onSubmit={handlePasswordSignIn} className="space-y-4">
                  <Input
                    type="email"
                    label="Registered Email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-medium text-ink-2">Password</label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode("forgot");
                          setRecoverySent(false);
                          setError("");
                          setInfoMsg("");
                        }}
                        className="text-xs font-semibold text-bl hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        required
                        className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink focus:outline-none focus:border-bl/60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>

                  {/* Mandatory Terms Acceptance control */}
                  <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-ink-2">
                      {termsAccepted ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                          <CheckCircle2 size={14} /> Terms Accepted
                        </span>
                      ) : (
                        <span>First login? Review &amp; accept Terms</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPostAcceptAction("none");
                        setTermsModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
                    >
                      <FileText size={12} /> {termsAccepted ? "View Terms" : "Read & Accept"}
                    </button>
                  </div>

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <Button type="submit" className="w-full" disabled={isLoading || oauthLoading} isLoading={isLoading}>
                    Sign in <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </form>
              )}

              {/* MODE: Quick 6-Digit Email OTP Sign In */}
              {mode === "otp_login" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendEmailOtpFlow("otp_login");
                  }}
                  className="space-y-4"
                >
                  <p className="text-xs text-ink-2">
                    Works for returning Students &amp; Instructors. We&apos;ll send a 6-digit verification code to your email.
                  </p>
                  <Input
                    type="email"
                    label="Registered Email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />

                  <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-ink-2">
                      {termsAccepted ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                          <CheckCircle2 size={14} /> Terms Read &amp; Accepted
                        </span>
                      ) : (
                        <span className="font-medium">Mandatory: Scroll &amp; Accept Terms *</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPostAcceptAction("submit_otp");
                        setTermsModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
                    >
                      <FileText size={12} /> {termsAccepted ? "Review Terms" : "Read & Accept"}
                    </button>
                  </div>

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <Button type="submit" className="w-full" disabled={isLoading || oauthLoading} isLoading={isLoading}>
                    {termsAccepted ? "Send 6-Digit OTP" : "Read Terms & Send OTP"} <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </form>
              )}

              {/* MODE: First-Time Setup / Sign Up (Name, Email, Phone, Create Password, Mandatory Terms) */}
              {mode === "signup" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendEmailOtpFlow("signup");
                  }}
                  className="space-y-3.5"
                >
                  <Input
                    type="text"
                    label="Full Name *"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Student or Instructor full name"
                    required
                  />
                  <Input
                    type="email"
                    label="Email Address *"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                  <div>
                    <label className="text-xs font-medium text-ink-2 mb-1 block">
                      Mobile / WhatsApp Number <span className="text-danger">*</span>
                    </label>
                    <div className="flex items-stretch">
                      <span className="text-sm text-ink-2 bg-canvas-muted px-3 inline-flex items-center border border-line border-r-0 rounded-l-md font-mono">
                        +91
                      </span>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="90529 80859"
                        required
                        className="flex-1 min-h-11 bg-canvas-muted border border-line rounded-r-md px-3.5 text-sm text-ink focus:outline-none focus:border-bl/60"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-ink-2 mb-1 block">Create Password (min. 6 chars) *</label>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Create your portal password"
                        minLength={6}
                        required
                        className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink focus:outline-none focus:border-bl/60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-ink-2">
                      {termsAccepted ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                          <CheckCircle2 size={14} /> Terms Read &amp; Accepted
                        </span>
                      ) : (
                        <span className="font-medium">Mandatory: Read &amp; Accept Terms *</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPostAcceptAction("submit_signup");
                        setTermsModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
                    >
                      <FileText size={12} /> {termsAccepted ? "Review Terms" : "Open Terms"}
                    </button>
                  </div>

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <Button type="submit" className="w-full" disabled={isLoading || oauthLoading} isLoading={isLoading}>
                    {termsAccepted ? "Verify Email with 6-Digit OTP" : "Read Terms & Continue"}{" "}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </form>
              )}

              {/* MODE: Forgot Password */}
              {mode === "forgot" && (
                <div className="space-y-4">
                  <form onSubmit={handleSendRecovery} className="space-y-3.5">
                    <Input
                      type="email"
                      label="Account Email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                    />
                    <Button type="submit" className="w-full" disabled={isLoading} isLoading={isLoading}>
                      {recoverySent ? "Resend Reset Code / Link" : "Send Reset Code & Link"}
                    </Button>
                  </form>

                  {infoMsg && (
                    <p className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md p-3">
                      {infoMsg}
                    </p>
                  )}

                  {recoverySent && (
                    <form onSubmit={handleRecoveryOtpReset} className="space-y-3 pt-2 border-t border-line">
                      <p className="text-xs font-semibold text-ink">
                        Have a 6-digit recovery code? Enter it below with your new password:
                      </p>
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="\d{6}"
                        maxLength={6}
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="6-digit OTP"
                        className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 text-center font-mono tracking-[0.3em] text-lg text-ink"
                      />
                      <Input
                        type={showPassword ? "text" : "password"}
                        label="New Password (min. 6 chars)"
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        minLength={6}
                        required
                      />
                      <Input
                        type={showPassword ? "text" : "password"}
                        label="Confirm New Password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        minLength={6}
                        required
                      />
                      <Button type="submit" className="w-full" disabled={isLoading} isLoading={isLoading}>
                        <KeyRound size={15} /> Verify OTP &amp; Save Password
                      </Button>
                    </form>
                  )}

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <button
                    type="button"
                    onClick={() => {
                      setMode("signin");
                      setError("");
                      setInfoMsg("");
                    }}
                    className="w-full text-xs text-ink-3 hover:text-ink py-1 cursor-pointer"
                  >
                    &larr; Back to Password Sign In
                  </button>
                </div>
              )}

              {/* Google OAuth Alternative (shown when not in forgot flow) */}
              {mode !== "forgot" && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <span className="w-full border-t border-line" />
                    </div>
                    <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
                      <span className="bg-surface-card px-2.5 text-ink-3 font-medium">or continue with</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={startGoogleLogin}
                    disabled={oauthLoading || isLoading}
                    className="w-full min-h-11 rounded-md border border-line bg-surface hover:bg-canvas-muted px-4 py-2.5 text-sm font-medium text-ink flex items-center justify-center gap-3 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                      <path
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        fill="#4285F4"
                      />
                      <path
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        fill="#34A853"
                      />
                      <path
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                        fill="#FBBC05"
                      />
                      <path
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        fill="#EA4335"
                      />
                    </svg>
                    <span>{oauthLoading ? "Connecting…" : "Continue with Google"}</span>
                  </button>
                </>
              )}
            </div>
          )}

          {/* STEP: Verify 6-Digit Email OTP */}
          {step === "otp_verify" && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="rounded-lg bg-bl/10 border border-bl/30 p-3 text-xs text-ink-2 text-center space-y-1">
                <p>
                  Sent verification code to <span className="font-semibold text-ink">{email}</span>
                </p>
                <p className="text-[11px] text-ink-3">
                  Enter the 6-digit OTP below (or click the confirmation link in your email if shown).
                </p>
              </div>

              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="w-full min-h-12 bg-canvas-muted border border-line rounded-md px-4 text-ink text-center text-2xl tracking-[0.4em] font-mono focus:outline-none focus:border-bl/60 focus:ring-2 focus:ring-bl/20"
                autoFocus
              />

              {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

              <Button type="submit" className="w-full" disabled={isLoading || otp.length !== 6} isLoading={isLoading}>
                Verify Code &amp; Sign In
              </Button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={resendCooldown > 0 || isLoading}
                  onClick={() => sendEmailOtpFlow(mode === "signup" ? "signup" : "otp_login")}
                  className="text-bl font-semibold hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend OTP"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep("main");
                    setOtp("");
                    setError("");
                  }}
                  className="text-ink-3 hover:text-ink cursor-pointer"
                >
                  Change email
                </button>
              </div>
            </form>
          )}

          {/* STEP: Set / Reset Password inside Authenticated Session */}
          {step === "reset_password" && (
            <form onSubmit={handleSaveNewPassword} className="space-y-4">
              {infoMsg && (
                <p className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md p-3">
                  {infoMsg}
                </p>
              )}
              <div>
                <label className="text-xs font-medium text-ink-2 mb-1 block">New Password (min. 6 chars)</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    minLength={6}
                    required
                    className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink focus:outline-none focus:border-bl/60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <Input
                type={showPassword ? "text" : "password"}
                label="Confirm New Password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={6}
                required
              />
              {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}
              <Button type="submit" className="w-full" disabled={isLoading} isLoading={isLoading}>
                Save New Password &amp; Enter Portal
              </Button>
            </form>
          )}

          {/* STEP: Mandatory Mobile + Terms Collection */}
          {step === "phone_prompt" && (
            <form onSubmit={handleSavePhone} className="space-y-4">
              <div className="p-3.5 rounded-md bg-bl/10 border border-bl/30 text-left space-y-1">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-bl flex items-center gap-1">
                  <ShieldCheck size={13} /> Complete Student Profile
                </span>
                <p className="text-xs text-ink-2 leading-relaxed">
                  Enter the registered mobile number used for fees &amp; WhatsApp so we automatically retrieve any existing batches and payment receipts.
                </p>
              </div>

              <Input
                type="text"
                label="Student Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full student name"
              />

              <div>
                <label className="text-xs font-medium text-ink-2 mb-1.5 block">
                  Mobile / WhatsApp Number <span className="text-danger">*</span>
                </label>
                <div className="flex items-stretch">
                  <span className="text-sm text-ink-2 bg-canvas-muted px-3 inline-flex items-center border border-line border-r-0 rounded-l-md font-mono">
                    +91
                  </span>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="90529 80859"
                    maxLength={16}
                    required
                    className="flex-1 min-h-11 bg-canvas-muted border border-line rounded-r-md px-3.5 text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:border-bl/50"
                    autoFocus
                  />
                </div>
              </div>

              <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-ink-2">
                  {termsAccepted ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                      <CheckCircle2 size={14} /> Terms Accepted
                    </span>
                  ) : (
                    <span className="font-medium">Mandatory: Scroll &amp; Accept Terms *</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPostAcceptAction("none");
                    setTermsModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
                >
                  <FileText size={12} /> {termsAccepted ? "Review Terms" : "Read & Accept"}
                </button>
              </div>

              {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

              <Button type="submit" className="w-full" disabled={isLoading || !phone.trim()} isLoading={isLoading}>
                Save &amp; Enter Student Portal <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </form>
          )}
        </>
      )}

      <TermsAcceptanceModal
        isOpen={termsModalOpen}
        onClose={() => {
          setTermsModalOpen(false);
          setPostAcceptAction("none");
        }}
        onAccept={() => {
          setTermsAccepted(true);
          setTermsModalOpen(false);
          const pending = postAcceptAction;
          setPostAcceptAction("none");
          if (pending === "google") {
            setTimeout(() => {
              setOauthLoading(true);
              supabase.auth.signInWithOAuth({
                provider: "google",
                options: { redirectTo: `${window.location.origin}/api/auth/callback` },
              });
            }, 50);
          } else if (pending === "submit_signup") {
            setTimeout(() => {
              setIsLoading(true);
              supabase.auth
                .signInWithOtp({
                  email: email.trim().toLowerCase(),
                  options: {
                    shouldCreateUser: true,
                    emailRedirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent("/login?mode=complete-signup")}`,
                  },
                })
                .then(({ error: otpErr }) => {
                  setIsLoading(false);
                  if (otpErr) setError(otpErr.message);
                  else {
                    setOtpFlowType("email");
                    setOtp("");
                    setStep("otp_verify");
                    setResendCooldown(45);
                  }
                });
            }, 50);
          } else if (pending === "submit_otp") {
            setTimeout(() => {
              setIsLoading(true);
              supabase.auth
                .signInWithOtp({
                  email: email.trim().toLowerCase(),
                  options: {
                    shouldCreateUser: true,
                    emailRedirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent("/student")}`,
                  },
                })
                .then(({ error: otpErr }) => {
                  setIsLoading(false);
                  if (otpErr) setError(otpErr.message);
                  else {
                    setOtpFlowType("email");
                    setOtp("");
                    setStep("otp_verify");
                    setResendCooldown(45);
                  }
                });
            }, 50);
          }
        }}
        role="student"
        fullTermsHref="/terms"
        returnTo={returnToPath}
      />
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell eyebrow="Student & Instructor Portal" title="Portal sign in">
          <p className="text-sm text-ink-2">Loading authentication…</p>
        </AuthShell>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
