'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, ExternalLink, FileText, Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { recordTermsAcceptance } from '@/actions/terms';
import { INSTRUCTOR_TERMS_SECTIONS, STUDENT_TERMS_SECTIONS, TERMS_VERSION } from '@/lib/terms/content';
import { createClient } from '@/lib/supabase/client';

interface TermsPortalGateProps {
  role: 'student' | 'instructor';
  userName?: string;
  returnTo: string;
}

export function TermsPortalGate({ role, userName, returnTo }: TermsPortalGateProps) {
  const router = useRouter();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrolledToBottom, setScrolledToBottom] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const sections = role === 'instructor' ? INSTRUCTOR_TERMS_SECTIONS : STUDENT_TERMS_SECTIONS;
  const fullTermsHref = role === 'instructor' ? '/instructor-terms' : '/terms';

  const checkScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 16) {
      setScrollProgress(100);
      setScrolledToBottom(true);
      return;
    }
    const pct = Math.min(100, Math.round((el.scrollTop / maxScroll) * 100));
    setScrollProgress(pct);
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 28) {
      setScrolledToBottom(true);
    }
  };

  useEffect(() => {
    const timer = setTimeout(checkScroll, 80);
    return () => clearTimeout(timer);
  }, [role]);

  const handleAccept = async () => {
    setBusy(true);
    setError('');
    const res = await recordTermsAcceptance(role, TERMS_VERSION);
    setBusy(false);
    if (!res.success) {
      setError(res.error || 'Could not record acceptance. Please try again.');
      return;
    }
    router.refresh();
  };

  const handleSignOut = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push(role === 'instructor' ? '/admin-login' : '/login');
    router.refresh();
  };

  return (
    <main className="min-h-screen bg-slate-100 py-8 sm:py-12 px-4 flex items-center justify-center">
      <div className="w-full max-w-3xl rounded-xl border-2 border-slate-300 bg-white shadow-xl overflow-hidden">
        <div className="bg-slate-950 text-white px-6 py-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert size={22} className="text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-[11px] font-mono uppercase tracking-widest text-sky-400 font-bold">
                Action Required Before Portal Access
              </p>
              <h1 className="font-anton text-2xl sm:text-3xl tracking-tight mt-0.5">
                {role === 'instructor'
                  ? 'Accept Instructor Terms & Conditions'
                  : 'Accept Student Portal Terms & Conditions'}
              </h1>
              {userName && (
                <p className="text-xs text-slate-300 mt-0.5">
                  Signed in as <span className="font-semibold text-white">{userName}</span> · Version {TERMS_VERSION}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            <LogOut size={13} /> Sign out
          </button>
        </div>

        <div className="h-1.5 w-full bg-slate-200">
          <div
            className="h-full bg-sky-600 transition-all duration-150"
            style={{ width: `${scrolledToBottom ? 100 : scrollProgress}%` }}
          />
        </div>

        <div
          ref={scrollRef}
          onScroll={checkScroll}
          className="overflow-y-auto px-6 py-5 space-y-4 max-h-[55vh] bg-slate-50 text-sm text-slate-800"
        >
          {sections.map((section) => (
            <section key={section.title} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
              <h2 className="font-bold text-slate-950 text-sm sm:text-base">{section.title}</h2>
              <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}

          <div className="rounded-lg border border-slate-300 bg-slate-100 p-4 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span>You have reached the end of the agreement ({TERMS_VERSION}).</span>
            <Link
              href={`${fullTermsHref}?returnTo=${encodeURIComponent(returnTo)}`}
              className="inline-flex items-center gap-1 font-bold text-sky-800 hover:underline"
            >
              <FileText size={13} /> Read Full Terms Page &amp; Return <ExternalLink size={12} />
            </Link>
          </div>
        </div>

        <div className="px-6 py-5 border-t border-slate-200 bg-white space-y-3">
          {error && (
            <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600">
              {scrolledToBottom ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                  <CheckCircle2 size={16} /> Scroll completed — click Accept to unlock your dashboard.
                </span>
              ) : (
                <span>
                  Scroll down to read all sections ({scrollProgress}% viewed) before accepting.
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={!scrolledToBottom || busy}
              onClick={handleAccept}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-950 text-white px-6 py-3 text-sm font-bold hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Recording Acceptance…
                </>
              ) : (
                'I Accept Terms & Enter Portal'
              )}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
