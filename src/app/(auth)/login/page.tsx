"use client";

import { Suspense, useState, useEffect, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient, createImplicitAuthClient } from "@/lib/supabase/client";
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
  Link2,
  Loader2,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { AuthShell } from "@/components/auth/auth-shell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TermsAcceptanceModal } from "@/components/auth/terms-acceptance-modal";
import { triggerActionLoader, dismissActionLoader } from "@/components/shared/navigation-progress";

type PrimaryTab = "login" | "register";
type LoginMethod = "password" | "otp" | "link";
type StepState = "main" | "otp_verify" | "link_sent" | "reset_password" | "phone_prompt";

const DRAFT_KEY = "rhy_login_draft_v2";
const emptySubscribe = () => () => {};

function authErrorFromSearch(params: URLSearchParams): string {
  const err = params.get("error_description") || params.get("error");
  if (!err) return "";
  if (err.toLowerCase().includes("unsupported") || err.toLowerCase().includes("not enabled")) {
    return "Google Sign-In is not enabled in Supabase Auth Providers. Use Password, OTP, or Magic Link below.";
  }
  return err;
}

function LoginForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const initialModeParam = searchParams.get("mode");
  const initialStepParam = searchParams.get("step");

  const [tab, setTab] = useState<PrimaryTab>(() => {
    if (initialModeParam === "signup" || initialModeParam === "register") return "register";
    return "login";
  });

  const [loginMethod, setLoginMethod] = useState<LoginMethod>(() => {
    if (initialModeParam === "otp") return "otp";
    if (initialModeParam === "link" || initialModeParam === "magic-link") return "link";
    return "password";
  });

  const [forgotOpen, setForgotOpen] = useState(() => initialModeParam === "forgot");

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
  const [recoverySent, setRecoverySent] = useState(false);
  const [registerMethod, setRegisterMethod] = useState<"otp" | "link">("otp");

  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [postAcceptAction, setPostAcceptAction] = useState<
    "none" | "google" | "send_otp" | "send_link" | "register_otp" | "register_link"
  >("none");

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
          const hasExplicitMode = new URLSearchParams(window.location.search).has("mode");
          if (!hasExplicitMode) {
            if (draft.tab === "login" || draft.tab === "register") setTab(draft.tab);
            if (draft.loginMethod === "password" || draft.loginMethod === "otp" || draft.loginMethod === "link") {
              setLoginMethod(draft.loginMethod);
            }
          }
        }
      } catch {
        // ignore
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Persist draft when email/name/phone/tab changes
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ email, name, phone, tab, loginMethod }));
    } catch {
      // ignore
    }
  }, [email, name, phone, tab, loginMethod]);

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
        setInfoMsg("Enter your new password below.");
      }
    });

    let cancelled = false;

    async function syncSession() {
      const urlMode = searchParams.get("mode");
      const urlStep = searchParams.get("step");
      const urlTokenHash = searchParams.get("token_hash");
      const urlCode = searchParams.get("code");

      if (urlTokenHash) {
        router.replace(`/auth/confirm?${searchParams.toString()}`);
        return;
      }
      if (urlCode) {
        router.replace(`/api/auth/callback?${searchParams.toString()}`);
        return;
      }

      const { data } = await supabase.auth.getUser();
      if (cancelled) return;

      if (urlMode === "reset-password" || urlMode === "set-password") {
        if (data?.user) {
          setStep("reset_password");
        } else {
          setTab("login");
          setForgotOpen(true);
          setStep("main");
          setError(
            "Your password reset session is missing or expired. Enter your email below for a fresh code or reset link.",
          );
        }
        return;
      }

      if (!data?.user) return;

      if (urlStep === "phone") {
        setStep("phone_prompt");
        return;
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
      const { error: pwdErr } = await supabase.auth.updateUser({ password: opts.saveNewPassword });
      if (pwdErr) throw pwdErr;
    }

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

  // Google OAuth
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

  // Login with Email + Password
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
          ? "Incorrect email or password. Try 'OTP', 'Link', or 'Forgot password?' below."
          : raw,
      );
    }
  }

  // Dispatch Email OTP or Magic Link
  async function dispatchEmailAuth(delivery: "otp" | "link") {
    setError("");
    setInfoMsg("");
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter a valid email address.");
      return;
    }

    setIsLoading(true);
    try {
      const implicitClient = createImplicitAuthClient();
      const { error: otpErr } = await implicitClient.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${window.location.origin}/auth/confirm`,
        },
      });
      if (otpErr) throw otpErr;
      setOtp("");
      setResendCooldown(30);
      setStep(delivery === "otp" ? "otp_verify" : "link_sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send email. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleLoginWithOtpOrLink(delivery: "otp" | "link") {
    setError("");
    setInfoMsg("");
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter your email address.");
      return;
    }
    if (!termsAccepted) {
      setPostAcceptAction(delivery === "otp" ? "send_otp" : "send_link");
      setTermsModalOpen(true);
      return;
    }
    await dispatchEmailAuth(delivery);
  }

  async function handleRegisterSubmit(delivery: "otp" | "link") {
    setError("");
    setInfoMsg("");
    if (!name.trim()) {
      setError("Enter your full name.");
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter a valid email address.");
      return;
    }
    const { normalizeIndianPhone } = await import("@/lib/utils/format");
    if (!/^[6-9]\d{9}$/.test(normalizeIndianPhone(phone))) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    if (newPassword && newPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setRegisterMethod(delivery);
    if (!termsAccepted) {
      setPostAcceptAction(delivery === "otp" ? "register_otp" : "register_link");
      setTermsModalOpen(true);
      return;
    }
    await dispatchEmailAuth(delivery);
  }

  // Verify Email OTP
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
        type: "email",
      });
      if (verifyErr) throw verifyErr;

      await finalizeAuthenticatedNavigation({
        recordTerms: termsAccepted,
        saveNewPassword: newPassword.length >= 6 ? newPassword : undefined,
        phoneValue: phone,
        nameValue: name,
      });
    } catch (err) {
      dismissActionLoader();
      setIsLoading(false);
      setError(err instanceof Error ? err.message : "Invalid or expired verification code.");
    }
  }

  // Forgot Password -> Send Recovery Email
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
      const implicitClient = createImplicitAuthClient();
      const { error: recErr } = await implicitClient.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/auth/confirm`,
      });
      if (recErr) throw recErr;
      setRecoverySent(true);
      setResendCooldown(30);
      setInfoMsg(
        `Reset email sent to ${cleanEmail}. Check your inbox (and Spam / Promotions folder) for the code or link.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send password reset email");
    } finally {
      setIsLoading(false);
    }
  }

  // Verify Recovery OTP + New Password
  async function handleRecoveryOtpReset(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (otp.trim().length < 6 || otp.trim().length > 8) {
      setError("Enter the 6–8 digit recovery code from your email.");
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

  // Save New Password after Email Recovery Link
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

  // Complete mandatory Mobile + Terms after Magic Link / Google sign-in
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
      if (newPassword && newPassword.length >= 6) {
        const { error: pwdErr } = await supabase.auth.updateUser({ password: newPassword });
        if (pwdErr) throw pwdErr;
      }
      await recordTermsAcceptance("student");
      const res = await completeStudentOnboarding(cleanedPhone, name.trim() || undefined);
      if (!res.success) {
        throw new Error(res.error || "Failed to save phone number");
      }
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {}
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
          ? "Enter OTP code"
          : step === "link_sent"
            ? "Check your email"
            : forgotOpen
              ? "Reset password"
              : tab === "register"
                ? "Register"
                : "Login";

  const eyebrow =
    step === "phone_prompt"
      ? "Mobile & Terms Required"
      : "Student & Instructor Portal";

  const returnToPath = `/login${tab === "register" ? "?mode=register" : forgotOpen ? "?mode=forgot" : ""}`;

  return (
    <AuthShell
      eyebrow={eyebrow}
      title={title}
      footer={
        <>
          {ACADEMY.name}
          <br />
          Need help? Contact Neredmet desk on WhatsApp ({ACADEMY.phoneDisplay}).
        </>
      }
    >
      {redirecting ? (
        <div className="py-8 flex flex-col items-center justify-center text-center gap-3">
          <div className="w-12 h-12 rounded-full bg-bl/10 flex items-center justify-center text-bl">
            <LayoutDashboard className="w-6 h-6 animate-pulse" />
          </div>
          <p className="text-sm font-medium text-ink">Signed in!</p>
          <p className="text-xs text-ink-3 flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-bl" /> Opening your portal…
          </p>
        </div>
      ) : (
        <>
          {step === "main" && (
            <div className="space-y-4" data-hydrated={isHydrated ? "true" : "false"}>
              {/* Primary Switcher: Login vs Register */}
              {!forgotOpen && (
                <div className="grid grid-cols-2 rounded-lg border border-line bg-canvas-muted p-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setTab("login");
                      setError("");
                      setInfoMsg("");
                    }}
                    className={`py-2.5 rounded-md transition-colors cursor-pointer ${
                      tab === "login" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                    }`}
                  >
                    Login
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("register");
                      setError("");
                      setInfoMsg("");
                    }}
                    className={`py-2.5 rounded-md transition-colors cursor-pointer ${
                      tab === "register" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                    }`}
                  >
                    Register
                  </button>
                </div>
              )}

              {/* TAB: LOGIN */}
              {!forgotOpen && tab === "login" && (
                <form onSubmit={handlePasswordSignIn} className="space-y-4">
                  <Input
                    type="email"
                    label="Email"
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
                          setForgotOpen(true);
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

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={!isHydrated || isLoading || oauthLoading}
                    isLoading={isLoading}
                  >
                    Login <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </form>
              )}

              {/* TAB: REGISTER */}
              {!forgotOpen && tab === "register" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleRegisterSubmit(registerMethod);
                  }}
                  className="space-y-3.5"
                >
                  <Input
                    type="text"
                    label="Full Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Student or parent full name"
                    required
                  />
                  <Input
                    type="email"
                    label="Email"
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
                    <label className="text-xs font-medium text-ink-2 mb-1 block">
                      Create Password <span className="text-ink-3">(optional, min. 6 chars)</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="For password login later"
                        minLength={6}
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

                  <TermsRow
                    termsAccepted={termsAccepted}
                    onOpen={() => {
                      setPostAcceptAction("none");
                      setTermsModalOpen(true);
                    }}
                  />

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={!isHydrated || isLoading || oauthLoading}
                    isLoading={isLoading && registerMethod === "otp"}
                  >
                    Register <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </form>
              )}

              {/* FORGOT PASSWORD */}
              {forgotOpen && (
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
                    <Button type="submit" className="w-full" disabled={!isHydrated || isLoading} isLoading={isLoading}>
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
                        Enter the code from your email (or click the link inside it):
                      </p>
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="\d{6,8}"
                        maxLength={8}
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 8))}
                        placeholder="6–8 digit OTP"
                        className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 text-center font-mono tracking-[0.25em] text-lg text-ink"
                      />
                      <div>
                        <label className="text-xs font-medium text-ink-2 mb-1 block">
                          New Password (min. 6 chars)
                        </label>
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
                      <Button type="submit" className="w-full" disabled={isLoading} isLoading={isLoading}>
                        <KeyRound size={15} /> Verify OTP &amp; Save Password
                      </Button>
                    </form>
                  )}

                  {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

                  <button
                    type="button"
                    onClick={() => {
                      setForgotOpen(false);
                      setError("");
                      setInfoMsg("");
                    }}
                    className="w-full text-xs text-ink-3 hover:text-ink py-1 cursor-pointer"
                  >
                    &larr; Back to Login
                  </button>
                </div>
              )}

              {/* Alternate options: Link + Google (always ready, symmetrical for Login & Register) */}
              {!forgotOpen && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <span className="w-full border-t border-line" />
                    </div>
                    <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
                      <span className="bg-surface-card px-2.5 text-ink-3 font-medium">or</span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        tab === "login"
                          ? handleLoginWithOtpOrLink("link")
                          : handleRegisterSubmit("link")
                      }
                      disabled={!isHydrated || isLoading || oauthLoading}
                      className="w-full min-h-11 rounded-md border border-line bg-surface hover:bg-canvas-muted px-4 py-2.5 text-sm font-medium text-ink flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Link2 className="w-4 h-4 text-bl shrink-0" />
                      <span>{tab === "login" ? "Login with a link" : "Register with a link"}</span>
                    </button>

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
                      <span>
                        {oauthLoading
                          ? "Connecting…"
                          : tab === "login"
                            ? "Sign in with Google"
                            : "Register with Google"}
                      </span>
                    </button>
                  </div>

                  <p className="text-center text-xs text-ink-3 pt-1">
                    {tab === "login" ? (
                      <>
                        Don&apos;t have an account?{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setTab("register");
                            setError("");
                            setInfoMsg("");
                          }}
                          className="font-semibold text-bl hover:underline cursor-pointer"
                        >
                          Sign up
                        </button>
                      </>
                    ) : (
                      <>
                        Already have an account?{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setTab("login");
                            setError("");
                            setInfoMsg("");
                          }}
                          className="font-semibold text-bl hover:underline cursor-pointer"
                        >
                          Sign in
                        </button>
                      </>
                    )}
                  </p>
                </>
              )}
            </div>
          )}

          {/* STEP: Verify Email OTP */}
          {step === "otp_verify" && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="rounded-lg bg-bl/10 border border-bl/30 p-3 text-xs text-ink-2 text-center space-y-1">
                <p>
                  Code sent to <span className="font-semibold text-ink">{email}</span>
                </p>
                <p className="text-[11px] text-ink-3">
                  Don&apos;t see it? Check your Spam, Promotions, or All Mail folder.
                </p>
              </div>

              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6,8}"
                maxLength={8}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 8))}
                placeholder="6–8 digit code"
                className="w-full min-h-12 bg-canvas-muted border border-line rounded-md px-4 text-ink text-center text-2xl tracking-[0.25em] font-mono focus:outline-none focus:border-bl/60 focus:ring-2 focus:ring-bl/20"
                autoFocus
              />

              {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

              <Button type="submit" className="w-full" disabled={isLoading || otp.length < 6} isLoading={isLoading}>
                Verify Code &amp; Continue
              </Button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={resendCooldown > 0 || isLoading}
                  onClick={() => dispatchEmailAuth("otp")}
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

          {/* STEP: Magic Link Sent Confirmation */}
          {step === "link_sent" && (
            <div className="space-y-4">
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-4 text-center space-y-2">
                <Mail className="w-7 h-7 text-emerald-700 mx-auto" />
                <p className="text-sm font-semibold text-emerald-950">
                  Login link sent to {email}
                </p>
                <p className="text-xs text-emerald-900 leading-relaxed">
                  Open the email and click the button inside to sign in. Check your <strong>Spam / Promotions</strong> folder if it doesn&apos;t appear in a minute.
                </p>
              </div>

              {error && <p className="text-xs text-danger leading-relaxed">{error}</p>}

              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => {
                  setStep("otp_verify");
                  setError("");
                }}
              >
                Enter the code from that email instead
              </Button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={resendCooldown > 0 || isLoading}
                  onClick={() => dispatchEmailAuth("link")}
                  className="text-bl font-semibold hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend Link"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep("main");
                    setError("");
                  }}
                  className="text-ink-3 hover:text-ink cursor-pointer"
                >
                  Change email
                </button>
              </div>
            </div>
          )}

          {/* STEP: Set / Reset Password */}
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
              <button
                type="button"
                onClick={() => {
                  setStep("main");
                  setTab("login");
                  setForgotOpen(false);
                  setError("");
                  setInfoMsg("");
                }}
                className="w-full text-xs text-ink-3 hover:text-ink py-1 cursor-pointer"
              >
                &larr; Back to Login
              </button>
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
                  Enter the registered mobile number used for fees &amp; WhatsApp so we automatically retrieve your batches and receipts.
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

              <div>
                <label className="text-xs font-medium text-ink-2 mb-1.5 block">
                  Create Password <span className="text-ink-3">(optional, min. 6 chars)</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Optional portal password"
                    minLength={6}
                    className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:border-bl/50"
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

              <TermsRow
                termsAccepted={termsAccepted}
                onOpen={() => {
                  setPostAcceptAction("none");
                  setTermsModalOpen(true);
                }}
              />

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
          } else if (pending === "send_otp" || pending === "register_otp") {
            setTimeout(() => {
              dispatchEmailAuth("otp");
            }, 50);
          } else if (pending === "send_link" || pending === "register_link") {
            setTimeout(() => {
              dispatchEmailAuth("link");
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

function TermsRow({ termsAccepted, onOpen }: { termsAccepted: boolean; onOpen: () => void }) {
  return (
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
        onClick={onOpen}
        className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
      >
        <FileText size={12} /> {termsAccepted ? "Review Terms" : "Read & Accept"}
      </button>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell eyebrow="Student & Instructor Portal" title="Login">
          <p className="text-sm text-ink-2">Loading authentication…</p>
        </AuthShell>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
