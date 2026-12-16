import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/server';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  applySiblingDiscount,
  monthBalanceSummary,
  monthlyAmount,
} from '@/lib/fees/ledger';
import { computeProgrammeFee, isSupportedPlan } from '@/lib/fees/pricing';
import { ACADEMY } from '@/lib/utils/constants';
import { getPhonePeConfig, initiatePhonePePay } from '@/lib/phonepe/client';
import { extractOrderMeta } from '@/lib/payments/fulfill-order';

export const dynamic = 'force-dynamic';

function resolveSafeBaseUrl(reqUrl: string, fallbackBaseUrl: string): string {
  if (process.env.NODE_ENV === 'development') {
    try {
      return new URL(reqUrl).origin;
    } catch {
      return fallbackBaseUrl;
    }
  }
  try {
    const reqOrigin = new URL(reqUrl).origin;
    const reqHost = new URL(reqUrl).hostname.toLowerCase();
    const fallbackHost = new URL(fallbackBaseUrl).hostname.toLowerCase();
    if (
      reqHost === fallbackHost ||
      reqHost.endsWith('.rhythmzzdance.com') ||
      reqHost === 'rhythmzzdance.com' ||
      reqHost === 'rhythmzz.in' ||
      reqHost.endsWith('.rhythmzz.in') ||
      reqHost.endsWith('.vercel.app')
    ) {
      return reqOrigin;
    }
  } catch {
    // ignore
  }
  return fallbackBaseUrl;
}

export async function POST(req: Request) {
  try {
    if (!(await rateLimit(`phonepe-initiate:${clientIp(req.headers)}`, { limit: 25, windowMs: 60 * 1000 }))) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const config = getPhonePeConfig();
    const activeBaseUrl = resolveSafeBaseUrl(req.url, config.baseUrl);
    const adminSupabase = createAdminSupabase();

    const safeNext =
      typeof body.next === 'string' && body.next.startsWith('/') && !body.next.startsWith('//')
        ? body.next
        : '';
    const nextParam = safeNext ? `&next=${encodeURIComponent(safeNext)}` : '';

    // ── FLOW 1: Custom Payment Link / Studio Rental Link Token ────────────
    if (typeof body.paymentLinkToken === 'string' && body.paymentLinkToken.trim()) {
      const token = body.paymentLinkToken.trim();
      const { data: linkOrder, error: linkErr } = await (adminSupabase as any)
        .from('payment_orders')
        .select('*')
        .eq('razorpay_order_id', token)
        .maybeSingle();

      if (linkErr || !linkOrder) {
        return NextResponse.json({ error: 'Payment link not found or expired.' }, { status: 404 });
      }

      if (linkOrder.status === 'webhook_processed') {
        return NextResponse.json(
          { error: 'This payment link has already been paid.' },
          { status: 409 },
        );
      }

      const linkMeta = extractOrderMeta(linkOrder.webhook_payload);
      const feeAmount = Math.round(Number(linkOrder.amount));
      if (!Number.isFinite(feeAmount) || feeAmount < 1) {
        return NextResponse.json({ error: 'Invalid payment amount.' }, { status: 400 });
      }

      const randomHex = crypto.randomBytes(4).toString('hex');
      const merchantTransactionId = `PP_${Date.now()}_${randomHex}`;
      const merchantUserId = linkOrder.student_id
        ? `STUDENT_${String(linkOrder.student_id).slice(0, 8)}`
        : `LINK_${randomHex}`;

      const redirectUrl = `${activeBaseUrl}/api/phonepe/redirect?id=${merchantTransactionId}${nextParam}`;
      const callbackUrl = `${activeBaseUrl}/api/phonepe/callback`;

      const { error: insertError } = await (adminSupabase as any)
        .from('payment_orders')
        .insert({
          razorpay_order_id: merchantTransactionId,
          gateway_provider: 'phonepe',
          amount: feeAmount,
          status: 'created',
          plan: linkOrder.plan ?? null,
          student_id: linkOrder.student_id ?? null,
          student_phone: linkOrder.student_phone ?? null,
          student_name: linkOrder.student_name ?? null,
          student_email: linkOrder.student_email ?? null,
          programme_id: linkOrder.programme_id ?? null,
          batch_id: linkOrder.batch_id ?? null,
          webhook_payload: {
            orderMeta: {
              ...linkMeta,
              sourceLinkOrderId: linkOrder.id,
              linkToken: token,
            },
          },
        });

      if (insertError) {
        console.error('[PhonePe] Failed to record link payment order:', insertError);
        return NextResponse.json({ error: 'Failed to initiate payment order' }, { status: 500 });
      }

      const payResult = await initiatePhonePePay(
        {
          merchantTransactionId,
          merchantUserId,
          amountInRupees: feeAmount,
          redirectUrl,
          callbackUrl,
          mobileNumber: linkOrder.student_phone ?? undefined,
          message:
            linkMeta.kind === 'studio_rental'
              ? 'Studio Rental Booking — Rhythmzz Academy'
              : `${linkMeta.planLabel || 'Fee Payment'} — Rhythmzz Academy`,
        },
        config,
      );

      if (!payResult.success || !payResult.redirectUrl) {
        return NextResponse.json(
          { error: payResult.error || 'Failed to initiate PhonePe payment' },
          { status: 502 },
        );
      }

      return NextResponse.json({
        success: true,
        redirectUrl: payResult.redirectUrl,
        transactionId: merchantTransactionId,
        amount: feeAmount,
      });
    }

    // ── FLOW 2: Standard Enrolment or Student Portal Fee ──────────────────
    const { programmeId, batchId, name, phone, email } = body;
    const requestedPlan = isSupportedPlan(body.plan) ? body.plan : 'monthly';
    const dbPlanColumn: 'monthly' | 'quarterly' | null =
      requestedPlan === 'quarterly' ? 'quarterly' : requestedPlan === 'monthly' ? 'monthly' : null;

    const supabase = await createServerSupabase();
    const { getCurrentStudent } = await import('@/lib/auth/student');
    const { student, siblings } = await getCurrentStudent();

    const studentId: string | null = student?.id ?? null;
    let resolved = { programmeId, batchId, name, phone, email };

    if (student) {
      resolved = {
        programmeId: programmeId || student.programme_id || student.programme?.id || null,
        batchId: batchId || student.batch_id || student.batch?.id || null,
        name: name || student.name,
        phone: phone || student.phone,
        email: email || student.email || null,
      };
    }

    const targetProgId = resolved.programmeId;
    const targetBatchId = resolved.batchId;
    if (!targetProgId) {
      return NextResponse.json({ error: 'Programme not found' }, { status: 404 });
    }
    if (!student?.batch_id && !targetBatchId) {
      return NextResponse.json({ error: 'Pick a batch before paying.' }, { status: 400 });
    }

    if (targetBatchId) {
      const { data: batchRow } = await adminSupabase
        .from('batches')
        .select('id, status, capacity, enrolled_count')
        .eq('id', targetBatchId)
        .maybeSingle();
      const batch = batchRow as any;
      if (!batch) {
        return NextResponse.json({ error: 'Batch not found' }, { status: 404 });
      }
      if (
        batch.status === 'full' ||
        (batch.capacity > 0 && batch.enrolled_count >= batch.capacity && student?.batch_id !== targetBatchId)
      ) {
        return NextResponse.json({ error: 'This batch is full.' }, { status: 409 });
      }
    }

    const { data: programmeData, error: progError } = await supabase
      .from('programmes')
      .select('id, name, slug, fees_monthly, fees_quarterly')
      .eq('id', targetProgId)
      .maybeSingle();

    const programme = programmeData as any;
    if (progError || !programme) {
      return NextResponse.json({ error: 'Programme not found' }, { status: 404 });
    }

    let feeAmount = computeProgrammeFee(programme, requestedPlan);
    const siblingCount = Math.max(siblings?.length ?? 0, student ? 1 : 0);
    if (requestedPlan === 'monthly' || requestedPlan === 'quarterly') {
      feeAmount = applySiblingDiscount(feeAmount, siblingCount, ACADEMY.siblingDiscountPercent);
    }

    // If an already-enrolled student is paying current month's balance on /student/fees, honor partial balance
    let isPartialBalance = false;
    if (student?.id && body.payRemainingBalance) {
      const { data: existingPays } = await adminSupabase
        .from('fee_payments')
        .select('amount, for_month, paid_at, status')
        .eq('student_id', student.id);
      const expected = monthlyAmount(programme.fees_monthly);
      const summary = monthBalanceSummary((existingPays || []) as any[], expected);
      if (summary.isFullyPaid) {
        return NextResponse.json(
          { error: 'Your fee for this month is already paid.' },
          { status: 409 },
        );
      }
      if (summary.isPartial && summary.balanceDue > 0) {
        feeAmount = summary.balanceDue;
        isPartialBalance = true;
      }
    } else if (student?.id && body.fromClassesView) {
      // Prevent duplicate payment for already-paid students selecting a batch
      const { data: existingPays } = await adminSupabase
        .from('fee_payments')
        .select('amount, for_month, paid_at, status')
        .eq('student_id', student.id);
      const expected = monthlyAmount(programme.fees_monthly);
      const summary = monthBalanceSummary((existingPays || []) as any[], expected);
      if (summary.isFullyPaid) {
        return NextResponse.json(
          { error: 'Your admission fee is already paid. Use "Select This Batch" instead of paying again.' },
          { status: 409 },
        );
      }
    }

    const randomHex = crypto.randomBytes(4).toString('hex');
    const merchantTransactionId = `PP_${Date.now()}_${randomHex}`;
    const merchantUserId = studentId ? `STUDENT_${studentId.slice(0, 8)}` : `GUEST_${randomHex}`;

    const redirectUrl = `${activeBaseUrl}/api/phonepe/redirect?id=${merchantTransactionId}${nextParam}`;
    const callbackUrl = `${activeBaseUrl}/api/phonepe/callback`;

    const { error: insertError } = await (adminSupabase as any)
      .from('payment_orders')
      .insert({
        razorpay_order_id: merchantTransactionId,
        gateway_provider: 'phonepe',
        amount: feeAmount,
        status: 'created',
        plan: dbPlanColumn,
        student_id: studentId,
        student_phone: resolved.phone,
        student_name: resolved.name,
        student_email: resolved.email,
        programme_id: resolved.programmeId,
        batch_id: resolved.batchId,
        webhook_payload: {
          orderMeta: {
            kind: studentId ? 'portal_fee' : 'enrol',
            planLabel: requestedPlan,
            isPartial: isPartialBalance,
          },
        },
      });

    if (insertError) {
      console.error('[PhonePe] Failed to record payment order:', insertError);
      return NextResponse.json({ error: 'Failed to record payment order' }, { status: 500 });
    }

    const payResult = await initiatePhonePePay(
      {
        merchantTransactionId,
        merchantUserId,
        amountInRupees: feeAmount,
        redirectUrl,
        callbackUrl,
        mobileNumber: resolved.phone,
        message: `${programme.name || 'Dance Class'} (${requestedPlan}) — Rhythmzz Academy`,
      },
      config,
    );

    if (!payResult.success || !payResult.redirectUrl) {
      console.error('[PhonePe] Pay initiation error:', payResult.error);
      await (adminSupabase as any)
        .from('payment_orders')
        .update({ status: 'failed' })
        .eq('razorpay_order_id', merchantTransactionId);
      return NextResponse.json(
        { error: payResult.error || 'Failed to initiate PhonePe payment' },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      redirectUrl: payResult.redirectUrl,
      transactionId: merchantTransactionId,
      amount: feeAmount,
      plan: requestedPlan,
    });
  } catch (error) {
    console.error('[PhonePe Initiation Error]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
