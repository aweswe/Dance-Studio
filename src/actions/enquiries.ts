'use server';

import { headers } from 'next/headers';
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/supabase/guards';
import { enquirySchema, trainerApplicationSchema, type TrainerApplicationData } from '@/lib/validators/enquiry';
import { rateLimit } from '@/lib/rate-limit';
import { notifyAcademyAdmin, sendWhatsAppTemplate } from '@/lib/whatsapp/client';
import { WHATSAPP_TEMPLATES } from '@/lib/whatsapp/templates';
import { ACADEMY, SITE_URL } from '@/lib/utils/constants';
import { normalizeIndianPhone, whatsappLink } from '@/lib/utils/format';
import { revalidatePath } from 'next/cache';

/**
 * Public contact-form submission. Anon callers are rate-limited per IP
 * (RLS allows anon INSERT on enquiries; this caps spam).
 */
export async function submitEnquiry(data: { name: string; phone: string; email?: string; message: string }) {
  const parsed = enquirySchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please check the form and try again' };
  }
  const d = parsed.data;

  // Per-IP throttle: 5 enquiries / 10 minutes.
  const h = await headers();
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!(await rateLimit(`enquiry:${ip}`, { limit: 5, windowMs: 10 * 60 * 1000 }))) {
    return { success: false, error: 'Too many submissions. Please try again later or message us on WhatsApp.' };
  }

  // Insert under the anon key policy — no server privileges needed.
  const supabase = createAdminSupabase();
  const { error } = await supabase.from('enquiries').insert({
    name: d.name,
    phone: d.phone,
    email: d.email || null,
    message: d.message,
    source: 'contact_form',
    status: 'new',
  });
  if (error) {
    console.error('enquiry insert failed:', error);
    return { success: false, error: 'Could not submit your message. Please try again.' };
  }

  // Heads-up to the academy phone (mock-safe when WhatsApp isn't configured).
  try {
    await sendWhatsAppTemplate({
      phone: ACADEMY.phone,
      templateName: WHATSAPP_TEMPLATES.broadcast.name,
      variables: WHATSAPP_TEMPLATES.broadcast.variables({
        message: `New enquiry from ${d.name} (${d.phone}): ${d.message.slice(0, 200)}`,
      }),
    });
  } catch (err) {
    console.error('enquiry WhatsApp notify failed:', err);
  }

  return { success: true };
}

/** Admin: update enquiry status (new → contacted → closed). */
export async function updateEnquiryStatus(id: string, status: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const valid = ['new', 'contacted', 'closed'];
  if (!valid.includes(status)) return { success: false, error: 'Invalid status' };

  const admin = createAdminSupabase();
  const { error } = await (admin as any).from('enquiries').update({ status }).eq('id', id);
  if (error) return { success: false, error: error.message };

  revalidatePath('/admin/enquiries');
  revalidatePath('/admin/trainer-applications');
  revalidatePath('/admin');
  return { success: true };
}

/** Public Teach With Us instructor / audition submission — persists in DB and notifies academy WhatsApp + Admin. */
export async function submitTrainerApplication(input: TrainerApplicationData) {
  const cleanedPhone = normalizeIndianPhone(input.phone || '');
  const parsed = trainerApplicationSchema.safeParse({
    ...input,
    phone: cleanedPhone,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Please check all required fields and try again.',
    };
  }
  const d = parsed.data;

  const h = await headers();
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!(await rateLimit(`trainer-app:${ip}`, { limit: 5, windowMs: 15 * 60 * 1000 }))) {
    return {
      success: false,
      error: 'Too many submissions. Please try again shortly or reach out directly on WhatsApp.',
    };
  }

  const structuredMessage = [
    '[TRAINER APPLICATION]',
    `Dance Styles: ${d.styles.trim()}`,
    d.experience?.trim() ? `Experience: ${d.experience.trim()}` : null,
    `Demo / Audition Link: ${d.portfolio.trim()}`,
    d.message?.trim() ? `About Applicant: ${d.message.trim()}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const admin = createAdminSupabase();
  const { error } = await (admin as any).from('enquiries').insert({
    name: d.name.trim(),
    phone: d.phone,
    email: d.email?.trim() || null,
    message: structuredMessage,
    source: 'teach_with_us',
    status: 'new',
  });

  if (error) {
    console.error('submitTrainerApplication insert failed:', error);
    return {
      success: false,
      error: 'Could not save your application right now. Please try again.',
    };
  }

  await notifyAcademyAdmin(
    `New Trainer Application (Teach With Us): ${d.name.trim()} (${d.phone}) · Styles: ${d.styles.trim()}${d.experience?.trim() ? ` · Exp: ${d.experience.trim()}` : ''} · Video/Portfolio: ${d.portfolio.trim()} · Review: ${SITE_URL}/admin/trainer-applications`,
  );

  const waText = [
    'Hi Rhythmzz! I just submitted my faculty application on the website.',
    `Name: ${d.name.trim()}`,
    `Phone: ${d.phone}`,
    d.email?.trim() ? `Email: ${d.email.trim()}` : null,
    `Styles: ${d.styles.trim()}`,
    d.experience?.trim() ? `Experience: ${d.experience.trim()}` : null,
    `Demo / Portfolio: ${d.portfolio.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');

  revalidatePath('/admin');
  revalidatePath('/admin/enquiries');
  revalidatePath('/admin/trainer-applications');

  return {
    success: true,
    whatsappDirectUrl: whatsappLink(waText),
  };
}

/** Enrol / trial lead — always written even when Razorpay is off. */
export async function submitEnrolLead(data: {
  childName: string;
  parentName?: string;
  age?: string;
  phone: string;
  email?: string;
  programmeName?: string;
  batchLabel?: string;
  mode: 'trial' | 'pay';
}) {
  const h = await headers();
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!(await rateLimit(`enrol-lead:${ip}`, { limit: 8, windowMs: 10 * 60 * 1000 }))) {
    return { success: false, error: 'Too many submissions. Please try WhatsApp.' };
  }

  const message = [
    data.mode === 'trial' ? 'Free trial request' : 'Enrolment / payment request',
    data.parentName ? `Parent: ${data.parentName}` : null,
    data.age ? `Age: ${data.age}` : null,
    data.programmeName ? `Programme: ${data.programmeName}` : null,
    data.batchLabel ? `Batch: ${data.batchLabel}` : null,
  ].filter(Boolean).join(' · ');

  const supabase = createAdminSupabase();
  const { error } = await supabase.from('enquiries').insert({
    name: data.childName,
    phone: data.phone,
    email: data.email || null,
    message: message || 'Enrolment enquiry',
    source: data.mode === 'trial' ? 'trial' : 'enrol',
    status: 'new',
  });
  if (error) {
    console.error('enrol lead insert failed:', error);
    return { success: false, error: 'Could not save your request. Please try WhatsApp.' };
  }

  try {
    await sendWhatsAppTemplate({
      phone: ACADEMY.phone,
      templateName: WHATSAPP_TEMPLATES.broadcast.name,
      variables: WHATSAPP_TEMPLATES.broadcast.variables({
        message: `New ${data.mode} from ${data.childName} (${data.phone}): ${message}`,
      }),
    });
  } catch (err) {
    console.error('enrol lead WhatsApp notify failed:', err);
  }

  return { success: true };
}

