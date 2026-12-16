import { createAdminSupabase } from '@/lib/supabase/server';
import { notifyAcademyAdmin, sendWhatsAppTemplate } from '@/lib/whatsapp/client';
import { WHATSAPP_TEMPLATES } from '@/lib/whatsapp/templates';
import { SITE_URL } from '@/lib/utils/constants';
import { coverageMonths, monthStartIso } from '@/lib/fees/ledger';
import { formatPlanLabel } from '@/lib/fees/pricing';
import { formatCurrency, formatDate, formatTime } from '@/lib/utils/format';

export interface OrderMeta {
  kind?: 'enrol' | 'portal_fee' | 'custom_payment_link' | 'studio_rental';
  linkToken?: string;
  sourceLinkOrderId?: string;
  planLabel?: string;
  standardFee?: number | null;
  discountAmount?: number | null;
  isPartial?: boolean;
  forMonth?: string | null;
  notes?: string | null;
  rentalId?: string | null;
  createdAt?: string;
  paid?: boolean;
  receiptPaymentId?: string | null;
}

export interface FulfillOrderParams {
  orderId?: string; // PhonePe merchantTransactionId or Razorpay orderId or UUID
  razorpayOrderId?: string; // backwards compatibility alias
  paymentId?: string | null;
  phonepeTransactionId?: string | null;
  gatewayProvider?: 'phonepe' | 'razorpay';
  webhookPayload?: unknown;
}

export interface FulfillOrderResult {
  fulfilled: boolean;
  alreadyProcessed?: boolean;
  reason?: 'ORDER_NOT_FOUND';
  kind?: OrderMeta['kind'];
  studentId?: string | null;
  paymentId?: string | null;
  batchId?: string | null;
  rentalId?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function digitsPhone(value: string | null | undefined): string {
  return (value || '').replace(/\D/g, '').slice(-10);
}

export function buildOrderLookupFilter(targetOrderId: string): string {
  const parts = [
    `razorpay_order_id.eq.${targetOrderId}`,
    `phonepe_transaction_id.eq.${targetOrderId}`,
  ];
  if (UUID_RE.test(targetOrderId)) {
    parts.push(`id.eq.${targetOrderId}`);
  }
  return parts.join(',');
}

export function extractOrderMeta(webhookPayload: unknown): OrderMeta {
  if (!webhookPayload || typeof webhookPayload !== 'object') return {};
  const obj = webhookPayload as Record<string, unknown>;
  if (obj.orderMeta && typeof obj.orderMeta === 'object') {
    return obj.orderMeta as OrderMeta;
  }
  return {};
}

async function insertFeePaymentHandlingMonthCollision(
  supabase: any,
  payload: {
    student_id: string;
    amount: number;
    source: 'phonepe' | 'razorpay';
    razorpay_payment_id: string | null;
    phonepe_transaction_id: string | null;
    payment_order_id: string;
    for_month: string;
    notes: string | null;
    status: 'confirmed';
  },
): Promise<{ id: string | null }> {
  // Check idempotency first by payment_order_id + month prefix
  const monthPrefix = payload.for_month.slice(0, 7);
  const { data: existingForOrder } = await supabase
    .from('fee_payments')
    .select('id, for_month')
    .eq('payment_order_id', payload.payment_order_id)
    .gte('for_month', `${monthPrefix}-01`)
    .lte('for_month', `${monthPrefix}-28`)
    .limit(1)
    .maybeSingle();

  if (existingForOrder?.id) {
    return { id: existingForOrder.id };
  }

  for (let day = 1; day <= 28; day++) {
    const candidateMonth = `${monthPrefix}-${String(day).padStart(2, '0')}`;
    const { data: inserted, error: feeErr } = await supabase
      .from('fee_payments')
      .insert({
        ...payload,
        for_month: candidateMonth,
      })
      .select('id')
      .single();

    if (!feeErr && inserted?.id) {
      await supabase
        .from('fee_payments')
        .update({ receipt_url: `/receipt/${inserted.id}` })
        .eq('id', inserted.id);
      return { id: inserted.id };
    }

    if (feeErr?.code === '23505') {
      // If duplicate was specifically on phonepe_transaction_id / razorpay_payment_id, stop retrying
      const msg = `${feeErr.message || ''} ${feeErr.details || ''}`.toLowerCase();
      if (msg.includes('razorpay_payment_id') || msg.includes('phonepe_transaction_id')) {
        return { id: null };
      }
      // Otherwise it collided with fee_payments_student_month_unique (e.g. partial installment in same month);
      // retry with next day of the same month so partial payments are recorded cleanly.
      continue;
    }

    console.error('[fulfill-order] fee_payments insert failed:', feeErr);
    return { id: null };
  }

  return { id: null };
}

/**
 * Claim the order first (status → webhook_processed), then provision.
 * Concurrent verify + webhook cannot double-insert fees.
 */
export async function provisionStudentFromOrder(
  params: FulfillOrderParams,
): Promise<FulfillOrderResult> {
  const targetOrderId = params.orderId || params.razorpayOrderId;
  if (!targetOrderId) {
    return { fulfilled: false, reason: 'ORDER_NOT_FOUND' };
  }

  const { paymentId = null, webhookPayload = null } = params;
  const supabase = createAdminSupabase();
  const filter = buildOrderLookupFilter(targetOrderId);

  const { data: existingOrder, error: lookupErr } = await (supabase as any)
    .from('payment_orders')
    .select('*')
    .or(filter)
    .maybeSingle();

  if (lookupErr) {
    console.error('[fulfill-order] order lookup error:', lookupErr, targetOrderId);
  }

  if (!existingOrder) {
    return { fulfilled: false, reason: 'ORDER_NOT_FOUND' };
  }

  const existingMeta = extractOrderMeta(existingOrder.webhook_payload);

  if (existingOrder.status === 'webhook_processed') {
    return {
      fulfilled: true,
      alreadyProcessed: true,
      kind: existingMeta.kind,
      studentId: existingOrder.student_id ?? null,
      paymentId: existingMeta.receiptPaymentId ?? null,
      batchId: existingOrder.batch_id ?? null,
      rentalId: existingMeta.rentalId ?? null,
    };
  }

  const isPhonePe =
    params.gatewayProvider === 'phonepe' || existingOrder.gateway_provider === 'phonepe';
  const phonepeTxnId = params.phonepeTransactionId || (isPhonePe ? paymentId : null);

  const mergedWebhookPayload = {
    orderMeta: { ...existingMeta, paid: true },
    gatewayResponse: webhookPayload,
    fulfilledAt: new Date().toISOString(),
  };

  const updateData: Record<string, unknown> = {
    status: 'webhook_processed',
    webhook_payload: mergedWebhookPayload,
  };
  if (phonepeTxnId) updateData.phonepe_transaction_id = phonepeTxnId;
  if (params.gatewayProvider) updateData.gateway_provider = params.gatewayProvider;

  const { data: claimed, error: claimErr } = await (supabase as any)
    .from('payment_orders')
    .update(updateData)
    .eq('id', existingOrder.id)
    .neq('status', 'webhook_processed')
    .select('*')
    .maybeSingle();

  if (claimErr) {
    console.error('[fulfill-order] claim update error:', claimErr);
  }

  if (!claimed) {
    const { data: recheck } = await (supabase as any)
      .from('payment_orders')
      .select('status, student_id, batch_id, webhook_payload')
      .eq('id', existingOrder.id)
      .maybeSingle();
    if (recheck?.status === 'webhook_processed') {
      const recheckMeta = extractOrderMeta(recheck.webhook_payload);
      return {
        fulfilled: true,
        alreadyProcessed: true,
        kind: recheckMeta.kind,
        studentId: recheck.student_id ?? null,
        paymentId: recheckMeta.receiptPaymentId ?? null,
        batchId: recheck.batch_id ?? null,
        rentalId: recheckMeta.rentalId ?? null,
      };
    }
    return { fulfilled: false, reason: 'ORDER_NOT_FOUND' };
  }

  const order = claimed as any;
  const orderMeta = extractOrderMeta(order.webhook_payload);

  // ── CASE A: Studio Rental Payment ──────────────────────────────────────
  if (orderMeta.kind === 'studio_rental' && orderMeta.rentalId) {
    const { data: rental } = await (supabase as any)
      .from('studio_rentals')
      .select('*')
      .eq('id', orderMeta.rentalId)
      .maybeSingle();

    if (rental) {
      let parsedNotes: Record<string, unknown> = {};
      try {
        if (rental.admin_notes && rental.admin_notes.trim().startsWith('{')) {
          parsedNotes = JSON.parse(rental.admin_notes);
        } else if (rental.admin_notes) {
          parsedNotes = { note: rental.admin_notes };
        }
      } catch {
        parsedNotes = { note: rental.admin_notes };
      }

      const nextNotes = JSON.stringify({
        ...parsedNotes,
        availabilityApproved: true,
        paymentStatus: 'paid',
        feeAmount: order.amount,
        transactionId: phonepeTxnId || order.razorpay_order_id,
        paidAt: new Date().toISOString(),
      });

      await (supabase as any)
        .from('studio_rentals')
        .update({
          status: 'confirmed',
          admin_notes: nextNotes,
        })
        .eq('id', rental.id);

      const timeRange = `${formatTime(rental.preferred_time_start)} - ${formatTime(rental.preferred_time_end)}`;
      if (rental.phone) {
        await sendWhatsAppTemplate({
          phone: rental.phone,
          templateName: WHATSAPP_TEMPLATES.rentalConfirmed.name,
          variables: WHATSAPP_TEMPLATES.rentalConfirmed.variables({
            name: rental.name,
            date: formatDate(rental.preferred_date, 'long'),
            time: timeRange,
          }),
        });
      }

      await notifyAcademyAdmin(
        `Studio Rental PAID & CONFIRMED: ${rental.name} (${rental.phone}) for ${formatDate(rental.preferred_date, 'long')} ${timeRange}. Paid ${formatCurrency(order.amount)} (Txn: ${phonepeTxnId || order.razorpay_order_id}).`,
      );
    }

    if (orderMeta.sourceLinkOrderId) {
      await (supabase as any)
        .from('payment_orders')
        .update({
          status: 'webhook_processed',
          phonepe_transaction_id: phonepeTxnId,
        })
        .eq('id', orderMeta.sourceLinkOrderId);
    }

    return {
      fulfilled: true,
      kind: 'studio_rental',
      rentalId: orderMeta.rentalId,
    };
  }

  // ── CASE B: Student Enrolment / Portal Fee / Custom Payment Link ───────
  const planLabel = orderMeta.planLabel || order.plan || 'monthly';
  const months = orderMeta.forMonth
    ? [monthStartIso(orderMeta.forMonth)]
    : orderMeta.isPartial
    ? [monthStartIso(new Date())]
    : coverageMonths(planLabel);

  let student: any = null;
  let isNewStudent = false;

  if (order.student_id) {
    const { data } = await supabase
      .from('students')
      .select('*')
      .eq('id', order.student_id)
      .maybeSingle();
    student = data;
  }

  if (!student) {
    const phone = digitsPhone(order.student_phone);
    const orParts = [
      order.programme_id && phone
        ? `and(phone.eq.${phone},programme_id.eq.${order.programme_id})`
        : null,
      phone ? `phone.eq.${phone}` : null,
      order.student_email ? `email.ilike.${order.student_email}` : null,
    ].filter(Boolean);

    if (orParts.length) {
      const { data } = await supabase
        .from('students')
        .select('*')
        .or(orParts.join(','))
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      student = data;
    }
  }

  if (student) {
    const patch: Record<string, unknown> = { status: 'active' };
    if (order.programme_id) patch.programme_id = order.programme_id;
    if (order.batch_id) patch.batch_id = order.batch_id;
    if (order.student_email && !student.email) patch.email = order.student_email;
    await (supabase as any).from('students').update(patch).eq('id', student.id);
    student = { ...student, ...patch };
  } else {
    isNewStudent = true;
    let authUserId: string | null = null;
    const cleanPhone = digitsPhone(order.student_phone);
    const e164 = cleanPhone.length === 10 ? `+91${cleanPhone}` : undefined;
    const cleanEmail = order.student_email?.trim().toLowerCase() || undefined;

    try {
      const { data: authUser, error } = await supabase.auth.admin.createUser({
        phone: e164,
        email: cleanEmail,
        phone_confirm: Boolean(e164),
        email_confirm: Boolean(cleanEmail),
        user_metadata: {
          full_name: order.student_name || 'Student',
          phone: cleanPhone || undefined,
        },
      });
      if (!error) authUserId = authUser?.user?.id ?? null;
    } catch {
      // already registered
    }

    if (!authUserId && (e164 || cleanEmail)) {
      const { data: existing } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const found = existing?.users?.find(
        (u) => (e164 && u.phone === e164) || (cleanEmail && u.email?.toLowerCase() === cleanEmail),
      );
      authUserId = found?.id ?? null;
    }

    if (authUserId) {
      await (supabase as any).from('users').upsert({ id: authUserId, role: 'student' });
    }

    const { data: newStudent } = await (supabase as any)
      .from('students')
      .insert({
        auth_id: authUserId,
        name: order.student_name || 'New Student',
        phone: cleanPhone || order.student_phone || null,
        email: cleanEmail || null,
        programme_id: order.programme_id || null,
        batch_id: order.batch_id || null,
        status: 'active',
      })
      .select()
      .single();

    student = newStudent;
  }

  // Link order.student_id if it was null
  if (student?.id && !order.student_id) {
    await (supabase as any)
      .from('payment_orders')
      .update({ student_id: student.id })
      .eq('id', order.id);
  }

  if (order.batch_id || student?.batch_id) {
    const { syncBatchCount } = await import('@/actions/enrollment');
    await syncBatchCount(supabase, order.batch_id || student.batch_id);
  }

  let firstFeePaymentId: string | null = null;

  if (student) {
    const totalAmount = Math.round(Number(order.amount));
    const basePerMonth = Math.floor(totalAmount / months.length);
    const remainder = totalAmount - basePerMonth * months.length;
    const source: 'phonepe' | 'razorpay' = isPhonePe ? 'phonepe' : 'razorpay';
    const finalPhonePeTxnId = params.phonepeTransactionId || (isPhonePe ? paymentId : null);
    const finalRazorpayPaymentId = isPhonePe ? null : paymentId;

    const noteParts = [
      formatPlanLabel(planLabel),
      orderMeta.isPartial ? 'Partial Payment' : null,
      orderMeta.discountAmount && orderMeta.discountAmount > 0
        ? `Discount ₹${orderMeta.discountAmount}`
        : null,
      orderMeta.notes || null,
    ].filter(Boolean);
    const compiledNotes = noteParts.join(' · ') || null;

    for (let idx = 0; idx < months.length; idx++) {
      const for_month = months[idx];
      const amount = idx === 0 ? basePerMonth + remainder : basePerMonth;
      const { id: insertedFeeId } = await insertFeePaymentHandlingMonthCollision(supabase, {
        student_id: student.id,
        amount,
        source,
        razorpay_payment_id: finalRazorpayPaymentId,
        phonepe_transaction_id: finalPhonePeTxnId,
        payment_order_id: order.id,
        for_month,
        notes: compiledNotes,
        status: 'confirmed',
      });
      if (!firstFeePaymentId && insertedFeeId) {
        firstFeePaymentId = insertedFeeId;
      }
    }

    // Store receiptPaymentId back in webhook_payload.orderMeta and mark source custom link paid
    await (supabase as any)
      .from('payment_orders')
      .update({
        webhook_payload: {
          ...mergedWebhookPayload,
          orderMeta: {
            ...mergedWebhookPayload.orderMeta,
            receiptPaymentId: firstFeePaymentId,
          },
        },
      })
      .eq('id', order.id);

    if (orderMeta.sourceLinkOrderId) {
      const { data: srcOrder } = await (supabase as any)
        .from('payment_orders')
        .select('webhook_payload')
        .eq('id', orderMeta.sourceLinkOrderId)
        .maybeSingle();
      const srcMeta = extractOrderMeta(srcOrder?.webhook_payload);
      await (supabase as any)
        .from('payment_orders')
        .update({
          status: 'webhook_processed',
          student_id: student.id,
          phonepe_transaction_id: finalPhonePeTxnId || order.razorpay_order_id,
          webhook_payload: {
            ...(typeof srcOrder?.webhook_payload === 'object' && srcOrder?.webhook_payload
              ? srcOrder.webhook_payload
              : {}),
            orderMeta: {
              ...srcMeta,
              paid: true,
              receiptPaymentId: firstFeePaymentId,
              fulfilledOrderId: order.razorpay_order_id,
            },
          },
        })
        .eq('id', orderMeta.sourceLinkOrderId);
    }

    const [{ data: progData }, { data: batchData }] = await Promise.all([
      order.programme_id
        ? supabase.from('programmes').select('name').eq('id', order.programme_id).maybeSingle()
        : Promise.resolve({ data: null }),
      (order.batch_id || student.batch_id)
        ? supabase
            .from('batches')
            .select('name')
            .eq('id', order.batch_id || student.batch_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const progName = (progData as any)?.name || 'Dance Class';
    const batchName = (batchData as any)?.name || 'Assigned Batch';
    const waPhone = order.student_phone || student.phone;
    const txnDisplay = finalPhonePeTxnId || paymentId || order.razorpay_order_id;

    if (waPhone) {
      if (isNewStudent || orderMeta.kind === 'enrol') {
        await sendWhatsAppTemplate({
          phone: waPhone,
          templateName: WHATSAPP_TEMPLATES.welcome.name,
          variables: WHATSAPP_TEMPLATES.welcome.variables({
            studentName: order.student_name || student.name || 'Student',
            programmeName: progName,
            loginUrl: `${SITE_URL}/login`,
          }),
        });
      }
      if (txnDisplay) {
        await sendWhatsAppTemplate({
          phone: waPhone,
          templateName: WHATSAPP_TEMPLATES.paymentReceipt.name,
          variables: WHATSAPP_TEMPLATES.paymentReceipt.variables({
            studentName: order.student_name || student.name || 'Student',
            amount: String(order.amount),
            date: new Date().toLocaleDateString('en-IN'),
            transactionId: `${txnDisplay}${firstFeePaymentId ? ` · Receipt: ${SITE_URL}/receipt/${firstFeePaymentId}` : ''}`,
          }),
        });
      }
    }

    // Alert Rhythmzz Academy Admin on WhatsApp
    await notifyAcademyAdmin(
      `New ${isNewStudent ? 'Admission &' : ''} Fee Payment: ${order.student_name || student.name} (${waPhone || 'No phone'}) paid ${formatCurrency(order.amount)} via PhonePe for ${progName} (${batchName}, ${formatPlanLabel(planLabel)}${orderMeta.isPartial ? ' · Partial' : ''}). Txn: ${txnDisplay}.`,
    );
  }

  return {
    fulfilled: true,
    kind: orderMeta.kind || 'enrol',
    studentId: student?.id ?? null,
    paymentId: firstFeePaymentId,
    batchId: order.batch_id || student?.batch_id || null,
  };
}
