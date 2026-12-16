import { NextResponse } from 'next/server';
import { checkPhonePeStatus, getPhonePeConfig } from '@/lib/phonepe/client';
import { provisionStudentFromOrder } from '@/lib/payments/fulfill-order';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Transaction ID is required' }, { status: 400 });
    }

    const config = getPhonePeConfig();
    const result = await checkPhonePeStatus(id, config);

    if (result.success && result.code === 'PAYMENT_SUCCESS') {
      const txnId = result.data?.transactionId || null;
      const fulfilled = await provisionStudentFromOrder({
        orderId: id,
        paymentId: txnId,
        phonepeTransactionId: txnId,
        gatewayProvider: 'phonepe',
        webhookPayload: result,
      });
      return NextResponse.json({ ...result, fulfilled });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('[PhonePe Status Check Error]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
