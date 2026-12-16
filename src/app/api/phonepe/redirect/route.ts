import { NextResponse } from 'next/server';
import { checkPhonePeStatus, getPhonePeConfig } from '@/lib/phonepe/client';
import { extractOrderMeta, provisionStudentFromOrder } from '@/lib/payments/fulfill-order';
import { createAdminSupabase } from '@/lib/supabase/server';
import { POST_PAY_COOKIE, signPostPayToken } from '@/lib/payments/post-pay-token';

export const dynamic = 'force-dynamic';

function resolveActiveBaseUrl(reqUrl: string, fallback: string): string {
  if (process.env.NODE_ENV === 'development') {
    try {
      return new URL(reqUrl).origin;
    } catch {
      return fallback;
    }
  }
  try {
    const u = new URL(reqUrl);
    const host = u.hostname.toLowerCase();
    const fbHost = new URL(fallback).hostname.toLowerCase();
    if (
      host === fbHost ||
      host.endsWith('.rhythmzzdance.com') ||
      host === 'rhythmzzdance.com' ||
      host === 'rhythmzz.in' ||
      host.endsWith('.rhythmzz.in') ||
      host.endsWith('.vercel.app')
    ) {
      return u.origin;
    }
  } catch {
    // ignore
  }
  return fallback;
}

async function handleRedirect(req: Request) {
  const config = getPhonePeConfig();
  const activeBaseUrl = resolveActiveBaseUrl(req.url, config.baseUrl);

  try {
    const url = new URL(req.url);
    let merchantTransactionId = url.searchParams.get('id');
    const nextParam = url.searchParams.get('next');
    const safeNext =
      nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')
        ? nextParam
        : null;

    if (!merchantTransactionId && req.method === 'POST') {
      try {
        const contentType = req.headers.get('content-type') || '';
        if (contentType.includes('application/x-www-form-urlencoded')) {
          const formData = await req.formData();
          merchantTransactionId =
            formData.get('transactionId')?.toString() ||
            formData.get('merchantTransactionId')?.toString() ||
            null;
        } else if (contentType.includes('application/json')) {
          const body = await req.json().catch(() => ({}));
          merchantTransactionId = body?.transactionId || body?.merchantTransactionId || null;
        }
      } catch {
        // Fallback to query param
      }
    }

    if (!merchantTransactionId) {
      console.warn('[PhonePe Redirect] Missing merchantTransactionId');
      return NextResponse.redirect(
        `${activeBaseUrl}${safeNext || '/enrol'}?payment_error=missing_transaction`,
        { status: 303 },
      );
    }

    const statusResult = await checkPhonePeStatus(merchantTransactionId, config);

    if (statusResult.success && statusResult.code === 'PAYMENT_SUCCESS') {
      const transactionId = statusResult.data?.transactionId || null;

      const result = await provisionStudentFromOrder({
        orderId: merchantTransactionId,
        paymentId: transactionId,
        phonepeTransactionId: transactionId,
        gatewayProvider: 'phonepe',
        webhookPayload: statusResult,
      });

      const targetUrl = safeNext
        ? `${activeBaseUrl}${safeNext}${safeNext.includes('?') ? '&' : '?'}payment=success&txId=${encodeURIComponent(merchantTransactionId)}`
        : `${activeBaseUrl}/enrol/success?txId=${encodeURIComponent(merchantTransactionId)}&method=phonepe`;

      const res = NextResponse.redirect(targetUrl, { status: 303 });
      const token = signPostPayToken({
        orderId: merchantTransactionId,
        studentId: result.studentId ?? null,
        paymentId: result.paymentId ?? null,
        kind: result.kind,
        rentalId: result.rentalId ?? null,
      });
      res.cookies.set(POST_PAY_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 3600,
        secure: process.env.NODE_ENV === 'production',
      });
      return res;
    }

    // Persist PENDING vs FAILED state clearly on payment_orders
    const admin = createAdminSupabase();
    const { data: existing } = await (admin as any)
      .from('payment_orders')
      .select('id, webhook_payload, status')
      .eq('razorpay_order_id', merchantTransactionId)
      .maybeSingle();

    if (existing && existing.status !== 'webhook_processed') {
      const isPending = statusResult.code === 'PAYMENT_PENDING';
      const existingMeta = extractOrderMeta(existing.webhook_payload);
      await (admin as any)
        .from('payment_orders')
        .update({
          status: isPending ? 'pending' : 'failed',
          webhook_payload: {
            orderMeta: existingMeta,
            gatewayResponse: statusResult,
            checkedAt: new Date().toISOString(),
          },
        })
        .eq('id', existing.id);

      if (isPending) {
        const pendingTarget = safeNext
          ? `${activeBaseUrl}${safeNext}${safeNext.includes('?') ? '&' : '?'}txId=${encodeURIComponent(merchantTransactionId)}&method=phonepe&state=pending`
          : `${activeBaseUrl}/enrol/success?txId=${encodeURIComponent(merchantTransactionId)}&method=phonepe&state=pending`;
        const res = NextResponse.redirect(
          pendingTarget,
          { status: 303 },
        );
        const token = signPostPayToken({
          orderId: merchantTransactionId,
          kind: existingMeta.kind,
          rentalId: existingMeta.rentalId ?? null,
        });
        res.cookies.set(POST_PAY_COOKIE, token, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          maxAge: 3600,
          secure: process.env.NODE_ENV === 'production',
        });
        return res;
      }
    }

    console.warn(`[PhonePe Redirect] Payment verification code: ${statusResult.code}`);
    const failTarget = safeNext || '/enrol';
    const sep = failTarget.includes('?') ? '&' : '?';
    return NextResponse.redirect(
      `${activeBaseUrl}${failTarget}${sep}payment_error=${encodeURIComponent(statusResult.code || 'failed')}&txId=${encodeURIComponent(merchantTransactionId)}`,
      { status: 303 },
    );
  } catch (err) {
    console.error('[PhonePe Redirect Error]', err);
    return NextResponse.redirect(`${activeBaseUrl}/enrol?payment_error=system_error`, { status: 303 });
  }
}

export async function POST(req: Request) {
  return handleRedirect(req);
}

export async function GET(req: Request) {
  return handleRedirect(req);
}
