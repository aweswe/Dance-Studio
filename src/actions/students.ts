'use server';

import { createServerSupabase, createAdminSupabase } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/supabase/guards';
import { updateStudentSchema, createStudentSchema, type UpdateStudentData, type CreateStudentData } from '@/lib/validators/student';
import { sendWhatsAppTemplate } from '@/lib/whatsapp/client';
import { WHATSAPP_TEMPLATES } from '@/lib/whatsapp/templates';
import { SITE_URL, ROUTES } from '@/lib/utils/constants';
import { normalizeIndianPhone } from '@/lib/utils/format';
import { revalidatePath } from 'next/cache';

/**
 * Create (or reuse) an auth user for a student so they can log in with
 * WhatsApp OTP, and link it via students.auth_id. Sends the enrolment
 * welcome WhatsApp (soft-fails to mock mode when WhatsApp isn't configured).
 */
export async function enablePortalAccess(studentId: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const { data: studentData } = await supabase
    .from('students')
    .select('id, name, phone, email, auth_id, programme:programmes(name)')
    .eq('id', studentId)
    .single();
  const student = studentData as any;
  if (!student) return { success: false, error: 'Student not found' };

  if (student.auth_id) {
    return { success: false, error: 'Portal access is already enabled for this student' };
  }

  // Normalize to E.164 +91XXXXXXXXXX (the format OTP sign-in expects)
  const digits = normalizeIndianPhone(student.phone);
  const phone = digits.length === 10 ? `+91${digits}` : '';
  if (!phone) {
    return { success: false, error: 'Student has no valid Indian mobile number — please edit profile to add one (e.g. +91 or 0 prefix allowed)' };
  }

  const admin = createAdminSupabase();

  // Create the auth user (idempotent: reuse on "already registered")
  let userId: string;
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    phone,
    email: student.email || undefined,
    phone_confirm: true,
    email_confirm: Boolean(student.email),
  });
  if (createErr) {
    if (createErr.message.includes('already')) {
      const { data: existing } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const found = existing?.users?.find((u) => u.phone === phone);
      if (!found) return { success: false, error: createErr.message };
      userId = found.id;
    } else {
      return { success: false, error: createErr.message };
    }
  } else {
    userId = created.user.id;
  }

  const { error: linkErr } = await supabase
    .from('students')
    .update({ auth_id: userId })
    .eq('id', studentId);
  if (linkErr) return { success: false, error: linkErr.message };

  // Welcome the student onto the portal (mock-safe)
  try {
    await sendWhatsAppTemplate({
      phone,
      templateName: WHATSAPP_TEMPLATES.welcome.name,
      variables: WHATSAPP_TEMPLATES.welcome.variables({
        studentName: student.name,
        programmeName: student.programme?.name ?? 'Rhythmzz Academy',
        loginUrl: `${SITE_URL}${ROUTES.login}`,
      }),
    });
  } catch (err) {
    console.error('Portal welcome WhatsApp failed for', studentId, err);
  }

  revalidatePath('/admin/students');
  revalidatePath('/admin/students/' + studentId);
  return { success: true };
}

/**
 * Walk-in enrolment: create a student row directly (no Razorpay flow).
 * Optionally enables portal access straight away. Phone conflicts are
 * surfaced so the admin can find the duplicate instead of a raw DB error.
 */
export async function createStudent(data: CreateStudentData & { name: string; phone: string }) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const parsed = createStudentSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid student data' };
  }
  const d = parsed.data;

  // Programme follows the batch when one is picked, same as updateStudent.
  let programmeId = d.programmeId ?? null;
  if (d.batchId) {
    const { data: batch } = await supabase
      .from('batches')
      .select('programme_id')
      .eq('id', d.batchId)
      .single();
    if (!batch) return { success: false, error: 'Batch not found' };
    programmeId = batch.programme_id;
  }

  const { serializeParentInfo } = await import('@/lib/students/parent-info');
  const serializedParent = d.parentName
    ? serializeParentInfo(d.parentName, d.parentPhone || '', d.parentRelationship || 'Parent')
    : null;

  const insertPayload: Record<string, any> = {
    name: d.name,
    phone: d.phone,
    email: d.email || null,
    programme_id: programmeId,
    batch_id: d.batchId ?? null,
    status: d.status,
    ...(serializedParent ? { display_name: serializedParent } : {}),
  };

  let { data: inserted, error } = await supabase
    .from('students')
    .insert({
      ...insertPayload,
      ...(d.parentName ? {
        parent_name: d.parentName,
        parent_phone: d.parentPhone || null,
        parent_relationship: d.parentRelationship || 'Parent',
      } : {}),
    } as any)
    .select('id')
    .single();

  if (error) {
    const { data: retryData, error: retryError } = await supabase
      .from('students')
      .insert(insertPayload as any)
      .select('id')
      .single();
    inserted = retryData;
    error = retryError;
  }

  if (error) {
    return { success: false, error: error.message };
  }

  let portal = { ok: true };
  if (d.enablePortal && inserted) {
    const res = await enablePortalAccess(inserted.id);
    portal = { ok: res.success };
  }

  if (d.batchId) {
    const admin = createAdminSupabase();
    const { syncBatchCount } = await import('@/actions/enrollment');
    await syncBatchCount(admin, d.batchId);
  }

  revalidatePath('/admin/students');
  return { success: true, id: inserted?.id ?? null, portalEnabled: d.enablePortal && portal.ok };
}

export async function deactivateStudent(studentId: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const { data: studentData } = await supabase
    .from('students')
    .select('batch_id, status')
    .eq('id', studentId)
    .single();
  const student = studentData as any;

  if (student) {
    const { error } = await supabase
      .from('students')
      .update({ status: 'inactive' })
      .eq('id', studentId);
    if (error) return { success: false, error: error.message };

    if (student.batch_id) {
      const admin = createAdminSupabase();
      const { syncBatchCount } = await import('@/actions/enrollment');
      await syncBatchCount(admin, student.batch_id);
    }
  }
  revalidatePath('/admin/students');
  return { success: true };
}

export async function reactivateStudent(studentId: string) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const { data: studentData } = await supabase
    .from('students')
    .select('batch_id, status')
    .eq('id', studentId)
    .single();
  const student = studentData as any;

  if (student) {
    const { error } = await supabase
      .from('students')
      .update({ status: 'active' })
      .eq('id', studentId);
    if (error) return { success: false, error: error.message };

    if (student.batch_id) {
      const admin = createAdminSupabase();
      const { syncBatchCount } = await import('@/actions/enrollment');
      await syncBatchCount(admin, student.batch_id);
    }
  }
  revalidatePath('/admin/students');
  return { success: true };
}

export async function updateStudent(studentId: string, data: UpdateStudentData) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const parsed = updateStudentSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid student data' };
  }
  const d = parsed.data;
  const admin = createAdminSupabase();

  // Batch move → programme follows the new batch
  let programmeId = d.programmeId ?? null;
  if (d.batchId) {
    const { data: batch } = await (admin as any)
      .from('batches')
      .select('programme_id')
      .eq('id', d.batchId)
      .maybeSingle();
    if (!batch) return { success: false, error: 'Selected batch not found' };
    programmeId = batch.programme_id;
  }

  const { data: current } = await (admin as any)
    .from('students')
    .select('batch_id, auth_id')
    .eq('id', studentId)
    .maybeSingle();

  if (!current) return { success: false, error: 'Student not found' };

  const normalizedPhone = d.phone ? normalizeIndianPhone(d.phone) : null;
  const normalizedParentPhone = d.parentPhone ? normalizeIndianPhone(d.parentPhone) : null;

  const { serializeParentInfo } = await import('@/lib/students/parent-info');
  const serializedParent = d.parentName !== undefined
    ? serializeParentInfo(d.parentName, normalizedParentPhone || '', d.parentRelationship || 'Parent')
    : undefined;

  const payload: Record<string, unknown> = {
    name: d.name,
    phone: normalizedPhone || null,
    status: d.status,
    programme_id: programmeId,
    batch_id: d.batchId ?? null,
    ...(serializedParent !== undefined ? { display_name: serializedParent } : {}),
  };
  if (d.email !== undefined) payload.email = d.email || null;

  let { error } = await (admin as any)
    .from('students')
    .update({
      ...payload,
      ...(d.parentName !== undefined ? {
        parent_name: d.parentName,
        parent_phone: normalizedParentPhone,
        parent_relationship: d.parentRelationship,
      } : {}),
    })
    .eq('id', studentId);

  if (error) {
    const { error: retryError } = await (admin as any)
      .from('students')
      .update(payload)
      .eq('id', studentId);
    error = retryError;
  }
  if (error) return { success: false, error: error.message };

  const { syncBatchCount } = await import('@/actions/enrollment');
  const oldBatchId = current.batch_id;
  const newBatchId = d.batchId ?? null;

  if (oldBatchId !== newBatchId) {
    await Promise.all([
      syncBatchCount(admin, oldBatchId),
      syncBatchCount(admin, newBatchId),
    ]);
  } else if (newBatchId) {
    await syncBatchCount(admin, newBatchId);
  }

  revalidatePath('/admin');
  revalidatePath('/admin/students');
  revalidatePath('/admin/students/' + studentId);
  revalidatePath('/admin/classes');
  revalidatePath('/admin/fees');
  revalidatePath('/student');
  revalidatePath('/student/classes');
  revalidatePath('/student/schedule');
  revalidatePath('/student/fees');
  return { success: true };
}

export async function assignStudentBatch(
  studentId: string,
  batchId: string | null,
  activateIfPending = true,
) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const admin = createAdminSupabase();
  const { data: current } = await (admin as any)
    .from('students')
    .select('id, batch_id, programme_id, status')
    .eq('id', studentId)
    .maybeSingle();

  if (!current) return { success: false, error: 'Student not found' };

  let nextProgrammeId: string | null = current.programme_id ?? null;
  if (batchId) {
    const { data: batch } = await (admin as any)
      .from('batches')
      .select('id, programme_id')
      .eq('id', batchId)
      .maybeSingle();
    if (!batch) return { success: false, error: 'Selected batch was not found' };
    nextProgrammeId = batch.programme_id;
  }

  const nextStatus =
    activateIfPending && batchId && current.status === 'pending' ? 'active' : current.status;

  const { error } = await (admin as any)
    .from('students')
    .update({
      batch_id: batchId || null,
      programme_id: nextProgrammeId,
      status: nextStatus,
    })
    .eq('id', studentId);

  if (error) return { success: false, error: error.message };

  const { syncBatchCount } = await import('@/actions/enrollment');
  if (current.batch_id !== batchId) {
    await Promise.all([syncBatchCount(admin, current.batch_id), syncBatchCount(admin, batchId)]);
  } else if (batchId) {
    await syncBatchCount(admin, batchId);
  }

  revalidatePath('/admin/students');
  revalidatePath('/admin/students/' + studentId);
  revalidatePath('/admin/classes');
  revalidatePath('/admin/fees');
  revalidatePath('/student');
  revalidatePath('/student/classes');
  revalidatePath('/student/schedule');
  return { success: true };
}

export async function deleteStudent(studentId: string, deleteAuthLogin = true) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' };

  const admin = createAdminSupabase();
  const { data: student } = await (admin as any)
    .from('students')
    .select('id, name, batch_id, auth_id')
    .eq('id', studentId)
    .maybeSingle();

  if (!student) return { success: false, error: 'Student record not found' };

  // Unlink financial order references before clearing student-scoped records
  await (admin as any)
    .from('payment_orders')
    .update({ student_id: null })
    .eq('student_id', studentId);

  // Remove student-scoped dependent records so FK constraints never block cleanup
  const dependentTables = [
    'batch_waitlist',
    'leave_requests',
    'batch_switch_requests',
    'attendance',
    'kuchipudi_progress',
    'certificates',
    'fee_payments',
  ];
  for (const tbl of dependentTables) {
    try {
      await (admin as any).from(tbl).delete().eq('student_id', studentId);
    } catch {
      // Ignore if optional table isn't populated
    }
  }

  const { error: delErr } = await (admin as any)
    .from('students')
    .delete()
    .eq('id', studentId);

  if (delErr) {
    return { success: false, error: delErr.message };
  }

  if (student.batch_id) {
    const { syncBatchCount } = await import('@/actions/enrollment');
    await syncBatchCount(admin, student.batch_id);
  }

  // Safely clean up the associated portal login if requested & not shared with siblings/staff
  let deletedAuthUser = false;
  if (deleteAuthLogin && student.auth_id) {
    const [{ data: profile }, { count: remainingSiblings }] = await Promise.all([
      (admin as any).from('users').select('role').eq('id', student.auth_id).maybeSingle(),
      (admin as any).from('students').select('id', { count: 'exact', head: true }).eq('auth_id', student.auth_id),
    ]);

    const role = profile?.role;
    if ((remainingSiblings ?? 0) === 0 && (!role || role === 'student')) {
      try {
        await (admin as any).from('site_content').delete().eq('content_key', `terms_acceptance:${student.auth_id}`);
      } catch {
        // Ignore if site_content entry absent
      }
      await (admin as any).from('users').delete().eq('id', student.auth_id);
      const { error: authDelErr } = await admin.auth.admin.deleteUser(student.auth_id);
      if (!authDelErr) deletedAuthUser = true;
    }
  }

  revalidatePath('/admin');
  revalidatePath('/admin/students');
  revalidatePath('/admin/fees');
  revalidatePath('/admin/classes');
  return { success: true, deletedAuthUser };
}

export async function getStudentsAction({ limit = 10, cursor = null, search = '', status }: { limit?: number, cursor?: string | null, search?: string, status?: string }) {
  const supabase = await createServerSupabase();
  if (!(await isAdmin(supabase))) return { data: [], nextCursor: null };
  const admin = createAdminSupabase();

  let query = (admin as any)
    .from('students')
    .select(`
      id, name, phone, email, status, created_at, auth_id, batch_id,
      batch:batches (
        name,
        days,
        programme:programmes (
          name
        )
      )
    `)
    .order('created_at', { ascending: false })
    .limit(limit + 1);

  if (cursor) {
    query = query.lt('created_at', cursor);
  }
  if (search) {
    query = query.or(`name.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%`);
  }
  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const { data, error } = await query;

  if (error || !data) {
    return { data: [], nextCursor: null };
  }

  const items = data as any[];
  const hasMore = items.length > limit;
  const results = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore && results.length > 0 ? results[results.length - 1].created_at : null;

  return { data: results, nextCursor };
}
