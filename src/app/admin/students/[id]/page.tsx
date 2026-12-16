import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, Phone, Mail, Calendar, MessageCircle, Users } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { createAdminSupabase } from '@/lib/supabase/server'
import { StudentActions } from '@/components/admin/student-actions'
import { KuchipudiAdmin } from '@/components/admin/kuchipudi-admin'
import { formatDate, formatCurrency, formatTime, telLink, formatPhone } from '@/lib/utils/format'
import { parseParentInfo, isAdultProgramme } from '@/lib/students/parent-info'

export default async function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const supabase = createAdminSupabase()

  const { data: studentData } = await (supabase as any)
    .from('students')
    .select(`
      id, name, phone, email, status, join_date, student_id_display, batch_id, programme_id, auth_id, display_name,
      programme:programmes(name, slug),
      batch:batches(name, days, time_start, time_end, programme:programmes(name))
    `)
    .eq('id', id)
    .single()

  if (!studentData) notFound()
  const student = studentData as any
  const parentInfo = parseParentInfo(student)
  const isAdultClass = isAdultProgramme(student.programme, student.batch)

  // Kuchipudi students get inline module marking. Instructors mark the same
  // progress from their roster for students in their own batches.
  const isKuchipudi = (student.programme as any)?.slug === 'kuchipudi'
  let kuchipudiProgress = null
  if (isKuchipudi) {
    const { data: progressRow } = await supabase
      .from('kuchipudi_progress')
      .select('current_level, modules_completed')
      .eq('student_id', id)
      .maybeSingle()
    kuchipudiProgress = progressRow
  }

  const [{ data: payments }, { data: batches }, { data: paymentOrders }] = await Promise.all([
    (supabase as any)
      .from('fee_payments')
      .select('id, amount, source, status, receipt_number, notes, paid_at')
      .eq('student_id', id)
      .order('paid_at', { ascending: false })
      .limit(10),
    (supabase as any)
      .from('batches')
      .select('id, name, days, programme:programmes(name)')
      .order('created_at', { ascending: true }),
    (supabase as any)
      .from('payment_orders')
      .select('id, razorpay_order_id, amount, status, plan, created_at, phonepe_transaction_id')
      .eq('student_id', id)
      .order('created_at', { ascending: false })
      .limit(5),
  ])

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/students" aria-label="Back to students" className="p-2 border border-line-strong rounded-full text-ink-2 hover:bg-canvas-muted hover:text-ink transition-colors focus-visible:focus-ring active:scale-[0.98]">
          <ArrowLeft size={16} />
        </Link>
        <div>
          <h2 className="font-display text-3xl text-ink tracking-wide flex items-center gap-3">
            {student.name}
            <Badge variant={student.status === 'active' ? 'green' : 'default'} className="text-xs">{student.status.toUpperCase()}</Badge>
          </h2>
          <p className="text-ink-2 font-body text-sm mt-1">
            {student.student_id_display} · Joined {formatDate(student.join_date, 'long')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-6 col-span-1 lg:col-span-1 h-fit space-y-6">
          <h3 className="font-display text-xl text-ink border-b border-line-subtle pb-2">Profile Details</h3>

          <div className="space-y-4">
            <div className="flex items-start gap-3 text-sm">
              <Phone size={16} className="text-ink-2 mt-0.5" />
              <div>
                <p className="font-medium text-ink flex items-center gap-2">
                  {student.phone ? formatPhone(student.phone) : '—'}
                  {student.phone && (
                    <>
                      <a
                        href={telLink(student.phone)}
                        className="p-1 rounded text-ink-2 hover:text-bl hover:bg-line-subtle transition-colors focus-visible:focus-ring active:scale-[0.98]"
                        aria-label="Call student"
                      >
                        <Phone size={13} />
                      </a>
                      <a
                        href={`https://wa.me/91${String(student.phone).replace(/\D/g, '').replace(/^91/, '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1 rounded text-ink-2 hover:text-green hover:bg-line-subtle transition-colors focus-visible:focus-ring active:scale-[0.98]"
                        aria-label="WhatsApp student"
                      >
                        <MessageCircle size={13} />
                      </a>
                    </>
                  )}
                </p>
                <p className="text-xs text-ink-2">Primary Contact</p>
              </div>
            </div>

            <div className="flex items-start gap-3 text-sm">
              <Mail size={16} className="text-ink-2 mt-0.5" />
              <div>
                <p className="font-medium text-ink">{student.email || '—'}</p>
                <p className="text-xs text-ink-2">Email</p>
              </div>
            </div>

            <div className="flex items-start gap-3 text-sm">
              <Calendar size={16} className="text-ink-2 mt-0.5" />
              <div>
                <p className="font-medium text-ink">{formatDate(student.join_date, 'long')}</p>
                <p className="text-xs text-ink-2">Join Date</p>
              </div>
            </div>
            {/* Parent / Guardian Information (hidden for adult classes unless recorded) */}
            {(!isAdultClass || parentInfo.hasParentInfo) && (
            <div className="pt-3 border-t border-line-subtle space-y-3">
              <span className="text-[11px] font-mono uppercase tracking-wider text-bl font-bold block">
                Parent / Guardian Information
              </span>
              <div className="flex items-start gap-3 text-sm">
                <Users size={16} className="text-ink-2 mt-0.5 shrink-0" />
                <div>
                  <p className="font-medium text-ink">
                    {parentInfo.parentName || 'Not recorded'}
                    {parentInfo.parentRelationship && ` (${parentInfo.parentRelationship})`}
                  </p>
                  <p className="text-xs text-ink-2">Parent / Guardian</p>
                </div>
              </div>

              {parentInfo.parentPhone && (
                <div className="flex items-start gap-3 text-sm">
                  <Phone size={16} className="text-ink-2 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-medium text-ink flex items-center flex-wrap gap-2">
                      {formatPhone(parentInfo.parentPhone)}
                      {student.phone && parentInfo.parentPhone.replace(/\D/g, '') === student.phone.replace(/\D/g, '') && (
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-bl bg-bl/10 border border-bl/20 px-1.5 py-0.5 rounded">
                          Same as student
                        </span>
                      )}
                      <a
                        href={telLink(parentInfo.parentPhone)}
                        className="p-1 rounded text-ink-2 hover:text-bl hover:bg-line-subtle transition-colors focus-visible:focus-ring active:scale-[0.98]"
                        aria-label="Call parent"
                      >
                        <Phone size={13} />
                      </a>
                      <a
                        href={`https://wa.me/91${String(parentInfo.parentPhone).replace(/\D/g, '').replace(/^91/, '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1 rounded text-ink-2 hover:text-green hover:bg-line-subtle transition-colors focus-visible:focus-ring active:scale-[0.98]"
                        aria-label="WhatsApp parent"
                      >
                        <MessageCircle size={13} />
                      </a>
                    </p>
                    <p className="text-xs text-ink-2">Parent Phone / Emergency</p>
                  </div>
                </div>
              )}
            </div>
            )}
          </div>

          <StudentActions
            student={{
              id: student.id,
              name: student.name,
              phone: student.phone,
              email: student.email,
              status: student.status,
              batch_id: student.batch_id,
              auth_id: student.auth_id,
              parentName: parentInfo.parentName,
              parentPhone: parentInfo.parentPhone,
              parentRelationship: parentInfo.parentRelationship,
            }}
            batches={(batches ?? []) as any[]}
          />
        </Card>

        <div className="col-span-1 lg:col-span-2 space-y-6">
          {isKuchipudi && <KuchipudiAdmin studentId={id} initialProgress={kuchipudiProgress as any} />}

          <Card className="p-6">
            <div className="flex items-center justify-between border-b border-line-subtle pb-2 mb-4">
              <h3 className="font-display text-xl text-ink">Enrolment</h3>
              <Badge variant={student.status === 'active' ? 'green' : 'default'}>
                {student.status.toUpperCase()}
              </Badge>
            </div>
            {student.batch ? (
              <div className="bg-canvas-muted rounded-md p-4 flex items-center justify-between">
                <div>
                  <h4 className="font-medium text-ink">{student.batch.programme?.name || 'Programme'}</h4>
                  <p className="text-sm text-ink-2">
                    {student.batch.name || student.batch.days?.join(', ')}
                    {student.batch.time_start && ` · ${formatTime(student.batch.time_start)} - ${formatTime(student.batch.time_end)}`}
                  </p>
                </div>
                <Badge variant={student.status === 'active' ? 'green' : 'default'}>
                  {student.status.toUpperCase()}
                </Badge>
              </div>
            ) : (
              <div className="text-center py-6 text-sm text-ink-2">
                No batch assigned yet.{student.programme?.name ? ` (${student.programme.name})` : ''} Use &ldquo;Quick Assign Batch&rdquo; on the left card.
              </div>
            )}
          </Card>

          <Card className="p-6">
            <h3 className="font-display text-xl text-ink border-b border-line-subtle pb-2 mb-4">Recent Payments</h3>
            {payments && payments.length > 0 ? (
              <div className="divide-y divide-line-subtle">
                {(payments as any[]).map((p) => (
                  <div key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-ink">
                        {formatCurrency(p.amount)}
                        {p.receipt_number ? (
                          <span className="ml-2 text-[11px] font-mono text-ink-3">{p.receipt_number}</span>
                        ) : null}
                      </p>
                      <p className="text-xs text-ink-2">{formatDate(p.paid_at, 'long')}{p.notes ? ` · ${p.notes}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={p.status === 'rejected' ? 'default' : 'outline'}>
                        {(p.status || 'confirmed').toUpperCase()}
                      </Badge>
                      <Badge variant="outline">{p.source.toUpperCase()}</Badge>
                      {p.status !== 'rejected' && (
                        <a
                          href={`/receipt/${p.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-bold text-bl hover:underline"
                        >
                          Receipt
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-6 text-sm text-ink-2">
                No recent payments found.
              </div>
            )}
          </Card>

          {paymentOrders && paymentOrders.length > 0 && (
            <Card className="p-6">
              <h3 className="font-display text-xl text-ink border-b border-line-subtle pb-2 mb-4">
                Gateway Checkout Attempts
              </h3>
              <div className="divide-y divide-line-subtle">
                {(paymentOrders as any[]).map((o) => (
                  <div key={o.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <p className="font-mono text-xs text-ink">{o.razorpay_order_id}</p>
                      <p className="text-xs text-ink-2">
                        {formatCurrency(o.amount)} · {formatDate(o.created_at, 'long')}
                      </p>
                    </div>
                    <Badge
                      variant={
                        o.status === 'webhook_processed' ? 'green' : 'outline'
                      }
                    >
                      {o.status === 'webhook_processed' ? 'PAID' : o.status.toUpperCase()}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
