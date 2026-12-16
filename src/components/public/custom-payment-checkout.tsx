'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Info,
  Loader2,
  ShieldCheck,
  Sparkles,
  User,
  AlertTriangle,
} from 'lucide-react';
import { formatCurrency, formatDate, formatTime } from '@/lib/utils/format';

export interface CustomPaymentCheckoutProps {
  token: string;
  order: {
    id: string;
    amount: number;
    status: string;
    studentName: string | null;
    studentPhoneMasked: string | null;
    programmeName: string | null;
    batchName: string | null;
    batchSchedule: string | null;
  };
  meta: {
    kind?: 'enrol' | 'portal_fee' | 'custom_payment_link' | 'studio_rental';
    planLabel?: string;
    standardFee?: number | null;
    discountAmount?: number | null;
    isPartial?: boolean;
    forMonth?: string | null;
    notes?: string | null;
    rentalId?: string | null;
  };
  rental?: {
    id: string;
    eventDate: string;
    timeStart: string;
    timeEnd: string;
    purpose: string | null;
    status: string;
  } | null;
  receiptId: string | null;
  paymentQueryStatus?: {
    payment?: string;
    txId?: string;
    paymentError?: string;
    state?: string;
  };
}

export function CustomPaymentCheckout({
  token,
  order,
  meta,
  rental,
  receiptId,
  paymentQueryStatus,
}: CustomPaymentCheckoutProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(() => {
    if (paymentQueryStatus?.paymentError) {
      return `Payment did not complete (${paymentQueryStatus.paymentError}). No amount was charged — you can retry safely below.`;
    }
    return null;
  });

  const isPaid = order.status === 'webhook_processed';
  const isRental = meta.kind === 'studio_rental' || Boolean(rental);
  const isPendingBank = paymentQueryStatus?.state === 'pending' && !isPaid;

  const startPhonePeCheckout = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await fetch('/api/phonepe/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentLinkToken: token,
          next: `/pay/${encodeURIComponent(token)}`,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.redirectUrl) {
        setErrorMsg(json.error || 'Could not initiate PhonePe payment. Please try again.');
        setLoading(false);
        return;
      }
      window.location.href = json.redirectUrl;
    } catch {
      setErrorMsg('Network error starting payment. Please check your connection and try again.');
      setLoading(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto">
      <div className="rounded-xl border border-line bg-white shadow-sm overflow-hidden">
        {/* Top Banner */}
        <div
          className={`px-6 py-5 border-b border-line flex items-center justify-between gap-4 ${
            isPaid ? 'bg-emerald-50' : 'bg-ink text-white'
          }`}
        >
          <div>
            <p
              className={`text-[11px] font-mono font-bold uppercase tracking-widest ${
                isPaid ? 'text-emerald-700' : 'text-gold'
              }`}
            >
              {isRental
                ? 'Studio Rental Booking Checkout'
                : meta.isPartial
                  ? 'Partial Fee Installment Link'
                  : 'Custom Fee Payment Link'}
            </p>
            <h1
              className={`font-anton text-2xl sm:text-3xl tracking-tight mt-1 ${
                isPaid ? 'text-emerald-950' : 'text-white'
              }`}
            >
              {isPaid
                ? isRental
                  ? 'Booking Confirmed!'
                  : 'Payment Confirmed!'
                : 'Rhythmzz Academy Checkout'}
            </h1>
          </div>

          <div className="shrink-0">
            {isPaid ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 text-white px-3 py-1 text-xs font-bold">
                <CheckCircle2 size={14} /> Paid
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 text-white px-3 py-1 text-xs font-mono uppercase">
                <ShieldCheck size={14} className="text-gold" /> PhonePe / UPI
              </span>
            )}
          </div>
        </div>

        <div className="p-6 space-y-6">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-start gap-2.5"
            >
              <AlertTriangle size={18} className="text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Payment Attempt Incomplete</p>
                <p className="text-xs mt-0.5 text-red-800">{errorMsg}</p>
              </div>
            </div>
          )}

          {isPendingBank && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-start gap-2.5">
              <Info size={18} className="text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Bank Confirmation In Progress</p>
                <p className="text-xs mt-0.5 text-amber-900">
                  PhonePe reported this transaction as pending. Please wait 30 seconds and refresh, or check with the studio desk before retrying.
                </p>
              </div>
            </div>
          )}

          {isPaid && paymentQueryStatus?.payment === 'success' && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950 flex items-start gap-2.5">
              <Sparkles size={18} className="text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {isRental
                    ? 'Your Studio Rental Slot is Officially Confirmed!'
                    : 'Your Payment is Mapped & Confirmed!'}
                </p>
                <p className="text-xs mt-0.5 text-emerald-900">
                  {isRental
                    ? 'Confirmation details have been sent to your WhatsApp and our studio schedule is locked for your slot.'
                    : 'Your payment receipt has been generated and your Student Portal account is active.'}
                </p>
              </div>
            </div>
          )}

          {/* Amount Breakdown */}
          <div className="rounded-lg border border-line bg-bg-2/70 p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-4">
              <div>
                <p className="text-xs font-mono uppercase tracking-wider text-ink-3">
                  {isPaid ? 'Amount Paid' : 'Payable Amount'}
                </p>
                {meta.standardFee && meta.standardFee > order.amount && (
                  <p className="text-xs text-ink-3 mt-1">
                    Standard Fee:{' '}
                    <span className="line-through font-medium">{formatCurrency(meta.standardFee)}</span>
                    <span className="ml-2 inline-flex items-center rounded bg-emerald-100 text-emerald-800 px-1.5 py-0.5 font-bold text-[10px] uppercase">
                      Save {formatCurrency(meta.standardFee - order.amount)}
                    </span>
                  </p>
                )}
              </div>
              <p className="font-anton text-3xl sm:text-4xl text-ink tracking-tight">
                {formatCurrency(order.amount)}
              </p>
            </div>

            {meta.isPartial && (
              <div className="inline-flex items-center gap-1.5 rounded bg-amber-100 text-amber-900 px-2.5 py-1 text-xs font-semibold">
                <Info size={13} /> Partial Fee Installment
                {meta.forMonth ? ` · For ${meta.forMonth}` : ''}
              </div>
            )}
          </div>

          {/* Details List */}
          <dl className="divide-y divide-line border border-line rounded-lg bg-white text-sm">
            {order.studentName && (
              <div className="flex items-center justify-between px-4 py-3 gap-4">
                <dt className="text-ink-3 flex items-center gap-2">
                  <User size={15} /> {isRental ? 'Booked By' : 'Student Name'}
                </dt>
                <dd className="font-semibold text-ink text-right">{order.studentName}</dd>
              </div>
            )}

            {order.studentPhoneMasked && (
              <div className="flex items-center justify-between px-4 py-3 gap-4">
                <dt className="text-ink-3">Registered Phone</dt>
                <dd className="font-mono text-ink-2 text-right">{order.studentPhoneMasked}</dd>
              </div>
            )}

            {!isRental && order.programmeName && (
              <div className="flex items-center justify-between px-4 py-3 gap-4">
                <dt className="text-ink-3">Programme</dt>
                <dd className="font-semibold text-ink text-right">{order.programmeName}</dd>
              </div>
            )}

            {!isRental && order.batchName && (
              <div className="flex items-center justify-between px-4 py-3 gap-4">
                <dt className="text-ink-3">Assigned Batch</dt>
                <dd className="font-semibold text-ink text-right">
                  {order.batchName}
                  {order.batchSchedule ? (
                    <span className="block text-xs font-normal text-ink-3">{order.batchSchedule}</span>
                  ) : null}
                </dd>
              </div>
            )}

            {isRental && rental && (
              <>
                <div className="flex items-center justify-between px-4 py-3 gap-4">
                  <dt className="text-ink-3 flex items-center gap-2">
                    <Calendar size={15} /> Rental Date
                  </dt>
                  <dd className="font-semibold text-ink text-right">{formatDate(rental.eventDate)}</dd>
                </div>
                <div className="flex items-center justify-between px-4 py-3 gap-4">
                  <dt className="text-ink-3 flex items-center gap-2">
                    <Clock size={15} /> Approved Time Slot
                  </dt>
                  <dd className="font-semibold text-ink text-right">
                    {formatTime(rental.timeStart)} – {formatTime(rental.timeEnd)}
                  </dd>
                </div>
                {rental.purpose && (
                  <div className="flex items-center justify-between px-4 py-3 gap-4">
                    <dt className="text-ink-3">Purpose</dt>
                    <dd className="font-semibold text-ink text-right">{rental.purpose}</dd>
                  </div>
                )}
              </>
            )}

            {meta.notes && (
              <div className="px-4 py-3">
                <dt className="text-xs font-mono uppercase text-ink-3 mb-1">Academy Note</dt>
                <dd className="text-ink-2 text-sm">{meta.notes}</dd>
              </div>
            )}
          </dl>

          {/* Actions */}
          {isPaid ? (
            <div className="space-y-3 pt-1">
              {receiptId && (
                <Link
                  href={`/receipt/${receiptId}`}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-ink text-white px-5 py-3.5 text-sm font-bold hover:bg-ink/90 transition-colors"
                >
                  <FileText size={16} /> View / Download Official Receipt
                </Link>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {!isRental && (
                  <Link
                    href="/login"
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-bold text-ink hover:bg-bg-2 transition-colors"
                  >
                    Open Student Portal <ArrowRight size={15} />
                  </Link>
                )}
                <Link
                  href={isRental ? '/studio-rental' : '/'}
                  className={`inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink-2 hover:bg-bg-2 transition-colors ${
                    isRental ? 'sm:col-span-2' : ''
                  }`}
                >
                  Return to Rhythmzz Academy
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              <button
                type="button"
                onClick={startPhonePeCheckout}
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-bl text-white px-5 py-3.5 text-base font-bold hover:opacity-95 disabled:opacity-60 transition-opacity cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 size={18} className="animate-spin" /> Redirecting to PhonePe…
                  </>
                ) : (
                  <>
                    <CreditCard size={18} /> Pay {formatCurrency(order.amount)} via PhonePe / UPI
                    <ArrowRight size={16} />
                  </>
                )}
              </button>
              <p className="text-center text-xs text-ink-3 flex items-center justify-center gap-1.5">
                <ShieldCheck size={14} className="text-emerald-600" />
                256-bit encrypted PhonePe checkout · UPI, Cards &amp; NetBanking supported
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
