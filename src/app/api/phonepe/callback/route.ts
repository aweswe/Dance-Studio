import { NextResponse } from 'next/server';
import {
  getPhonePeConfig,
  verifyPhonePeChecksum,
  parseCallbackResponse,
  verifyPhonePeV2WebhookAuth,
  checkPhonePeStatus,
} from '@/lib/phonepe/client';
import { extractOrderMeta, provisionStudentFromOrder } from '@/lib/payments/fulfill-order';
import { createAdminSupabase } from '@/lib/supabase/server';
import type { PhonePeV2WebhookEvent } from '@/lib/phonepe/types';

export const dynamic = 'force-dynamic';

async function markOrderFailedOrPending(
  merchantOrderId: string,
  status: 'failed' | 'pending',
  payload: unknown,
) {
  const admin = createAdminSupabase();
  const { data: existing } = await (admin as any)
    .from('payment_orders')
    .select('id, status, webhook_payload')
    .eq('razorpay_order_id', merchantOrderId)
    .maybeSingle();

  if (existing && existing.status !== 'webhook_processed') {
    const orderMeta = extractOrderMeta(existing.webhook_payload);
    await (admin as any)
      .from('payment_orders')
      .update({
        status,
        webhook_payload: {
          orderMeta,
          gatewayResponse: payload,
          updatedAt: new Date().toISOString(),
        },
      })
      .eq('id', existing.id);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const config = getPhonePeConfig();

    // 1. PhonePe v2 Webhook Event
    if (body && typeof body.event === 'string' && body.payload) {
      const v2Body = body as PhonePeV2WebhookEvent;
      const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');

      if (config.webhookUsername && config.webhookPassword) {
        const isValidAuth = verifyPhonePeV2WebhookAuth(
          authHeader,
          config.webhookUsername,
          config.webhookPassword,
        );
        if (!isValidAuth) {
          console.error('[PhonePe v2 Webhook] Invalid Authorization SHA-256 signature');
          return NextResponse.json({ error: 'Unauthorized webhook' }, { status: 401 });
        }
      } else {
        const verified = await checkPhonePeStatus(v2Body.payload.merchantOrderId, config);
        if (!verified.success || verified.code !== 'PAYMENT_SUCCESS') {
          if (verified.code === 'PAYMENT_ERROR' && v2Body.payload.merchantOrderId) {
            await markOrderFailedOrPending(v2Body.payload.merchantOrderId, 'failed', v2Body);
          }
          return NextResponse.json({ error: 'Verification failed' }, { status: 400 });
        }
      }

      const { merchantOrderId, state, orderId, paymentDetails } = v2Body.payload;
      const transactionId = paymentDetails?.[0]?.transactionId || orderId || null;

      if (
        (v2Body.event === 'checkout.order.completed' || state === 'COMPLETED') &&
        merchantOrderId
      ) {
        await provisionStudentFromOrder({
          orderId: merchantOrderId,
          paymentId: transactionId,
          phonepeTransactionId: transactionId,
          gatewayProvider: 'phonepe',
          webhookPayload: v2Body,
        });
      } else if (
        (v2Body.event === 'checkout.order.failed' || state === 'FAILED') &&
        merchantOrderId
      ) {
        await markOrderFailedOrPending(merchantOrderId, 'failed', v2Body);
      } else if (state === 'PENDING' && merchantOrderId) {
        await markOrderFailedOrPending(merchantOrderId, 'pending', v2Body);
      }

      return NextResponse.json({ success: true });
    }

    // 2. Legacy PhonePe v1 S2S Callback
    const base64Response = body.response;
    const xVerify = req.headers.get('x-verify') || req.headers.get('X-VERIFY');

    if (!base64Response || !xVerify) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
    }

    const isValid = verifyPhonePeChecksum(base64Response, xVerify, config.saltKey, config.saltIndex);
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid checksum' }, { status: 400 });
    }

    const payload = parseCallbackResponse(base64Response);
    if (!payload) {
      return NextResponse.json({ error: 'Invalid payload encoding' }, { status: 400 });
    }

    const { code, data } = payload;
    const { merchantTransactionId, transactionId } = data || {};

    if (code === 'PAYMENT_SUCCESS' && merchantTransactionId) {
      await provisionStudentFromOrder({
        orderId: merchantTransactionId,
        paymentId: transactionId || null,
        phonepeTransactionId: transactionId || null,
        gatewayProvider: 'phonepe',
        webhookPayload: payload,
      });
    } else if (merchantTransactionId && code !== 'PAYMENT_PENDING') {
      await markOrderFailedOrPending(merchantTransactionId, 'failed', payload);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[PhonePe Webhook Error]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
