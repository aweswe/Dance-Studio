import { Suspense } from 'react'
import { EnquiryList } from '@/components/admin/enquiry-list'
import { TableSkeleton } from '@/components/ui/skeleton'
import { createAdminSupabase } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function EnquiriesPage() {
  const admin = createAdminSupabase()
  const { data: enquiries } = await (admin as any)
    .from('enquiries')
    .select('*')
    .order('created_at', { ascending: false })

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-3xl text-ink tracking-wide">Enquiries</h2>
        <p className="text-ink-2 font-body text-sm mt-1">
          Website contact messages, trial leads, waitlists, and trainer applications.
        </p>
      </div>

      <Suspense fallback={<TableSkeleton rows={8} columns={5} />}>
        <EnquiryList initialEnquiries={(enquiries ?? []) as any[]} />
      </Suspense>
    </div>
  )
}
