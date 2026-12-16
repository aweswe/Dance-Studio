import Link from 'next/link';
import type { Metadata } from 'next';
import { PublicPage } from '@/components/public/public-page';
import { HomepageSection } from '@/components/public/homepage-section';
import { CustomPaymentCheckout } from '@/components/public/custom-payment-checkout';
import { createAdminSupabase } from '@/lib/supabase/server';
import { extractOrderMeta } from '@/lib/payments/fulfill-order';
import { ACADEMY } from '@/lib/utils/constants';
import { formatTime } from '@/lib/utils/format';
import { whatsappDirectLink } from '@/lib/utils/format';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Payment Checkout | Rhythmzz Academy of Dance',
  description: 'Complete your fee or studio rental payment securely via PhonePe / UPI.',
  robots: { index: false, follow: false },
};

function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `+91 ••••••${digits.slice(-4)}`;
}

export default async function CustomPaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token: rawToken } = await params;
  const token = decodeURIComponent(rawToken || '').trim();
  const sp = await searchParams;

  const admin = createAdminSupabase();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token);

  const { data: order } = await (admin as any)
    .from('payment_orders')
    .select(
      '*, programme:programmes(name), batch:batches(name, days, time_start, time_end)',
    )
    .or(isUuid ? `razorpay_order_id.eq.${token},id.eq.${token}` : `razorpay_order_id.eq.${token}`)
    .maybeSingle();

  if (!order) {
    return (
      <PublicPage>
        <HomepageSection className="py-20">
          <div className="max-w-lg mx-auto rounded-xl border border-line bg-white p-8 text-center space-y-4">
            <p className="text-xs font-mono font-bold uppercase tracking-widest text-bl">
              Payment Link Unavailable
            </p>
            <h1 className="font-anton text-3xl text-ink">Link Not Found or Expired</h1>
            <p className="text-sm text-ink-2">
              We could not locate an active payment order for this link. If you received this link from Rhythmzz Academy, please contact our studio desk for a fresh link.
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-3">
              <a
                href={whatsappDirectLink(ACADEMY.phone, 'Hi Rhythmzz Team, I need help with a fee payment link.')}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-lg bg-ink text-white px-5 py-2.5 text-sm font-bold hover:bg-ink/90"
              >
                WhatsApp Studio Desk
              </a>
              <Link
                href="/"
                className="inline-flex items-center justify-center rounded-lg border border-line bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:bg-bg-2"
              >
                Back Home
              </Link>
            </div>
          </div>
        </HomepageSection>
      </PublicPage>
    );
  }

  const meta = extractOrderMeta(order.webhook_payload);
  let rentalData: {
    id: string;
    eventDate: string;
    timeStart: string;
    timeEnd: string;
    purpose: string | null;
    status: string;
  } | null = null;

  if (meta.rentalId) {
    const { data: rentalRow } = await (admin as any)
      .from('studio_rentals')
      .select('id, preferred_date, preferred_time_start, preferred_time_end, purpose, status')
      .eq('id', meta.rentalId)
      .maybeSingle();
    if (rentalRow) {
      rentalData = {
        id: rentalRow.id,
        eventDate: rentalRow.preferred_date,
        timeStart: rentalRow.preferred_time_start,
        timeEnd: rentalRow.preferred_time_end,
        purpose: rentalRow.purpose ?? null,
        status: rentalRow.status,
      };
    }
  }

  let receiptId: string | null = meta.receiptPaymentId ?? null;
  if (!receiptId && order.status === 'webhook_processed' && order.student_id) {
    const { data: latestPay } = await (admin as any)
      .from('fee_payments')
      .select('id')
      .eq('student_id', order.student_id)
      .eq('status', 'confirmed')
      .order('paid_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    receiptId = latestPay?.id ?? null;
  }

  const batch = order.batch as {
    name?: string;
    days?: string[] | null;
    time_start?: string | null;
    time_end?: string | null;
  } | null;

  const batchSchedule = batch
    ? [
        Array.isArray(batch.days) && batch.days.length ? batch.days.join(', ') : null,
        batch.time_start ? formatTime(batch.time_start) : null,
      ]
        .filter(Boolean)
        .join(' · ') || null
    : null;

  return (
    <PublicPage>
      <HomepageSection className="py-12 sm:py-16">
        <CustomPaymentCheckout
          token={order.razorpay_order_id}
          order={{
            id: order.id,
            amount: Number(order.amount),
            status: order.status,
            studentName: order.student_name ?? null,
            studentPhoneMasked: maskPhone(order.student_phone),
            programmeName: (order.programme as { name?: string } | null)?.name ?? null,
            batchName: batch?.name ?? null,
            batchSchedule,
          }}
          meta={{
            kind: meta.kind,
            planLabel: meta.planLabel,
            standardFee: meta.standardFee ?? null,
            discountAmount: meta.discountAmount ?? null,
            isPartial: Boolean(meta.isPartial),
            forMonth: meta.forMonth ?? null,
            notes: meta.notes ?? null,
            rentalId: meta.rentalId ?? null,
          }}
          rental={rentalData}
          receiptId={receiptId}
          paymentQueryStatus={{
            payment: typeof sp.payment === 'string' ? sp.payment : undefined,
            txId: typeof sp.txId === 'string' ? sp.txId : undefined,
            paymentError: typeof sp.payment_error === 'string' ? sp.payment_error : undefined,
            state: typeof sp.state === 'string' ? sp.state : undefined,
          }}
        />
      </HomepageSection>
    </PublicPage>
  );
}
