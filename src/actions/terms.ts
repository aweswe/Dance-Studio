'use server';

import { createAdminSupabase, createServerSupabase } from '@/lib/supabase/server';
import { TERMS_VERSION } from '@/lib/terms/content';
import { revalidatePath } from 'next/cache';

/**
 * Records mandatory Terms & Conditions acceptance date + timestamp against the
 * authenticated user's Supabase Auth metadata (and students/instructors tables when present).
 */
export async function recordTermsAcceptance(
  role: 'student' | 'instructor',
  version: string = TERMS_VERSION,
) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: 'You must be signed in before recording acceptance.' };
  }

  const acceptedAt = new Date().toISOString();
  const admin = createAdminSupabase();

  const { error: metaErr } = await admin.auth.admin.updateUserById(user.id, {
    user_metadata: {
      ...(user.user_metadata || {}),
      terms_accepted_at: acceptedAt,
      terms_version: version,
      terms_role: role,
    },
  });

  if (metaErr) {
    return { success: false, error: metaErr.message };
  }

  // Best-effort sync to students/instructors tables if migration 0024 columns exist
  const targetTable = role === 'instructor' ? 'instructors' : 'students';
  try {
    await (admin as any)
      .from(targetTable)
      .update({
        terms_accepted_at: acceptedAt,
        terms_version: version,
      })
      .eq('auth_id', user.id);
  } catch {
    // Columns optional prior to migration 0024
  }

  revalidatePath('/student');
  revalidatePath('/student/terms');
  revalidatePath('/instructor');
  revalidatePath('/instructor/terms');
  revalidatePath('/login');
  revalidatePath('/admin-login');

  return { success: true, acceptedAt, version };
}
