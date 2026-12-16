'use server';

import crypto from 'crypto';
import { createAdminSupabase, createServerSupabase } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/supabase/guards';
import { notifyAcademyAdmin, sendWhatsAppTemplate } from '@/lib/whatsapp/client';
import { WHATSAPP_TEMPLATES } from '@/lib/whatsapp/templates';
import { RENTAL, SITE_URL } from '@/lib/utils/constants';
import { formatCurrency, formatDate, formatTime, whatsappDirectLink } from '@/lib/utils/format';
import { revalidatePath } from 'next/cache';

function toMinutes(t: string): number {
  const [h, m] = (t || '').split(':').map(Number);
  if (!Number.isFinite(h)) return 0;
  return h * 60 + (Number.isFinite(m) ? m : 0);
}

function estimateRentalFee(dateStr: string, start: string, end: string): number {
  const diffMins = Math.max(60, toMinutes(end) - toMinutes(start));
  const hours = Math.max(1, Math.round((diffMins / 60) * 10) / 10);
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  const day = d.getDay(); // 0 Sun, 6 Sat
  const rate = day === 0 || day === 6 ? RENTAL.weekendPerHour : RENTAL.weekdayPerHour;
  return Math.round(hours * rate);
}

/**
 * Step 1 of Admin Rental Approval:
 * Confirms slot availability, KEEPS studio_rentals.status = 'pending' until paid,
 * creates a payable PhonePe link (/pay/RENTAL_...), and sends the payment link via WhatsApp.
 */
export async function approveRentalAvailability(
  id: string,
  customAmount?: number,
  adminNote?: string,
) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const admin = createAdminSupabase();
  const { data: rentalData, error: fetchErr } = await (admin as any)
    .from('studio_rentals')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  const rental = rentalData as any;
  if (fetchErr || !rental) return { success: false, error: 'Rental request not found' };
  if (rental.status === 'cancelled') {
    return { success: false, error: 'Cannot approve a declined booking.' };
  }
  if (rental.status === 'confirmed') {
    return { success: false, error: 'This booking is already paid and confirmed.' };
  }

  const feeAmount =
    customAmount && Number.isFinite(customAmount) && customAmount > 0
      ? Math.round(customAmount)
      : estimateRentalFee(rental.preferred_date, rental.preferred_time_start, rental.preferred_time_end);

  const token = `RENTAL_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const slotStr = `${formatDate(rental.preferred_date, 'long')} (${formatTime(rental.preferred_time_start)} – ${formatTime(rental.preferred_time_end)})`;
  const noteText =
    adminNote?.trim() || `Studio Rental · ${slotStr}`;

  const { error: orderErr } = await (admin as any).from('payment_orders').insert({
    razorpay_order_id: token,
    gateway_provider: 'phonepe',
    amount: feeAmount,
    status: 'created',
    plan: null,
    student_name: rental.name,
    student_phone: rental.phone,
    student_email: rental.email || null,
    webhook_payload: {
      orderMeta: {
        kind: 'studio_rental',
        rentalId: id,
        linkToken: token,
        planLabel: 'studio_rental',
        notes: noteText,
        createdAt: new Date().toISOString(),
      },
    },
  });

  if (orderErr) {
    return { success: false, error: orderErr.message };
  }

  const nextNotes = JSON.stringify({
    availabilityApproved: true,
    paymentStatus: 'awaiting_payment',
    feeAmount,
    paymentToken: token,
    note: adminNote?.trim() || null,
    approvedAt: new Date().toISOString(),
  });

  // Intentionally keep status = 'pending' until payment completes!
  const { error: updErr } = await (admin as any)
    .from('studio_rentals')
    .update({
      status: 'pending',
      admin_notes: nextNotes,
    })
    .eq('id', id);

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  const paymentUrl = `${SITE_URL}/pay/${token}`;
  const whatsapp = await sendWhatsAppTemplate({
    phone: rental.phone,
    templateName: WHATSAPP_TEMPLATES.feeReminder.name,
    variables: WHATSAPP_TEMPLATES.feeReminder.variables({
      studentName: rental.name,
      amount: formatCurrency(feeAmount),
      dueDate: `Studio slot ${slotStr}`,
      paymentLink: paymentUrl,
    }),
  });

  await notifyAcademyAdmin(
    `Studio Rental Slot Approved (Awaiting Payment): ${rental.name} (${rental.phone}) for ${slotStr}. Fee ${formatCurrency(feeAmount)}. Link: ${paymentUrl}`,
  );

  const waMsg = [
    `Hi ${rental.name}! 🙏 Your requested studio rental slot at *Rhythmzz Academy of Dance* is *AVAILABLE*!`,
    ``,
    `📅 Date: ${formatDate(rental.preferred_date, 'long')}`,
    `⏰ Time: ${formatTime(rental.preferred_time_start)} – ${formatTime(rental.preferred_time_end)}`,
    `💳 Booking Fee: ${formatCurrency(feeAmount)}`,
    adminNote?.trim() ? `📝 Note: ${adminNote.trim()}` : null,
    ``,
    `Please complete the payment via PhonePe / UPI to confirm and lock your slot:`,
    paymentUrl,
  ]
    .filter(Boolean)
    .join('\n');

  const whatsappDirectUrl = whatsappDirectLink(rental.phone, waMsg);

  revalidatePath('/admin/studio-rental');
  revalidatePath('/admin/fees');
  revalidatePath('/admin');

  return {
    success: true,
    paymentUrl,
    token,
    amount: feeAmount,
    whatsappDirectUrl,
    whatsapp,
  };
}

/** Manual cash confirmation override if renter pays at desk instead of online link. */
export async function confirmRental(id: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const admin = createAdminSupabase();
  const { data: rentalData, error: fetchErr } = await (admin as any)
    .from('studio_rentals')
    .select('*')
    .eq('id', id)
    .single();
  const rental = rentalData as any;
  if (fetchErr || !rental) return { success: false, error: 'Rental not found' };

  const { error } = await (admin as any)
    .from('studio_rentals')
    .update({ status: 'confirmed' })
    .eq('id', id);
  if (error) return { success: false, error: error.message };

  const whatsapp = await sendWhatsAppTemplate({
    phone: rental.phone,
    templateName: WHATSAPP_TEMPLATES.rentalConfirmed.name,
    variables: WHATSAPP_TEMPLATES.rentalConfirmed.variables({
      name: rental.name,
      date: formatDate(rental.preferred_date, 'long'),
      time: `${formatTime(rental.preferred_time_start)} - ${formatTime(rental.preferred_time_end)}`,
    }),
  });

  revalidatePath('/admin/studio-rental');
  revalidatePath('/admin');
  return { success: true, whatsapp };
}

export async function cancelRental(id: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const admin = createAdminSupabase();
  const { data: rentalData, error: fetchErr } = await (admin as any)
    .from('studio_rentals')
    .select('*')
    .eq('id', id)
    .single();
  const rental = rentalData as any;
  if (fetchErr || !rental) return { success: false, error: 'Rental not found' };

  const { error } = await (admin as any)
    .from('studio_rentals')
    .update({ status: 'cancelled' })
    .eq('id', id);
  if (error) return { success: false, error: error.message };

  const whatsapp = await sendWhatsAppTemplate({
    phone: rental.phone,
    templateName: WHATSAPP_TEMPLATES.rentalCancelled.name,
    variables: WHATSAPP_TEMPLATES.rentalCancelled.variables({
      name: rental.name,
      date: formatDate(rental.preferred_date, 'long'),
      time: `${formatTime(rental.preferred_time_start)} - ${formatTime(rental.preferred_time_end)}`,
    }),
  });

  revalidatePath('/admin/studio-rental');
  revalidatePath('/admin');
  return { success: true, whatsapp };
}
