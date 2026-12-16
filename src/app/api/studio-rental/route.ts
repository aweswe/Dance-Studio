import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/server';
import { rentalFormSchema } from '@/lib/validators/rental';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { notifyAcademyAdmin } from '@/lib/whatsapp/client';
import { formatDate, formatTime, normalizeIndianPhone } from '@/lib/utils/format';
import { SITE_URL } from '@/lib/utils/constants';

export async function POST(req: Request) {
  try {
    // Anonymous endpoint — throttle spam before any parsing/DB work
    if (!(await rateLimit(`rental:${clientIp(req.headers)}`, { limit: 5, windowMs: 10 * 60 * 1000 }))) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const body = await req.json();
    const normalizedPhone = typeof body?.phone === 'string' ? normalizeIndianPhone(body.phone) : body?.phone;
    const result = rentalFormSchema.safeParse({
      ...body,
      phone: normalizedPhone,
    });
    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message || 'Invalid booking details' },
        { status: 400 },
      );
    }

    const data = result.data;
    if (data.preferredTimeEnd <= data.preferredTimeStart) {
      return NextResponse.json(
        { error: 'End time must be later than start time.' },
        { status: 400 },
      );
    }

    const admin = createAdminSupabase();
    const { error } = await (admin as any).from('studio_rentals').insert({
      name: data.name.trim(),
      phone: data.phone,
      email: data.email?.trim() || null,
      preferred_date: data.preferredDate,
      preferred_time_start: data.preferredTimeStart,
      preferred_time_end: data.preferredTimeEnd,
      status: 'pending',
    });

    if (error) throw error;

    await notifyAcademyAdmin(
      `New Studio Rental Request: ${data.name.trim()} (${data.phone}) requested ${formatDate(data.preferredDate, 'long')} from ${formatTime(data.preferredTimeStart)} to ${formatTime(data.preferredTimeEnd)}. Approve availability here: ${SITE_URL}/admin/studio-rental`,
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[Studio Rental API Error]', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
