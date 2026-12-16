'use server'

import { createServerSupabase } from '@/lib/supabase/server'
import { isAdmin } from '@/lib/supabase/guards'
import { createInstructorSchema, updateInstructorSchema, type CreateInstructorData, type UpdateInstructorData } from '@/lib/validators/instructor'
import { revalidatePath } from 'next/cache'

export async function getInstructorsAction() {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('instructors').select('*').order('name')
  if (error) return []
  return data
}

export async function createInstructor(data: CreateInstructorData) {
  const supabase = await createServerSupabase()
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' }

  const parsed = createInstructorSchema.safeParse(data)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid instructor' }
  }
  const d = parsed.data

  let authId: string | null = null
  if (d.email) {
    const { createAdminSupabase } = await import('@/lib/supabase/server')
    const admin = createAdminSupabase()
    const { data: created, error: authErr } = await admin.auth.admin.createUser({
      email: d.email,
      email_confirm: true,
    })
    if (!authErr && created.user) {
      authId = created.user.id
      await (admin as any).from('users').upsert({ id: authId, role: 'instructor' })
    } else if (authErr?.message?.includes('already')) {
      const { data: existing } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
      const found = existing?.users?.find((u) => u.email === d.email)
      if (found) {
        authId = found.id
        await (admin as any).from('users').upsert({ id: authId, role: 'instructor' })
      }
    }
  }

  const { error } = await supabase.from('instructors').insert({
    name: d.name,
    role: d.role ?? null,
    bio: d.bio ?? null,
    certifications: d.certifications,
    email: d.email || null,
    phone: d.phone || null,
    is_active: d.isActive,
    auth_id: authId,
  })
  if (error) return { success: false, error: error.message }

  revalidatePath('/')
  revalidatePath('/about')
  revalidatePath('/admin/instructors')
  return { success: true }
}

export async function updateInstructor(id: string, data: UpdateInstructorData) {
  const supabase = await createServerSupabase()
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' }

  const parsed = updateInstructorSchema.safeParse(data)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid instructor data' }
  }
  const d = parsed.data

  const { createAdminSupabase } = await import('@/lib/supabase/server')
  const admin = createAdminSupabase()

  const { data: existing, error: fetchErr } = await (admin as any)
    .from('instructors')
    .select('id, auth_id, email, name, role, bio, certifications, phone, is_active')
    .eq('id', id)
    .maybeSingle()

  if (fetchErr || !existing) {
    return { success: false, error: 'Instructor profile not found' }
  }

  let authId: string | null = existing.auth_id ?? null
  const nextEmail = d.email !== undefined ? (d.email?.trim() || null) : existing.email

  if (nextEmail && nextEmail !== existing.email) {
    if (authId) {
      const { error: authUpdErr } = await admin.auth.admin.updateUserById(authId, {
        email: nextEmail,
        email_confirm: true,
      })
      if (authUpdErr) {
        return {
          success: false,
          error: `Could not update login email (${authUpdErr.message}). Profile left unchanged.`,
        }
      }
    } else {
      const { data: created, error: authErr } = await admin.auth.admin.createUser({
        email: nextEmail,
        email_confirm: true,
      })
      if (!authErr && created.user) {
        authId = created.user.id
        await (admin as any).from('users').upsert({ id: authId, role: 'instructor' })
      } else if (authErr?.message?.includes('already')) {
        const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
        const found = listed?.users?.find((u) => u.email?.toLowerCase() === nextEmail.toLowerCase())
        if (found) {
          authId = found.id
          await (admin as any).from('users').upsert({ id: authId, role: 'instructor' })
        }
      }
    }
  }

  const updatePayload: Record<string, unknown> = {
    name: d.name,
    role: d.role !== undefined ? (d.role?.trim() || null) : existing.role,
    bio: d.bio !== undefined ? (d.bio?.trim() || null) : existing.bio,
    certifications: d.certifications !== undefined ? d.certifications : existing.certifications,
    email: nextEmail,
    phone: d.phone !== undefined ? (d.phone?.trim() || null) : existing.phone,
    is_active: d.isActive !== undefined ? d.isActive : existing.is_active,
    auth_id: authId,
  }

  const { error: updErr } = await (admin as any)
    .from('instructors')
    .update(updatePayload)
    .eq('id', id)

  if (updErr) return { success: false, error: updErr.message }

  revalidatePath('/')
  revalidatePath('/about')
  revalidatePath('/admin/instructors')
  revalidatePath('/admin/classes')
  revalidatePath('/instructor')
  revalidatePath('/instructor/profile')
  return { success: true }
}

export async function linkInstructorAuth(instructorId: string, email: string) {
  const supabase = await createServerSupabase()
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' }
  const { createAdminSupabase } = await import('@/lib/supabase/server')
  const admin = createAdminSupabase()
  const { data: created, error: authErr } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  })
  let authId = created?.user?.id ?? null
  if (!authId) {
    const { data: existing } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
    authId = existing?.users?.find((u) => u.email === email)?.id ?? null
  }
  if (!authId) return { success: false, error: authErr?.message || 'Could not create login' }
  await (admin as any).from('users').upsert({ id: authId, role: 'instructor' })
  const { error } = await supabase.from('instructors').update({ auth_id: authId, email }).eq('id', instructorId)
  if (error) return { success: false, error: error.message }
  revalidatePath('/admin/instructors')
  return { success: true }
}

export async function deleteInstructor(id: string) {
  const supabase = await createServerSupabase()
  if (!(await isAdmin(supabase))) return { success: false, error: 'Not authorized' }

  const { createAdminSupabase } = await import('@/lib/supabase/server')
  const admin = createAdminSupabase()

  // Get instructor to check for auth_id
  const { data: inst } = await admin.from('instructors').select('auth_id, name').eq('id', id).maybeSingle()
  if (!inst) return { success: false, error: 'Instructor not found' }

  // Unassign instructor from any batches
  await admin.from('batches').update({ instructor_id: null }).eq('instructor_id', id)

  // Delete from instructors table
  const { error: delErr } = await admin.from('instructors').delete().eq('id', id)
  if (delErr) return { success: false, error: delErr.message }

  // If there's an auth user, remove from users table and auth.admin
  if (inst.auth_id) {
    try {
      await (admin as any).from('users').delete().eq('id', inst.auth_id)
      await admin.auth.admin.deleteUser(inst.auth_id)
    } catch {
      // ignore auth cleanup error if user already gone
    }
  }

  revalidatePath('/admin/instructors')
  revalidatePath('/admin/classes')
  revalidatePath('/about')
  revalidatePath('/')
  return { success: true }
}

