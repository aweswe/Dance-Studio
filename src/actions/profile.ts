'use server';
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/server';
import { profileSchema, kidsProfileSchema, type ProfileData } from '@/lib/validators/profile';
import { normalizeIndianPhone } from '@/lib/utils/format';
import { revalidatePath } from 'next/cache';

export async function uploadProfilePhoto(formData: FormData) {
  const { getCurrentStudent } = await import('@/lib/auth/student');
  const { student, user } = await getCurrentStudent();
  if (!student?.id || !user) return { success: false, error: 'Not signed in' };

  const file = formData.get('file') as File | null;
  if (!file) return { success: false, error: 'Choose a photo' };
  if (!file.type.startsWith('image/')) return { success: false, error: 'Only images are allowed' };
  if (file.size > 2 * 1024 * 1024) return { success: false, error: 'Photo must be 2 MB or smaller' };

  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const path = `avatars/${student.id}.${ext}`;
  const admin = createAdminSupabase();
  const buffer = Buffer.from(await file.arrayBuffer());
  const { error: uploadErr } = await admin.storage.from('gallery').upload(path, buffer, {
    contentType: file.type,
    upsert: true,
  });
  if (uploadErr) return { success: false, error: uploadErr.message };

  const { data: publicUrl } = admin.storage.from('gallery').getPublicUrl(path);
  const url = `${publicUrl.publicUrl}?v=${Date.now()}`;
  const { error } = await admin.from('students').update({ profile_photo_url: url }).eq('id', student.id);
  if (error) return { success: false, error: error.message };
  revalidatePath('/student/profile');
  return { success: true, url };
}

export async function updateProfile(input: ProfileData) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: 'Not signed in' };
  }

  const { getCurrentStudent } = await import('@/lib/auth/student');
  const { student } = await getCurrentStudent();
  if (!student) {
    return { success: false, error: 'Student record not found' };
  }

  const { serializeParentInfo, isKidsProgramme, isAdultProgramme } = await import('@/lib/students/parent-info');
  const requiresParent = isKidsProgramme(student.programme, student.batch);
  const isAdult = isAdultProgramme(student.programme, student.batch);

  const schema = requiresParent ? kidsProfileSchema : profileSchema;
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || 'Invalid input' };
  }
  const { name, phone, email } = parsed.data;
  const parentName = isAdult ? '' : (parsed.data.parentName || '').trim();
  const parentPhone = isAdult ? '' : (parsed.data.parentPhone || '').trim();
  const parentRelationship = isAdult ? '' : (parsed.data.parentRelationship || '').trim();

  const admin = createAdminSupabase();
  const phoneChanged = student.phone !== phone;

  const hasParentValues = Boolean(parentName || parentPhone);
  const serializedParent = hasParentValues
    ? serializeParentInfo(parentName, parentPhone, parentRelationship)
    : null;

  // Attempt update with dedicated columns first
  const payloadWithCols: Record<string, any> = {
    name,
    phone,
    email: email || null,
    ...(serializedParent !== null ? { display_name: serializedParent } : isAdult ? { display_name: null } : {}),
    parent_name: parentName || null,
    parent_phone: parentPhone || null,
    parent_relationship: parentRelationship || null,
  };

  let { error: updateError } = await admin
    .from('students')
    .update(payloadWithCols as any)
    .eq('id', student.id);

  if (updateError) {
    // If the remote table has not added explicit parent_* columns yet, fallback to display_name JSON storage
    const fallbackPayload: Record<string, any> = {
      name,
      phone,
      email: email || null,
      display_name: serializedParent,
    };
    const { error: fallbackError } = await admin
      .from('students')
      .update(fallbackPayload as any)
      .eq('id', student.id);
    updateError = fallbackError;
  }

  if (updateError) {
    console.error('updateProfile failed:', updateError);
    return { success: false, error: 'Could not save your details — try again' };
  }

  // Also sync to Supabase Auth user_metadata
  try {
    await admin.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...(user.user_metadata || {}),
        parent_name: parentName,
        parent_phone: parentPhone,
        parent_relationship: parentRelationship,
      },
      ...(phoneChanged ? { phone: `+91${phone}` } : {}),
    });
  } catch (authErr) {
    console.error('Auth user_metadata sync error:', authErr);
  }

  revalidatePath('/student/profile');
  revalidatePath('/student');
  return { success: true };
}

/**
 * Completes student phone registration after Email / Google / OTP login.
 * Reconciles existing active/paid student records by email or phone before creating a pending row,
 * and auto-links any confirmed PhonePe payment_orders that match this phone/email.
 */
export async function completeStudentOnboarding(phone: string, name?: string) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: 'Not signed in' };
  }

  const cleaned = normalizeIndianPhone(phone);
  if (!/^[6-9]\d{9}$/.test(cleaned)) {
    return {
      success: false,
      error: 'Please enter a valid 10-digit mobile number (allows 0, +91, e.g. +91 90529 80859 or 09052980859)',
    };
  }

  const admin = createAdminSupabase();

  // Preserve admin/instructor roles if a staff account happens to call onboarding
  const { data: existingUser } = await (admin as any)
    .from('users')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!existingUser?.role) {
    await (admin as any).from('users').upsert({ id: user.id, role: 'student' });
  }

  const orConditions = [
    `auth_id.eq.${user.id}`,
    `phone.eq.${cleaned}`,
    user.email ? `email.ilike.${user.email}` : null,
  ]
    .filter(Boolean)
    .join(',');

  const { data: candidates } = await (admin as any)
    .from('students')
    .select('*')
    .or(orConditions)
    .order('created_at', { ascending: false })
    .limit(30);

  const rows: any[] = (candidates || []).filter((r: any) => r.status !== 'left');

  // Prefer active/batch-assigned/paid student row over empty pending shells
  const primary =
    rows.find((r) => r.batch_id && r.status === 'active') ||
    rows.find((r) => r.batch_id) ||
    rows.find((r) => r.programme_id) ||
    rows.find((r) => r.status === 'active') ||
    rows.find((r) => r.auth_id === user.id) ||
    rows[0] ||
    null;

  const fallbackName =
    name?.trim() ||
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    'Dance Student';

  let studentId: string | null = primary?.id ?? null;

  if (primary) {
    const resolvedName =
      primary.name && primary.name !== 'Dance Student'
        ? primary.name
        : fallbackName;

    await (admin as any)
      .from('students')
      .update({
        auth_id: user.id,
        phone: cleaned,
        email: user.email || primary.email || null,
        name: resolvedName,
      })
      .eq('id', primary.id);

    // Sync any remaining unlinked matching records (e.g. sibling/secondary) cleanly
    const otherUnlinkedIds = rows
      .filter((r) => r.id !== primary.id && !r.auth_id && r.phone === cleaned)
      .map((r) => r.id);
    if (otherUnlinkedIds.length > 0) {
      await (admin as any)
        .from('students')
        .update({ auth_id: user.id })
        .in('id', otherUnlinkedIds);
    }
  } else {
    const { data: created } = await (admin as any)
      .from('students')
      .insert({
        auth_id: user.id,
        name: fallbackName,
        phone: cleaned,
        email: user.email || null,
        status: 'pending',
      })
      .select('id')
      .single();
    studentId = created?.id ?? null;
  }

  // Reconcile any confirmed PhonePe payment_orders matching this phone/email that weren't linked yet
  try {
    const orderOr = [
      `student_phone.ilike.%${cleaned}%`,
      user.email ? `student_email.ilike.${user.email}` : null,
    ]
      .filter(Boolean)
      .join(',');

    const { data: paidOrders } = await (admin as any)
      .from('payment_orders')
      .select('id, razorpay_order_id, batch_id, programme_id, student_id')
      .eq('status', 'webhook_processed')
      .or(orderOr)
      .order('created_at', { ascending: false })
      .limit(5);

    if (studentId && Array.isArray(paidOrders) && paidOrders.length > 0) {
      const bestOrder = paidOrders.find((o: any) => o.batch_id) || paidOrders[0];
      const { data: stuCheck } = await (admin as any)
        .from('students')
        .select('id, batch_id, programme_id, status')
        .eq('id', studentId)
        .maybeSingle();

      if (stuCheck && (!stuCheck.batch_id || stuCheck.status === 'pending')) {
        const stuPatch: Record<string, unknown> = { status: 'active' };
        if (!stuCheck.batch_id && bestOrder.batch_id) stuPatch.batch_id = bestOrder.batch_id;
        if (!stuCheck.programme_id && bestOrder.programme_id) stuPatch.programme_id = bestOrder.programme_id;
        await (admin as any).from('students').update(stuPatch).eq('id', studentId);
      }

      const unlinkedOrderIds = paidOrders.filter((o: any) => !o.student_id).map((o: any) => o.id);
      if (unlinkedOrderIds.length > 0) {
        await (admin as any)
          .from('payment_orders')
          .update({ student_id: studentId })
          .in('id', unlinkedOrderIds);
      }
    }
  } catch (reconcileErr) {
    console.warn('completeStudentOnboarding order reconciliation warning:', reconcileErr);
  }

  revalidatePath('/student');
  revalidatePath('/student/classes');
  revalidatePath('/student/fees');
  return { success: true, studentId };
}

/**
 * Resolves the post-login portal route based on role (Admin -> Instructor -> Student)
 * and links pre-registered instructor emails automatically on first login.
 */
export async function resolvePostLoginDestination() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { destination: '/login', role: null as string | null };

  const admin = createAdminSupabase();
  const { data: profile } = await (admin as any)
    .from('users')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  let role: string | null = profile?.role ?? null;

  if (!role && user.email) {
    const { data: inst } = await (admin as any)
      .from('instructors')
      .select('id, auth_id')
      .ilike('email', user.email)
      .maybeSingle();

    if (inst) {
      role = 'instructor';
      await (admin as any).from('users').upsert({ id: user.id, role: 'instructor' });
      if (!inst.auth_id) {
        await (admin as any).from('instructors').update({ auth_id: user.id }).eq('id', inst.id);
      }
    }
  }

  if (role === 'admin') {
    return { destination: '/admin', role: 'admin' };
  }
  if (role === 'instructor') {
    return { destination: '/instructor', role: 'instructor' };
  }

  const { getCurrentStudent } = await import('@/lib/auth/student');
  const { student } = await getCurrentStudent();
  if (!student?.phone) {
    return { destination: '/login?step=phone', role: 'student', needsPhone: true };
  }
  return { destination: '/student', role: 'student', needsPhone: false };
}

/**
 * Post-payment password + Terms onboarding for newly enrolled students on /enrol/success.
 * Reads the signed `rhy_post_pay` cookie set during PhonePe verification.
 */
export async function completePostPaymentSetup(input: {
  email?: string;
  password: string;
  acceptTerms: boolean;
}) {
  const { cookies } = await import('next/headers');
  const { POST_PAY_COOKIE, verifyPostPayToken } = await import('@/lib/payments/post-pay-token');
  const { TERMS_VERSION } = await import('@/lib/terms/content');

  if (!input.acceptTerms) {
    return { success: false, error: 'Please read and accept the Terms & Conditions to continue.' };
  }
  if (!input.password || input.password.length < 6) {
    return { success: false, error: 'Password must be at least 6 characters.' };
  }

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(POST_PAY_COOKIE)?.value;
  const payload = verifyPostPayToken(rawToken);

  if (!payload || !payload.orderId) {
    return {
      success: false,
      error: 'Your payment verification session expired. Please use Forgot Password or Sign Up on the Login page with your registered email.',
    };
  }

  const admin = createAdminSupabase();
  const { data: order } = await (admin as any)
    .from('payment_orders')
    .select('id, student_id, student_name, student_phone, student_email')
    .eq('razorpay_order_id', payload.orderId)
    .maybeSingle();

  const targetStudentId = payload.studentId || order?.student_id;
  if (!targetStudentId) {
    return { success: false, error: 'Student account was not linked yet. Please sign up on the Login page.' };
  }

  const { data: student } = await (admin as any)
    .from('students')
    .select('id, name, phone, email, auth_id')
    .eq('id', targetStudentId)
    .maybeSingle();

  if (!student) {
    return { success: false, error: 'Student record not found.' };
  }

  const resolvedEmail = (input.email?.trim() || student.email || order?.student_email || '').toLowerCase();
  if (!resolvedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
    return { success: false, error: 'Please enter a valid email address for your portal login.' };
  }

  const acceptedAt = new Date().toISOString();
  const userMetadataPatch = {
    full_name: student.name,
    phone: student.phone ? `+91${student.phone.replace(/\D/g, '').slice(-10)}` : undefined,
    terms_accepted_at: acceptedAt,
    terms_version: TERMS_VERSION,
    terms_role: 'student',
  };

  let authId: string | null = student.auth_id ?? null;

  if (authId) {
    const { error: updErr } = await admin.auth.admin.updateUserById(authId, {
      email: resolvedEmail,
      password: input.password,
      email_confirm: true,
      user_metadata: userMetadataPatch,
    });
    if (updErr) return { success: false, error: updErr.message };
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: resolvedEmail,
      password: input.password,
      email_confirm: true,
      user_metadata: userMetadataPatch,
    });

    if (!createErr && created.user) {
      authId = created.user.id;
    } else if (createErr?.message?.toLowerCase().includes('already')) {
      const { data: listRes } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
      const existingAuth = listRes?.users?.find(
        (u) => u.email?.toLowerCase() === resolvedEmail,
      );
      if (!existingAuth) {
        return { success: false, error: createErr.message };
      }
      authId = existingAuth.id;
      const { error: updErr } = await admin.auth.admin.updateUserById(authId, {
        password: input.password,
        email_confirm: true,
        user_metadata: {
          ...(existingAuth.user_metadata || {}),
          ...userMetadataPatch,
        },
      });
      if (updErr) return { success: false, error: updErr.message };
    } else {
      return { success: false, error: createErr?.message || 'Could not create portal login' };
    }
  }

  if (authId) {
    await (admin as any).from('users').upsert({ id: authId, role: 'student' });
    await (admin as any)
      .from('students')
      .update({ auth_id: authId, email: resolvedEmail })
      .eq('id', student.id);
  }

  revalidatePath('/student');
  return { success: true, email: resolvedEmail };
}

/**
 * Verifies whether an email belongs to an active Academy instructor or staff/admin
 * before dispatching an OTP/magic-link from `/admin-login`.
 * Allows Google-only or pre-registered instructors to receive OTPs safely.
 */
export async function checkStaffEmailAllowed(email: string): Promise<{
  allowed: boolean;
  role?: 'admin' | 'instructor';
  error?: string;
}> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { allowed: false, error: 'Enter a valid staff or instructor email address.' };
  }

  const { headers } = await import('next/headers');
  const { rateLimit, clientIp } = await import('@/lib/rate-limit');
  const ip = clientIp(await headers());
  const ok = await rateLimit(`staff-otp-check:${ip}`, { limit: 15, windowMs: 15 * 60 * 1000 });
  if (!ok) {
    return { allowed: false, error: 'Too many attempts. Please wait a few minutes and try again.' };
  }

  const admin = createAdminSupabase();

  const { data: inst } = await (admin as any)
    .from('instructors')
    .select('id, is_active')
    .ilike('email', cleanEmail)
    .maybeSingle();

  if (inst && inst.is_active !== false) {
    return { allowed: true, role: 'instructor' };
  }

  const { data: usersPage } = await admin.auth.admin.listUsers({ page: 1, perPage: 500 });
  const authUser = usersPage?.users?.find((u) => u.email?.toLowerCase() === cleanEmail);

  if (authUser) {
    const { data: roleRow } = await (admin as any)
      .from('users')
      .select('role')
      .eq('id', authUser.id)
      .maybeSingle();

    if (roleRow?.role === 'admin' || roleRow?.role === 'instructor') {
      return { allowed: true, role: roleRow.role };
    }
  }

  return {
    allowed: false,
    error: 'This email is not registered as Academy staff or instructor. Ask studio administration to add your email first.',
  };
}
