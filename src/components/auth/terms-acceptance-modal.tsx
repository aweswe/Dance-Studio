'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ExternalLink, FileText, Loader2, ShieldCheck, X } from 'lucide-react';
import { INSTRUCTOR_TERMS_SECTIONS, STUDENT_TERMS_SECTIONS, TERMS_VERSION } from '@/lib/terms/content';

interface TermsAcceptanceModalProps {
  isOpen: boolean;
  onClose?: () => void;
  onAccept: () => void | Promise<void>;
  role?: 'student' | 'instructor';
  fullTermsHref?: string;
  returnTo?: string;
  busy?: boolean;
  dismissible?: boolean;
}

export function TermsAcceptanceModal({
  isOpen,
  onClose,
  onAccept,
  role = 'student',
  fullTermsHref,
  returnTo = '/login',
  busy = false,
  dismissible = true,
}: TermsAcceptanceModalProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrolledToBottom, setScrolledToBottom] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);

  const sections = role === 'instructor' ? INSTRUCTOR_TERMS_SECTIONS : STUDENT_TERMS_SECTIONS;
  const targetHref = fullTermsHref || (role === 'instructor' ? '/instructor-terms' : '/terms');
  const returnLinkHref = `${targetHref}?returnTo=${encodeURIComponent(returnTo)}`;

  const updateScrollState = () => {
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
    const timer = setTimeout(() => {
      if (!isOpen) {
        setScrolledToBottom(false);
        setScrollProgress(0);
      } else {
        updateScrollState();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [isOpen, role]);

  useEffect(() => {
    if (!isOpen || !dismissible || !onClose) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, dismissible, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-2xl rounded-xl border-2 border-slate-300 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={20} className="text-sky-400 shrink-0" />
            <div>
              <h2 id="terms-modal-heading" className="font-anton text-lg sm:text-xl tracking-wide uppercase">
                {role === 'instructor' ? 'Instructor Terms & Conditions' : 'Student Portal Terms & Conditions'}
              </h2>
              <p className="text-[11px] font-mono text-slate-300">
                Version {TERMS_VERSION} · Read &amp; scroll to bottom to enable acceptance
              </p>
            </div>
          </div>
          {dismissible && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Terms dialog"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Scroll progress bar */}
        <div className="h-1.5 w-full bg-slate-200">
          <div
            className="h-full bg-sky-600 transition-all duration-150"
            style={{ width: `${scrolledToBottom ? 100 : scrollProgress}%` }}
          />
        </div>

        {/* Scrollable legal clauses */}
        <div
          ref={scrollRef}
          onScroll={updateScrollState}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-sm text-slate-800 max-h-[52vh] bg-slate-50/70"
        >
          {sections.map((section) => (
            <section key={section.title} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
              <h3 className="font-bold text-slate-950 text-sm">{section.title}</h3>
              <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}

          <div className="rounded-lg border border-slate-300 bg-slate-100 p-4 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span>End of agreement ({TERMS_VERSION}).</span>
            <Link
              href={returnLinkHref}
              className="inline-flex items-center gap-1 font-bold text-sky-800 hover:underline"
            >
              <FileText size={13} /> Open Full Terms Document <ExternalLink size={12} />
            </Link>
          </div>
        </div>

        {/* Footer CTA */}
        <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            {scrolledToBottom ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                <CheckCircle2 size={15} /> Ready to accept &amp; proceed
              </span>
            ) : (
              <span>Please scroll through the terms above ({scrollProgress}% read) to unlock Accept.</span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            {dismissible && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={!scrolledToBottom || busy}
              onClick={onAccept}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-950 text-white px-5 py-2.5 text-xs sm:text-sm font-bold hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity cursor-pointer"
            >
              {busy ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Saving Acceptance…
                </>
              ) : (
                'I Accept Terms & Conditions'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
