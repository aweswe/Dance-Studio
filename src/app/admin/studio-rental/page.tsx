import { Suspense } from 'react'
import { RentalCalendar } from '@/components/admin/rental-calendar'
import { CardSkeleton } from '@/components/ui/skeleton'
import { createAdminSupabase } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function StudioRentalPage() {
  const admin = createAdminSupabase()
  const { data: rentals } = await (admin as any)
    .from('studio_rentals')
    .select('*')
    .order('created_at', { ascending: false })

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-3xl text-ink tracking-wide">Studio Rental</h2>
        <p className="text-ink-2 font-body text-sm mt-1">
          Approve slot availability to send a PhonePe payment link — bookings automatically confirm once payment is received.
        </p>
      </div>

      <Suspense fallback={<CardSkeleton />}>
        <RentalCalendar initialRentals={(rentals ?? []) as any[]} />
      </Suspense>
    </div>
  )
}
