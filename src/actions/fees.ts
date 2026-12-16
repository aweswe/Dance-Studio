'use server';

import crypto from 'crypto';
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/supabase/guards';
import {
  createCustomPaymentLinkSchema,
  logOfflinePaymentSchema,
  type CreateCustomPaymentLinkData,
} from '@/lib/validators/fees';
import { notifyAcademyAdmin, sendWhatsAppTemplate } from '@/lib/whatsapp/client';
import { WHATSAPP_TEMPLATES } from '@/lib/whatsapp/templates';
import { formatCurrency, normalizeIndianPhone, whatsappDirectLink } from '@/lib/utils/format';
import { SITE_URL } from '@/lib/utils/constants';
import { checkPhonePeStatus, getPhonePeConfig } from '@/lib/phonepe/client';
import { provisionStudentFromOrder } from '@/lib/payments/fulfill-order';
import { revalidatePath } from 'next/cache';

export async function logOfflinePayment(
  studentId: string,
  amount: number,
  source: string,
  notes: string,
  forMonth?: string,
  batchId?: string | null,
  isPartial?: boolean,
) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const parsed = logOfflinePaymentSchema.safeParse({
    studentId,
    amount,
    source,
    notes,
    forMonth,
    batchId: batchId || '',
    isPartial,
  });
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid payment' };
  }

  const admin = createAdminSupabase();
  const monthPrefix = parsed.data.forMonth || new Date().toISOString().slice(0, 7);
  const compiledNotes = [
    parsed.data.isPartial ? 'Partial Payment' : null,
    parsed.data.notes?.trim() || null,
  ]
    .filter(Boolean)
    .join(' · ') || null;

  // Assign batch if selected during manual payment entry, and ensure student becomes active
  const { data: studentRow } = await (admin as any)
    .from('students')
    .select('id, name, phone, batch_id, programme_id, status')
    .eq('id', parsed.data.studentId)
    .maybeSingle();

  if (!studentRow) {
    return { success: false, error: 'Student not found' };
  }

  const resolvedBatchId: string | null = parsed.data.batchId ? String(parsed.data.batchId) : null;
  let resolvedProgrammeId: string | null = studentRow.programme_id ?? null;

  if (resolvedBatchId) {
    const { data: batch } = await (admin as any)
      .from('batches')
      .select('id, programme_id')
      .eq('id', resolvedBatchId)
      .maybeSingle();
    if (!batch) {
      return { success: false, error: 'Selected batch not found' };
    }
    resolvedProgrammeId = batch.programme_id;
  }

  if (resolvedBatchId || studentRow.status !== 'active') {
    const oldBatchId = studentRow.batch_id;
    const patch: Record<string, unknown> = { status: 'active' };
    if (resolvedBatchId) {
      patch.batch_id = resolvedBatchId;
      patch.programme_id = resolvedProgrammeId;
    }
    const { error: stuErr } = await (admin as any)
      .from('students')
      .update(patch)
      .eq('id', studentRow.id);
    if (stuErr) {
      return { success: false, error: stuErr.message };
    }

    const { syncBatchCount } = await import('@/actions/enrollment');
    if (resolvedBatchId && oldBatchId && oldBatchId !== resolvedBatchId) {
      await Promise.all([syncBatchCount(admin, oldBatchId), syncBatchCount(admin, resolvedBatchId)]);
    } else if (resolvedBatchId) {
      await syncBatchCount(admin, resolvedBatchId);
    } else if (studentRow.batch_id) {
      await syncBatchCount(admin, studentRow.batch_id);
    }
  }

  // Insert fee payment (handles multiple / partial installments in the same month even if unique index exists)
  let inserted: { id: string; receipt_number?: string | null } | null = null;
  let lastErrorMsg = '';

  for (let day = 1; day <= 28; day++) {
    const candidateMonth = `${monthPrefix}-${String(day).padStart(2, '0')}`;
    const { data, error } = await (admin as any)
      .from('fee_payments')
      .insert({
        student_id: parsed.data.studentId,
        amount: parsed.data.amount,
        source: parsed.data.source,
        notes: compiledNotes,
        for_month: candidateMonth,
        status: 'confirmed',
      })
      .select('id, receipt_number')
      .single();

    if (!error && data?.id) {
      inserted = data;
      break;
    }
    if (error?.code === '23505') {
      continue;
    }
    lastErrorMsg = error?.message || 'Could not record payment';
    break;
  }

  if (!inserted) {
    return { success: false, error: lastErrorMsg || 'Could not record payment' };
  }

  const receiptPath = `/receipt/${inserted.id}`;
  const fullReceiptUrl = `${SITE_URL}${receiptPath}`;
  await (admin as any)
    .from('fee_payments')
    .update({ receipt_url: receiptPath })
    .eq('id', inserted.id);

  // Automated WhatsApp receipt to student + admin alert
  const receiptLabel = inserted.receipt_number || inserted.id.slice(0, 8).toUpperCase();
  if (studentRow.phone) {
    await sendWhatsAppTemplate({
      phone: studentRow.phone,
      templateName: WHATSAPP_TEMPLATES.paymentReceipt.name,
      variables: WHATSAPP_TEMPLATES.paymentReceipt.variables({
        studentName: studentRow.name || 'Student',
        amount: String(parsed.data.amount),
        date: new Date().toLocaleDateString('en-IN'),
        transactionId: `${receiptLabel} · ${fullReceiptUrl}`,
      }),
    });
  }

  await notifyAcademyAdmin(
    `Manual ${parsed.data.source === 'cash' ? 'Cash' : 'UPI'} Payment Recorded: ${studentRow.name} (${studentRow.phone || '—'}) paid ${formatCurrency(parsed.data.amount)}${parsed.data.isPartial ? ' (Partial)' : ''}. Receipt: ${receiptLabel}.`,
  );

  const waShareMsg = `Namaste ${studentRow.name}! 🙏 Your ${parsed.data.source === 'cash' ? 'cash' : 'UPI'} fee payment of ${formatCurrency(parsed.data.amount)} has been recorded at Rhythmzz Academy of Dance.\n\nReceipt No: ${receiptLabel}\nDownload Receipt: ${fullReceiptUrl}`;
  const whatsappDirectUrl = studentRow.phone
    ? whatsappDirectLink(studentRow.phone, waShareMsg)
    : undefined;

  revalidatePath('/admin');
  revalidatePath('/admin/fees');
  revalidatePath('/admin/students');
  revalidatePath(`/admin/students/${parsed.data.studentId}`);
  revalidatePath('/student');
  revalidatePath('/student/fees');
  revalidatePath('/student/classes');

  return {
    success: true,
    paymentId: inserted.id,
    receiptUrl: receiptPath,
    receiptNumber: receiptLabel,
    whatsappDirectUrl,
  };
}

/** Admin: Create a customized / discounted / partial payment link shareable via WhatsApp. */
export async function createCustomPaymentLink(input: CreateCustomPaymentLinkData) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const parsed = createCustomPaymentLinkSchema.safeParse({
    ...input,
    studentPhone: normalizeIndianPhone(input.studentPhone),
  });
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid payment link details' };
  }
  const d = parsed.data;
  const admin = createAdminSupabase();

  let studentId: string | null = d.studentId ? String(d.studentId) : null;
  let programmeId: string | null = d.programmeId ? String(d.programmeId) : null;
  let batchId: string | null = d.batchId ? String(d.batchId) : null;

  if (batchId && !programmeId) {
    const { data: batch } = await (admin as any)
      .from('batches')
      .select('programme_id')
      .eq('id', batchId)
      .maybeSingle();
    if (batch?.programme_id) programmeId = batch.programme_id;
  }

  if (!studentId) {
    // Match existing student by phone or create a pending student record so payment & batch map automatically
    const { data: existingStu } = await (admin as any)
      .from('students')
      .select('id, programme_id, batch_id')
      .eq('phone', d.studentPhone)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingStu?.id) {
      studentId = existingStu.id;
      if (!programmeId) programmeId = existingStu.programme_id ?? null;
      if (!batchId) batchId = existingStu.batch_id ?? null;
    } else {
      const { data: createdStu } = await (admin as any)
        .from('students')
        .insert({
          name: d.studentName.trim(),
          phone: d.studentPhone,
          email: d.studentEmail?.trim() || null,
          programme_id: programmeId,
          batch_id: batchId,
          status: 'pending',
        })
        .select('id')
        .single();
      studentId = createdStu?.id ?? null;
    }
  } else {
    const { data: stu } = await (admin as any)
      .from('students')
      .select('programme_id, batch_id')
      .eq('id', studentId)
      .maybeSingle();
    if (stu) {
      if (!programmeId) programmeId = stu.programme_id ?? null;
      if (!batchId) batchId = stu.batch_id ?? null;
    }
  }

  const token = `PAYLNK_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const standardFee = d.standardFee && d.standardFee > 0 ? d.standardFee : null;
  const discountAmount = standardFee && standardFee > d.customAmount ? standardFee - d.customAmount : 0;

  const { error: insertErr } = await (admin as any)
    .from('payment_orders')
    .insert({
      razorpay_order_id: token,
      gateway_provider: 'phonepe',
      amount: d.customAmount,
      status: 'created',
      plan: 'monthly',
      student_id: studentId,
      student_name: d.studentName.trim(),
      student_phone: d.studentPhone,
      student_email: d.studentEmail?.trim() || null,
      programme_id: programmeId,
      batch_id: batchId,
      webhook_payload: {
        orderMeta: {
          kind: 'custom_payment_link',
          linkToken: token,
          planLabel: 'custom',
          standardFee,
          discountAmount,
          isPartial: d.isPartial,
          forMonth: d.forMonth || new Date().toISOString().slice(0, 7),
          notes: d.notes?.trim() || null,
          createdAt: new Date().toISOString(),
        },
      },
    });

  if (insertErr) {
    return { success: false, error: insertErr.message };
  }

  const paymentUrl = `${SITE_URL}/pay/${token}`;
  const dueText = d.forMonth || new Date().toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  const whatsappResult = await sendWhatsAppTemplate({
    phone: d.studentPhone,
    templateName: WHATSAPP_TEMPLATES.feeReminder.name,
    variables: WHATSAPP_TEMPLATES.feeReminder.variables({
      studentName: d.studentName.trim(),
      amount: formatCurrency(d.customAmount),
      dueDate: dueText,
      paymentLink: paymentUrl,
    }),
  });

  const waText = [
    `Hi ${d.studentName.trim()}! 🙏 Here is your customized fee payment link for Rhythmzz Academy of Dance:`,
    `• Payable Amount: ${formatCurrency(d.customAmount)}${discountAmount > 0 ? ` (Discount applied: ${formatCurrency(discountAmount)})` : ''}${d.isPartial ? ' (Partial Payment)' : ''}`,
    d.notes?.trim() ? `• Note: ${d.notes.trim()}` : null,
    ``,
    `Pay securely via PhonePe / UPI:`,
    paymentUrl,
  ]
    .filter(Boolean)
    .join('\n');

  const whatsappDirectUrl = whatsappDirectLink(d.studentPhone, waText);

  revalidatePath('/admin/fees');
  revalidatePath('/admin/students');

  return {
    success: true,
    token,
    paymentUrl,
    whatsappDirectUrl,
    whatsappSent: whatsappResult.success,
    whatsappError: whatsappResult.error,
  };
}

/** Admin: Query PhonePe Status API for a pending/created order and reconcile DB immediately. */
export async function verifyPhonePeOrder(orderId: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const admin = createAdminSupabase();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
  const { data: order } = await (admin as any)
    .from('payment_orders')
    .select('id, razorpay_order_id, status')
    .or(isUuid ? `razorpay_order_id.eq.${orderId},id.eq.${orderId}` : `razorpay_order_id.eq.${orderId}`)
    .maybeSingle();

  if (!order) return { success: false, error: 'Order not found' };
  const merchantOrderId = order.razorpay_order_id;
  if (!merchantOrderId || !merchantOrderId.startsWith('PP_')) {
    return { success: false, error: 'Only PhonePe checkout attempts (PP_*) can be polled directly.' };
  }

  const config = getPhonePeConfig();
  const statusResult = await checkPhonePeStatus(merchantOrderId, config);

  if (statusResult.success && statusResult.code === 'PAYMENT_SUCCESS') {
    const txnId = statusResult.data?.transactionId || null;
    await provisionStudentFromOrder({
      orderId: merchantOrderId,
      paymentId: txnId,
      phonepeTransactionId: txnId,
      gatewayProvider: 'phonepe',
      webhookPayload: statusResult,
    });
    revalidatePath('/admin/fees');
    revalidatePath('/admin/students');
    revalidatePath('/admin');
    return { success: true, status: 'paid', message: 'Payment verified & student enrolled/updated!' };
  }

  const nextStatus = statusResult.code === 'PAYMENT_PENDING' ? 'pending' : 'failed';
  if (order.status !== 'webhook_processed') {
    await (admin as any)
      .from('payment_orders')
      .update({ status: nextStatus })
      .eq('id', order.id);
  }

  revalidatePath('/admin/fees');
  return {
    success: true,
    status: nextStatus,
    message: `PhonePe returned: ${statusResult.code || nextStatus}`,
  };
}

export async function sendFeeReminder(studentId: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const { data: studentData, error } = await supabase
    .from('students')
    .select('name, phone, programme:programmes(fees_monthly)')
    .eq('id', studentId)
    .single();
  if (error) return { success: false, error: error.message };

  const student = studentData as any;
  if (!student || !student.phone) {
    return { success: false, error: 'Student has no phone number' };
  }

  const feeAmount = student.programme?.fees_monthly || 2500;
  const whatsapp = await sendWhatsAppTemplate({
    phone: student.phone,
    templateName: WHATSAPP_TEMPLATES.feeReminder.name,
    variables: WHATSAPP_TEMPLATES.feeReminder.variables({
      studentName: student.name,
      amount: formatCurrency(feeAmount),
      dueDate: '7th of this month',
      paymentLink: `${SITE_URL}/student/fees`,
    }),
  });

  revalidatePath('/admin/fees');
  return { success: true, mocked: Boolean(whatsapp.mocked), whatsapp };
}

export async function bulkSendFeeReminders(studentIds: string[]) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  let sent = 0;
  let failed = 0;
  for (const id of studentIds) {
    const res = await sendFeeReminder(id);
    if (res.success && !res.whatsapp?.mocked) sent++;
    else failed++;
  }
  return { success: true, sent, failed };
}

export async function reportUpiPayment(amount: number, forMonth?: string, notes?: string) {
  const { getCurrentStudent } = await import('@/lib/auth/student');
  const { student } = await getCurrentStudent();
  if (!student?.id) return { success: false, error: 'Not signed in' };

  const for_month = forMonth ? `${forMonth}-01` : new Date().toISOString().slice(0, 7) + '-01';
  const admin = createAdminSupabase();
  const { error } = await admin.from('fee_payments').insert({
    student_id: student.id,
    amount,
    source: 'upi_offline',
    notes: notes || 'Parent reported UPI payment — awaiting academy confirmation',
    for_month,
    status: 'pending',
  } as any);
  if (error) return { success: false, error: error.message };
  revalidatePath('/student/fees');
  revalidatePath('/admin/fees');
  return { success: true };
}

export async function confirmPendingPayment(paymentId: string, approve: boolean) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };
  const admin = createAdminSupabase();
  const { data: updated, error } = await (admin as any)
    .from('fee_payments')
    .update({ status: approve ? 'confirmed' : 'rejected' })
    .eq('id', paymentId)
    .eq('status', 'pending')
    .select('id, student_id, amount')
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  if (approve && updated) {
    await (admin as any)
      .from('fee_payments')
      .update({ receipt_url: `/receipt/${updated.id}` })
      .eq('id', updated.id);
    if (updated.student_id) {
      await (admin as any)
        .from('students')
        .update({ status: 'active' })
        .eq('id', updated.student_id);
    }
  }
  revalidatePath('/admin/fees');
  revalidatePath('/admin/students');
  revalidatePath('/student/fees');
  return { success: true };
}
