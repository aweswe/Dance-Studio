import { Suspense } from 'react'
import { FeeTable } from '@/components/admin/fee-table'
import { WhoOwes, WhoOwesStudent } from '@/components/admin/who-owes'
import { Button } from '@/components/ui/button'
import { Download } from 'lucide-react'
import { TableSkeleton } from '@/components/ui/skeleton'
import { createAdminSupabase } from '@/lib/supabase/server'
import { monthBalanceSummary, monthlyAmount } from '@/lib/fees/ledger'

export const dynamic = 'force-dynamic'

export default async function FeesPage() {
  const admin = createAdminSupabase()

  const [{ data: payments }, { data: students }, { data: batches }, { data: orders }, { data: ledgerRows }] =
    await Promise.all([
      (admin as any)
        .from('fee_payments')
        .select(
          'id, amount, source, notes, paid_at, for_month, status, receipt_number, phonepe_transaction_id, razorpay_payment_id, student:students(id, name, phone, batch:batches(name))',
        )
        .order('paid_at', { ascending: false })
        .limit(150),
      (admin as any)
        .from('students')
        .select('id, name, phone, email, status, batch_id, programme_id, programme:programmes(id, name, fees_monthly)')
        .order('name'),
      (admin as any)
        .from('batches')
        .select('id, name, days, time_start, programme_id, status, programme:programmes(id, name, fees_monthly)')
        .order('name'),
      (admin as any)
        .from('payment_orders')
        .select(
          'id, razorpay_order_id, gateway_provider, amount, status, plan, student_id, student_name, student_phone, student_email, programme_id, batch_id, phonepe_transaction_id, razorpay_payment_id, webhook_payload, created_at, programme:programmes(name), batch:batches(name)',
        )
        .order('created_at', { ascending: false })
        .limit(150),
      (admin as any)
        .from('fee_payments')
        .select('student_id, amount, for_month, paid_at, status'),
    ])

  // Who owes: active students whose current month balance is uncovered (including remaining partial balances).
  const now = new Date()
  const paymentsByStudent = new Map<string, { amount?: number; for_month: string | null; paid_at: string; status?: string | null }[]>()
  for (const p of (ledgerRows ?? []) as any[]) {
    if (!p.student_id) continue
    const list = paymentsByStudent.get(p.student_id) ?? []
    list.push(p)
    paymentsByStudent.set(p.student_id, list)
  }

  const whoOwes: WhoOwesStudent[] = []
  for (const s of (students ?? []) as any[]) {
    if (s.status !== 'active' || !s.phone) continue
    const expected = monthlyAmount(s.programme?.fees_monthly)
    const summary = monthBalanceSummary(paymentsByStudent.get(s.id) ?? [], expected, now)
    if (!summary.isFullyPaid && summary.balanceDue > 0) {
      whoOwes.push({
        id: s.id,
        name: s.name,
        phone: s.phone,
        programmeName: s.programme?.name ?? '—',
        amount: summary.balanceDue,
      })
    }
  }
  whoOwes.sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl text-ink tracking-wide">Fees & Payments</h2>
          <p className="text-ink-2 font-body text-sm mt-1">
            Record cash/UPI payments, generate discounted or partial payment links, verify PhonePe orders, and share receipts.
          </p>
        </div>
        <a href="/api/export?type=payments">
          <Button variant="outline" className="flex items-center gap-2">
            <Download size={16} />
            <span>Export Records</span>
          </Button>
        </a>
      </div>

      <WhoOwes students={whoOwes} />

      <Suspense fallback={<TableSkeleton rows={6} columns={5} />}>
        <FeeTable
          initialPayments={(payments ?? []) as any[]}
          students={(students ?? []) as any[]}
          batches={(batches ?? []) as any[]}
          initialOrders={(orders ?? []) as any[]}
        />
      </Suspense>
    </div>
  )
}
