import { Suspense } from 'react'
import Link from 'next/link'
import { EnquiryList } from '@/components/admin/enquiry-list'
import { TableSkeleton } from '@/components/ui/skeleton'
import { createAdminSupabase } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function TrainerApplicationsPage() {
  const admin = createAdminSupabase()
  const { data: applications } = await (admin as any)
    .from('enquiries')
    .select('*')
    .eq('source', 'teach_with_us')
    .order('created_at', { ascending: false })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl text-ink tracking-wide">Trainer Applications</h2>
          <p className="text-ink-2 font-body text-sm mt-1">
            Instructor &amp; faculty auditions submitted from Teach With Us (including demo/Instagram video links).
          </p>
        </div>
        <Link
          href="/admin/instructors"
          className="inline-flex items-center rounded-md border border-line bg-surface px-4 py-2 text-xs font-bold text-ink hover:bg-canvas-muted"
        >
          Manage Active Instructors &rarr;
        </Link>
      </div>

      <Suspense fallback={<TableSkeleton rows={6} columns={4} />}>
        <EnquiryList
          initialEnquiries={(applications ?? []) as any[]}
          defaultSourceFilter="teach_with_us"
          hideSourceFilter
        />
      </Suspense>
    </div>
  )
}
