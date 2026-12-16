'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, Lock, CheckCircle2, ArrowRight, ShieldCheck, FileText } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { completePostPaymentSetup } from '@/actions/profile';
import { TermsAcceptanceModal } from '@/components/auth/terms-acceptance-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface PostPayAccountSetupProps {
  studentName?: string | null;
  studentEmail?: string | null;
  hasPasswordAlready?: boolean;
}

export function PostPayAccountSetup({
  studentName,
  studentEmail,
  hasPasswordAlready = false,
}: PostPayAccountSetupProps) {
  const router = useRouter();
  const [email, setEmail] = useState(studentEmail || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-6 text-left space-y-3">
        <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
          <CheckCircle2 size={18} /> Portal Password &amp; Terms Saved!
        </div>
        <p className="text-xs text-emerald-900">
          Redirecting you into your Student Portal dashboard now…
        </p>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!termsAccepted) {
      setTermsModalOpen(true);
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    const res = await completePostPaymentSetup({
      email: email.trim(),
      password,
      acceptTerms: termsAccepted,
    });

    if (!res.success || !res.email) {
      setBusy(false);
      setError(res.error || 'Could not activate portal password.');
      return;
    }

    // Sign straight into Student Portal
    const supabase = createClient();
    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email: res.email,
      password,
    });

    setBusy(false);
    if (signInErr) {
      setError('Password saved! Please click Student Portal Login below to sign in.');
      return;
    }

    setDone(true);
    router.push('/student');
    router.refresh();
  };

  return (
    <div className="rounded-xl border-2 border-line bg-surface p-6 text-left space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider font-bold text-bl">
            <Lock size={12} /> {hasPasswordAlready ? 'Update Portal Access' : 'Activate Your Student Portal'}
          </span>
          <h2 className="font-anton text-xl text-ink tracking-tight mt-0.5">
            {studentName ? `Hi ${studentName}, Set Your Login Password` : 'Set Your Portal Password'}
          </h2>
          <p className="text-xs text-ink-2 mt-1">
            Create a password &amp; accept our Student Terms so you can check batches, attendance, and GST receipts anytime.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <Input
          type="email"
          label="Login Email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="student@example.com"
          required
        />

        <div>
          <label className="text-xs font-medium text-ink-2 mb-1 block">Create Password (min. 6 chars)</label>
          <div className="relative">
            <input
              type={showPwd ? 'text' : 'password'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Choose a password"
              minLength={6}
              required
              className="w-full min-h-11 bg-canvas-muted border border-line rounded-md px-3.5 pr-10 text-sm text-ink focus:outline-none focus:border-bl/60"
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              aria-label={showPwd ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
            >
              {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <Input
          type={showPwd ? 'text' : 'password'}
          label="Confirm Password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="Re-enter password"
          minLength={6}
          required
        />

        <div className="rounded-lg border border-line bg-canvas-muted p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            {termsAccepted ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                <CheckCircle2 size={15} /> Student Terms Read &amp; Accepted
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-ink-2">
                <ShieldCheck size={15} className="text-bl shrink-0" />
                Mandatory: Review &amp; accept Terms before entering portal
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setTermsModalOpen(true)}
            className="inline-flex items-center gap-1 text-xs font-bold text-bl hover:underline cursor-pointer"
          >
            <FileText size={13} /> {termsAccepted ? 'Review Terms' : 'Read & Accept Terms'}
          </button>
        </div>

        {error && <p className="text-xs text-danger font-medium">{error}</p>}

        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? 'Activating Account…' : termsAccepted ? 'Set Password & Open Student Portal' : 'Read Terms & Activate Portal'}
          <ArrowRight className="w-4 h-4 ml-1" />
        </Button>

        <p className="text-[11px] text-ink-3 text-center">
          Already have a password?{' '}
          <Link href="/login" className="font-semibold text-bl hover:underline">
            Sign in with existing credentials
          </Link>
        </p>
      </form>

      <TermsAcceptanceModal
        isOpen={termsModalOpen}
        onClose={() => setTermsModalOpen(false)}
        onAccept={() => {
          setTermsAccepted(true);
          setTermsModalOpen(false);
        }}
        role="student"
        fullTermsHref="/terms"
        returnTo="/enrol/success"
      />
    </div>
  );
}
