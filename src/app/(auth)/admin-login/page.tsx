"use client";

import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient, createImplicitAuthClient } from "@/lib/supabase/client";
import { ACADEMY } from "@/lib/utils/constants";
import { recordTermsAcceptance } from "@/actions/terms";
import { checkStaffEmailAllowed, resolvePostLoginDestination } from "@/actions/profile";
import { ArrowRight, CheckCircle2, Eye, EyeOff, FileText, KeyRound } from "lucide-react";
import { AuthShell } from "@/components/auth/auth-shell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TermsAcceptanceModal } from "@/components/auth/terms-acceptance-modal";
import { triggerActionLoader, dismissActionLoader } from "@/components/shared/navigation-progress";

type StaffMode = "password" | "otp" | "forgot";
const emptySubscribe = () => () => {};

function AdminLoginForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const urlMode = searchParams.get("mode");
  const [mode, setMode] = useState<StaffMode>(
    urlMode === "otp" ? "otp" : urlMode === "forgot" ? "forgot" : "password",
  );
  const [step, setStep] = useState<"main" | "otp_verify" | "reset_password">(
    urlMode === "reset-password" || urlMode === "set-password" ? "reset_password" : "main",
  );

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [otp, setOtp] = useState("");
  const [recoverySent, setRecoverySent] = useState(false);
  const [infoMsg, setInfoMsg] = useState("");

  const [agreedTerms, setAgreedTerms] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [pendingStaffAction, setPendingStaffAction] = useState<"none" | "login" | "otp">("none");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [error, setError] = useState(
    () => searchParams.get("error_description") || searchParams.get("error") || "",
  );
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setStep("reset_password");
        setInfoMsg("Choose your new password below.");
      }
    });

    const m = searchParams.get("mode");
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (m === "reset-password" || m === "set-password") {
        if (!user) {
          setStep("main");
          setMode("forgot");
          setError("Your password reset session is missing or expired. Request a fresh reset link or recovery code.");
        }
        return;
      }
      if (!user) return;
      const res = await resolvePostLoginDestination();
      if (res.role === "admin" || res.role === "instructor") {
        triggerActionLoader("Welcome back · Accessing portal…");
        router.replace(res.destination);
      }
    });

    return () => subscription.unsubscribe();
  }, [router, supabase, searchParams]);

  async function finishStaffRouting(savePwd?: string) {
    if (savePwd && savePwd.length >= 6) {
      const { error: pwdErr } = await supabase.auth.updateUser({ password: savePwd });
      if (pwdErr) throw pwdErr;
    }
    const resolved = await resolvePostLoginDestination();
    if (resolved.role === "admin") {
      triggerActionLoader("Signing in · Accessing front desk…");
      router.replace("/admin");
      router.refresh();
      return;
    }
    if (resolved.role === "instructor") {
      if (agreedTerms) {
        await recordTermsAcceptance("instructor");
      }
      triggerActionLoader("Signing in · Accessing instructor portal…");
      router.replace("/instructor");
      router.refresh();
      return;
    }
    setError("This login is for Academy staff and instructors only.");
    await supabase.auth.signOut();
  }

  async function performPasswordLogin() {
    setError("");
    setIsLoading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (authError) throw authError;
      if (!authData.user) throw new Error("Sign-in succeeded but no session was returned.");
      await finishStaffRouting();
    } catch (err) {
      dismissActionLoader();
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!agreedTerms) {
      setPendingStaffAction("login");
      setTermsModalOpen(true);
      return;
    }
    await performPasswordLogin();
  }

  async function performSendStaffOtp() {
    setError("");
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter your registered staff or instructor email.");
      return;
    }
    setIsLoading(true);
    try {
      const check = await checkStaffEmailAllowed(cleanEmail);
      if (!check.allowed) {
        setError(check.error || "Email not registered as Academy staff or instructor.");
        return;
      }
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
      setStep("otp_verify");
      setResendCooldown(45);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send login OTP");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleSendStaffOtp(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!agreedTerms) {
      setPendingStaffAction("otp");
      setTermsModalOpen(true);
      return;
    }
    await performSendStaffOtp();
  }

  async function handleVerifyStaffOtp(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setIsLoading(true);
    try {
      const { error: vErr } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: otp.trim(),
        type: "email",
      });
      if (vErr) throw vErr;
      await finishStaffRouting(newPassword || undefined);
    } catch (err) {
      dismissActionLoader();
      setError(err instanceof Error ? err.message : "Invalid verification code");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleSendRecovery(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setIsLoading(true);
    try {
      const implicitClient = createImplicitAuthClient();
      const { error: rErr } = await implicitClient.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        {
          redirectTo: `${window.location.origin}/auth/confirm`,
        },
      );
      if (rErr) throw rErr;
      setRecoverySent(true);
      setInfoMsg("Recovery code & reset link sent to your email.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send reset email");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleRecoveryOtpReset(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (otp.trim().length < 6 || otp.trim().length > 8) {
      setError("Enter the 6–8 digit recovery code from your email.");
      return;
    }
    if (newPassword.length < 6 || newPassword !== confirmPassword) {
      setError("Passwords must match and be at least 6 characters.");
      return;
    }
    setIsLoading(true);
    try {
      const { error: vErr } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: otp.trim(),
        type: "recovery",
      });
      if (vErr) throw vErr;
      await finishStaffRouting(newPassword);
    } catch (err) {
      dismissActionLoader();
      setError(err instanceof Error ? err.message : "Invalid code or password reset error.");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleSaveNewPassword(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (newPassword.length < 6 || newPassword !== confirmPassword) {
      setError("Passwords must match and be at least 6 characters.");
      return;
    }
    setIsLoading(true);
    try {
      await finishStaffRouting(newPassword);
    } catch (err) {
      dismissActionLoader();
      setError(err instanceof Error ? err.message : "Could not save new password.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <AuthShell
      eyebrow="Front desk & Faculty"
      title={step === "reset_password" ? "Set staff password" : "Staff & Instructor sign in"}
      footer={
        <>
          {ACADEMY.name}
          <br />
          Ask studio administration if your email isn&apos;t registered yet.
        </>
      }
    >
      {step === "main" && (
        <div className="space-y-4" data-hydrated={isHydrated ? "true" : "false"}>
          {mode !== "forgot" && (
            <div className="grid grid-cols-2 rounded-lg border border-line bg-canvas-muted p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setMode("password");
                  setError("");
                }}
                className={`py-2 rounded-md cursor-pointer ${
                  mode === "password" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                }`}
              >
                Password Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("otp");
                  setError("");
                }}
                className={`py-2 rounded-md cursor-pointer ${
                  mode === "otp" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                }`}
              >
                Magic Link / OTP
              </button>
            </div>
          )}

          {mode === "password" && (
            <form onSubmit={handleLogin} className="space-y-4">
              <Input
                type="email"
                label="Staff Email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@rhythmzz.in"
                autoFocus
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
                    }}
                    className="text-xs font-semibold text-bl hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPwd ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink focus:outline-none focus:border-bl/60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label={showPwd ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
                  >
                    {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-ink-2">
                  {agreedTerms ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                      <CheckCircle2 size={14} /> Instructor &amp; Staff Terms Accepted
                    </span>
                  ) : (
                    <span>Mandatory: Read &amp; Accept Terms *</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingStaffAction("none");
                    setTermsModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
                >
                  <FileText size={12} /> {agreedTerms ? "Review Terms" : "Read & Accept"}
                </button>
              </div>

              {error && <p className="text-xs text-danger">{error}</p>}

              <Button type="submit" className="w-full" disabled={!isHydrated || isLoading} isLoading={isLoading}>
                {agreedTerms ? "Sign in" : "Read Terms & Sign in"} <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </form>
          )}

          {mode === "otp" && (
            <form onSubmit={handleSendStaffOtp} className="space-y-4">
              <p className="text-xs text-ink-2">
                New or passwordless Instructor? Enter your invited email to receive a one-time login code &amp; magic link and optionally set a password.
              </p>
              <Input
                type="email"
                label="Invited Instructor Email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="instructor@rhythmzz.in"
                required
              />
              <Input
                type={showPwd ? "text" : "password"}
                label="Set New Password (optional, min. 6 chars)"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Choose a password for future logins"
              />
              <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-ink-2">
                  {agreedTerms ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                      <CheckCircle2 size={14} /> Instructor Terms Accepted
                    </span>
                  ) : (
                    <span>Mandatory: Read &amp; Accept Terms *</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingStaffAction("none");
                    setTermsModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
                >
                  <FileText size={12} /> {agreedTerms ? "Review Terms" : "Read & Accept"}
                </button>
              </div>
              {error && <p className="text-xs text-danger">{error}</p>}
              <Button type="submit" className="w-full" disabled={!isHydrated || isLoading} isLoading={isLoading}>
                Send Email OTP &amp; Link <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </form>
          )}

          {mode === "forgot" && (
            <div className="space-y-4">
              <form onSubmit={handleSendRecovery} className="space-y-3">
                <Input
                  type="email"
                  label="Staff / Instructor Email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <Button type="submit" className="w-full" disabled={!isHydrated || isLoading} isLoading={isLoading}>
                  {recoverySent ? "Resend Reset Code & Link" : "Send Reset Email"}
                </Button>
              </form>
              {infoMsg && <p className="text-xs text-emerald-700 bg-emerald-50 p-3 rounded border border-emerald-200">{infoMsg}</p>}
              {recoverySent && (
                <form onSubmit={handleRecoveryOtpReset} className="space-y-3 pt-2 border-t border-line">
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
                  <Input
                    type="password"
                    label="New Password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                  <Input
                    type="password"
                    label="Confirm New Password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                  <Button type="submit" className="w-full" disabled={isLoading} isLoading={isLoading}>
                    <KeyRound size={15} /> Verify &amp; Update Password
                  </Button>
                </form>
              )}
              {error && <p className="text-xs text-danger">{error}</p>}
              <button
                type="button"
                onClick={() => {
                  setMode("password");
                  setError("");
                }}
                className="w-full text-xs text-ink-3 hover:text-ink cursor-pointer"
              >
                &larr; Back to Password Sign In
              </button>
            </div>
          )}
        </div>
      )}

      {step === "otp_verify" && (
        <form onSubmit={handleVerifyStaffOtp} className="space-y-4">
          <p className="text-xs text-ink-2 text-center">
            Enter the verification code sent to <span className="font-semibold text-ink">{email}</span> (or click the magic link in your email).
          </p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6,8}"
            maxLength={8}
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 8))}
            placeholder="Verification code"
            className="w-full min-h-12 bg-canvas-muted border border-line rounded-md px-4 text-ink text-center text-2xl tracking-[0.3em] font-mono"
            autoFocus
          />
          {error && <p className="text-xs text-danger">{error}</p>}
          <Button type="submit" className="w-full" disabled={isLoading || otp.length < 6} isLoading={isLoading}>
            Verify &amp; Enter Staff Portal
          </Button>
          <div className="flex items-center justify-between text-xs pt-1">
            <button
              type="button"
              disabled={resendCooldown > 0 || isLoading}
              onClick={performSendStaffOtp}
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
              Back
            </button>
          </div>
        </form>
      )}

      {step === "reset_password" && (
        <form onSubmit={handleSaveNewPassword} className="space-y-4">
          {infoMsg && <p className="text-xs text-emerald-700 bg-emerald-50 p-3 rounded border border-emerald-200">{infoMsg}</p>}
          <div>
            <label className="text-xs font-medium text-ink-2 mb-1 block">New Password (min. 6 chars)</label>
            <div className="relative">
              <input
                type={showPwd ? "text" : "password"}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={6}
                required
                className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink focus:outline-none focus:border-bl/60"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? "Hide password" : "Show password"}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <Input
            type={showPwd ? "text" : "password"}
            label="Confirm New Password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            minLength={6}
            required
          />
          {error && <p className="text-xs text-danger">{error}</p>}
          <Button type="submit" className="w-full" disabled={isLoading} isLoading={isLoading}>
            Save Password &amp; Continue
          </Button>
          <button
            type="button"
            onClick={() => {
              setStep("main");
              setMode("password");
              setError("");
              setInfoMsg("");
            }}
            className="w-full text-xs text-ink-3 hover:text-ink cursor-pointer"
          >
            &larr; Back to Staff Sign In
          </button>
        </form>
      )}

      <TermsAcceptanceModal
        isOpen={termsModalOpen}
        onClose={() => {
          setTermsModalOpen(false);
          setPendingStaffAction("none");
        }}
        onAccept={() => {
          setAgreedTerms(true);
          setTermsModalOpen(false);
          const nextAction = pendingStaffAction;
          setPendingStaffAction("none");
          if (nextAction === "login") {
            setTimeout(() => performPasswordLogin(), 50);
          } else if (nextAction === "otp") {
            setTimeout(() => performSendStaffOtp(), 50);
          }
        }}
        role="instructor"
        fullTermsHref="/instructor-terms"
        returnTo="/admin-login"
      />
    </AuthShell>
  );
}

export default function AdminLoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell eyebrow="Front desk & Faculty" title="Staff & Instructor sign in">
          <p className="text-sm text-ink-2">Loading authentication…</p>
        </AuthShell>
      }
    >
      <AdminLoginForm />
    </Suspense>
  );
}
